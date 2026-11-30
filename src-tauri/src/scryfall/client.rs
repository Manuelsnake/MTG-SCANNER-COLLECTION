use std::sync::Arc;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, USER_AGENT};
use reqwest::StatusCode;

use crate::error::{AppError, AppResult};
use crate::scryfall::coordinator::{
    parse_retry_after_secs, ScryfallCoordinator, SCRYFALL_USER_AGENT,
};
use crate::scryfall::models::{ScryfallAutocomplete, ScryfallCard, ScryfallList, ScryfallSet};

const BASE_URL: &str = "https://api.scryfall.com";

pub trait ScryfallTransport: Send + Sync {
    fn get(&self, url: &str) -> impl std::future::Future<Output = AppResult<String>> + Send;
}

pub struct ReqwestTransport {
    client: reqwest::Client,
    coordinator: Arc<ScryfallCoordinator>,
}

impl ReqwestTransport {
    pub fn new() -> Self {
        Self::with_coordinator(Arc::clone(ScryfallCoordinator::global()))
    }

    pub fn with_coordinator(coordinator: Arc<ScryfallCoordinator>) -> Self {
        let mut headers = HeaderMap::new();
        headers.insert(USER_AGENT, HeaderValue::from_static(SCRYFALL_USER_AGENT));
        headers.insert(ACCEPT, HeaderValue::from_static("application/json"));

        let client = reqwest::Client::builder()
            .default_headers(headers)
            .timeout(Duration::from_secs(15))
            .build()
            .expect("Failed to initialize Scryfall HTTP client");

        Self {
            client,
            coordinator,
        }
    }

    async fn send_once(&self, request: reqwest::RequestBuilder, url: &str) -> AppResult<String> {
        let res = request.send().await.map_err(|e| {
            AppError::Network(format!("Scryfall network request failed for {url}: {e}"))
        })?;

        let status = res.status();
        if status.is_success() {
            let body = res.text().await.map_err(|e| {
                AppError::Network(format!("Failed to read Scryfall response body: {e}"))
            })?;
            self.coordinator.record_success().await;
            return Ok(body);
        }

        if status == StatusCode::NOT_FOUND {
            self.coordinator.record_success().await;
            return Err(AppError::NotFound(format!(
                "Resource not found on Scryfall: {url}"
            )));
        }

        if status == StatusCode::TOO_MANY_REQUESTS {
            let retry_after_header = res
                .headers()
                .get(reqwest::header::RETRY_AFTER)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string);
            let error_text = res.text().await.unwrap_or_default();
            let parsed = parse_retry_after_secs(retry_after_header.as_deref(), &error_text);
            let pause_secs = self.coordinator.record_429(parsed).await;
            return Err(AppError::RateLimit(format!(
                "Limite richieste Scryfall (HTTP 429): attendi {pause_secs}s prima di riprovare"
            )));
        }

        let error_text = res.text().await.unwrap_or_default();
        Err(AppError::Scryfall(format!(
            "Scryfall API returned HTTP {status}: {error_text}"
        )))
    }

    async fn send_coordinated_post(
        &self,
        url: &str,
        body: &serde_json::Value,
    ) -> AppResult<String> {
        let client = self.client.clone();
        let url_owned = url.to_string();
        let body_owned = body.clone();
        self.coordinator
            .execute_exclusive(|| async move {
                let req = client.post(&url_owned).json(&body_owned);
                self.send_once(req, &url_owned).await
            })
            .await
    }
}

impl Default for ReqwestTransport {
    fn default() -> Self {
        Self::new()
    }
}

impl ScryfallTransport for ReqwestTransport {
    async fn get(&self, url: &str) -> AppResult<String> {
        let client = self.client.clone();
        let url_owned = url.to_string();
        self.coordinator
            .execute_get(url, || async move {
                let req = client.get(&url_owned);
                self.send_once(req, &url_owned).await
            })
            .await
    }
}

pub struct ScryfallClient<T: ScryfallTransport = ReqwestTransport> {
    transport: T,
}

impl ScryfallClient<ReqwestTransport> {
    pub fn new() -> Self {
        Self {
            transport: ReqwestTransport::new(),
        }
    }

    pub async fn market_printings(
        &self,
        printings: &[(String, String)],
    ) -> AppResult<Vec<ScryfallCard>> {
        let identifiers: Vec<_> = printings
            .iter()
            .map(|(set, number)| serde_json::json!({"set": set, "collector_number": number}))
            .collect();
        self.card_collection(&identifiers).await
    }

    pub async fn card_collection(
        &self,
        identifiers: &[serde_json::Value],
    ) -> AppResult<Vec<ScryfallCard>> {
        let url = format!("{BASE_URL}/cards/collection");
        let payload = serde_json::json!({"identifiers": identifiers});
        let body = self.transport.send_coordinated_post(&url, &payload).await?;
        // /cards/collection is a batch lookup, with a not_found list and
        // no pagination fields. Search endpoints still use ScryfallList.
        #[derive(serde::Deserialize)]
        struct CardCollectionResponse {
            data: Vec<ScryfallCard>,
        }
        let response: CardCollectionResponse = serde_json::from_str(&body)
            .map_err(|error| AppError::Scryfall(format!("Risposta catalogo Scryfall: {error}")))?;
        Ok(response.data)
    }
}

impl Default for ScryfallClient<ReqwestTransport> {
    fn default() -> Self {
        Self::new()
    }
}

impl<T: ScryfallTransport> ScryfallClient<T> {
    pub fn with_transport(transport: T) -> Self {
        Self { transport }
    }

    /// Autocomplete card names based on a partial user query
    pub async fn autocomplete(&self, query: &str) -> AppResult<Vec<String>> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(vec![]);
        }

        let encoded = urlencoding::encode(trimmed);
        let url = format!("{BASE_URL}/cards/autocomplete?q={encoded}");

        let raw = self.transport.get(&url).await?;
        let parsed: ScryfallAutocomplete = serde_json::from_str(&raw).map_err(|e| {
            AppError::Scryfall(format!("Failed to parse autocomplete response: {e}"))
        })?;

        Ok(parsed.data)
    }

    /// Search cards by query syntax or card name, with optional language restriction and multilingual inclusion
    pub async fn search_cards(
        &self,
        query: &str,
        page: u32,
        lang: Option<&str>,
    ) -> AppResult<ScryfallList<ScryfallCard>> {
        self.search_cards_with_options(query, page, lang, None, None, None)
            .await
    }

    /// Search cards with full control over ordering, direction, unique strategy and multilingual inclusion
    pub async fn search_cards_with_options(
        &self,
        query: &str,
        page: u32,
        lang: Option<&str>,
        order: Option<&str>,
        dir: Option<&str>,
        unique: Option<&str>,
    ) -> AppResult<ScryfallList<ScryfallCard>> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(ScryfallList {
                object: "list".to_string(),
                total_cards: Some(0),
                has_more: false,
                next_page: None,
                data: vec![],
            });
        }

        let mut final_query = trimmed.to_string();
        if let Some(l) = lang {
            let clean_lang = l.trim().to_lowercase();
            if !clean_lang.is_empty() && clean_lang != "any" && !trimmed.contains("lang:") {
                final_query = format!("lang:{clean_lang} {trimmed}");
            }
        }

        let p = if page == 0 { 1 } else { page };
        let sort_order = order.unwrap_or("name").trim();
        let sort_dir = dir.unwrap_or("auto").trim();
        let unique_mode = unique.unwrap_or("cards").trim();

        let encoded = urlencoding::encode(&final_query);
        let url = format!("{BASE_URL}/cards/search?q={encoded}&unique={unique_mode}&order={sort_order}&dir={sort_dir}&page={p}&include_multilingual=true");

        let raw = self.transport.get(&url).await?;
        let list: ScryfallList<ScryfallCard> = serde_json::from_str(&raw).map_err(|e| {
            AppError::Scryfall(format!("Failed to parse Scryfall search response: {e}"))
        })?;

        Ok(list)
    }

    /// Retrieve all printings of a card given its oracle_id, supporting pagination and multilingual printings
    pub async fn get_printings(&self, oracle_id: &str) -> AppResult<Vec<ScryfallCard>> {
        let trimmed = oracle_id.trim();
        let encoded = urlencoding::encode(trimmed);
        let mut next_url = Some(format!(
            "{BASE_URL}/cards/search?q=oracle_id%3A{encoded}&unique=prints&order=released&dir=desc&include_multilingual=true"
        ));

        let mut all_printings = Vec::new();
        let mut pages = 0;

        while let Some(url) = next_url {
            let raw = self.transport.get(&url).await?;
            let list: ScryfallList<ScryfallCard> = serde_json::from_str(&raw).map_err(|e| {
                AppError::Scryfall(format!("Failed to parse printings response: {e}"))
            })?;

            all_printings.extend(list.data);
            pages += 1;

            if list.has_more && pages < 10 {
                next_url = list.next_page;
            } else {
                next_url = None;
            }
        }

        Ok(all_printings)
    }

    pub async fn get_printings_using_uri(
        &self,
        oracle_id: &str,
        uri: Option<&str>,
    ) -> AppResult<Vec<ScryfallCard>> {
        let query = uri
            .and_then(|uri| reqwest::Url::parse(uri).ok())
            .filter(|url| {
                url.scheme() == "https"
                    && url.host_str() == Some("api.scryfall.com")
                    && url.path() == "/cards/search"
            })
            .and_then(|url| {
                url.query_pairs()
                    .find(|(key, _)| key == "q")
                    .map(|(_, value)| value.into_owned())
            })
            .filter(|query| {
                query.eq_ignore_ascii_case(&format!("oracleid:{oracle_id}"))
                    || query.eq_ignore_ascii_case(&format!("oracle_id:{oracle_id}"))
            });
        match query {
            Some(query) => self.get_printings_by_query(&query).await,
            None => self.get_printings(oracle_id).await,
        }
    }

    /// Retrieve printings directly from a Scryfall search query with pagination
    pub async fn get_printings_by_query(&self, query: &str) -> AppResult<Vec<ScryfallCard>> {
        let trimmed = query.trim();
        let encoded = urlencoding::encode(trimmed);
        let mut next_url = Some(format!(
            "{BASE_URL}/cards/search?q={encoded}&unique=prints&order=released&dir=desc&include_multilingual=true"
        ));

        let mut all_printings = Vec::new();
        let mut pages = 0;

        while let Some(url) = next_url {
            let raw = self.transport.get(&url).await?;
            let list: ScryfallList<ScryfallCard> = serde_json::from_str(&raw).map_err(|e| {
                AppError::Scryfall(format!("Failed to parse printings query response: {e}"))
            })?;

            all_printings.extend(list.data);
            pages += 1;

            if list.has_more && pages < 10 {
                next_url = list.next_page;
            } else {
                next_url = None;
            }
        }

        Ok(all_printings)
    }

    /// Retrieve exact card printing by set code, collector number, and optional language
    pub async fn get_card_by_set_number_lang(
        &self,
        set: &str,
        number: &str,
        lang: Option<&str>,
    ) -> AppResult<ScryfallCard> {
        let s = set.trim().to_lowercase();
        let n = urlencoding::encode(number.trim());
        let url = if let Some(l) = lang {
            let clean_lang = l.trim().to_lowercase();
            if !clean_lang.is_empty() && clean_lang != "en" && clean_lang != "any" {
                format!("{BASE_URL}/cards/{s}/{n}/{clean_lang}")
            } else {
                format!("{BASE_URL}/cards/{s}/{n}")
            }
        } else {
            format!("{BASE_URL}/cards/{s}/{n}")
        };

        let raw = self.transport.get(&url).await?;
        let card: ScryfallCard = serde_json::from_str(&raw).map_err(|e| {
            AppError::Scryfall(format!("Failed to parse card printing response: {e}"))
        })?;

        Ok(card)
    }

    /// Retrieve exact card printing by set code and collector number (defaults to English)
    pub async fn get_card_by_set_number(&self, set: &str, number: &str) -> AppResult<ScryfallCard> {
        self.get_card_by_set_number_lang(set, number, None).await
    }

    /// Retrieve card by exact Scryfall UUID
    pub async fn get_card_by_id(&self, scryfall_id: &str) -> AppResult<ScryfallCard> {
        let id = scryfall_id.trim();
        let url = format!("{BASE_URL}/cards/{id}");

        let raw = self.transport.get(&url).await?;
        let card: ScryfallCard = serde_json::from_str(&raw)
            .map_err(|e| AppError::Scryfall(format!("Failed to parse card ID response: {e}")))?;

        Ok(card)
    }

    /// Search card by exact name
    pub async fn named_exact(&self, name: &str) -> AppResult<ScryfallCard> {
        let encoded = urlencoding::encode(name.trim());
        let url = format!("{BASE_URL}/cards/named?exact={encoded}");

        let raw = self.transport.get(&url).await?;
        let card: ScryfallCard = serde_json::from_str(&raw).map_err(|e| {
            AppError::Scryfall(format!("Failed to parse named exact response: {e}"))
        })?;

        Ok(card)
    }

    /// Search card by fuzzy name
    pub async fn named_fuzzy(&self, name: &str) -> AppResult<ScryfallCard> {
        let encoded = urlencoding::encode(name.trim());
        let url = format!("{BASE_URL}/cards/named?fuzzy={encoded}");

        let raw = self.transport.get(&url).await?;
        let card: ScryfallCard = serde_json::from_str(&raw).map_err(|e| {
            AppError::Scryfall(format!("Failed to parse named fuzzy response: {e}"))
        })?;

        Ok(card)
    }

    /// Retrieve all sets from Scryfall (/sets endpoint)
    pub async fn get_sets(&self) -> AppResult<Vec<ScryfallSet>> {
        let url = format!("{BASE_URL}/sets");
        let raw = self.transport.get(&url).await?;
        let parsed: ScryfallList<ScryfallSet> = serde_json::from_str(&raw)
            .map_err(|e| AppError::Scryfall(format!("Failed to parse sets response: {e}")))?;
        Ok(parsed.data)
    }

    /// Retrieve paginated cards for a set ordered by set collector number
    pub async fn get_set_cards(
        &self,
        set_code: &str,
        page: u32,
    ) -> AppResult<ScryfallList<ScryfallCard>> {
        let code = set_code.trim().to_lowercase();
        let target_page = if page == 0 { 1 } else { page };
        let url = format!(
            "{BASE_URL}/cards/search?q=e%3A{code}&unique=prints&order=set&page={target_page}"
        );
        let raw = self.transport.get(&url).await?;
        let parsed: ScryfallList<ScryfallCard> = serde_json::from_str(&raw)
            .map_err(|e| AppError::Scryfall(format!("Failed to parse set cards response: {e}")))?;
        Ok(parsed)
    }
}
