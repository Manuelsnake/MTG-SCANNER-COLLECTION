use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use reqwest::{header, redirect::Policy, Client, RequestBuilder};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use super::cardtrader_credentials as credentials;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::WishlistItem;
use crate::scryfall::CardIdentificationService;

const BASE: &str = "https://api.cardtrader.com/api/v2";
const BATCH_LIMIT: usize = 30;
static REQUEST_GATE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static CREDENTIAL_GATE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

struct Marketplace {
    client: Client,
    auth: header::HeaderValue,
    expansions: Vec<Expansion>,
    blueprints: HashMap<i64, Vec<Blueprint>>,
}

#[derive(Deserialize)]
struct Expansion {
    id: i64,
    game_id: i64,
    code: String,
}

#[derive(Deserialize)]
struct Blueprint {
    id: i64,
    scryfall_id: Option<String>,
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
struct Money {
    cents: i64,
    currency: String,
}

#[derive(Deserialize)]
struct Seller {
    username: String,
    #[serde(default)]
    can_sell_via_hub: bool,
}

#[derive(Deserialize)]
struct Product {
    id: i64,
    blueprint_id: i64,
    quantity: i64,
    price: Money,
    properties_hash: HashMap<String, Value>,
    user: Seller,
    #[serde(default)]
    graded: bool,
    #[serde(default)]
    on_vacation: bool,
    #[serde(default)]
    bundle_size: Option<i64>,
}

#[derive(Serialize)]
struct Offer {
    product_id: i64,
    available: i64,
    price: Money,
    seller: String,
    zero: bool,
    language: String,
    condition: String,
    finish: String,
}

#[derive(Serialize)]
pub struct Quote {
    item_id: String,
    offers: Vec<Offer>,
    error: Option<String>,
}

#[derive(Deserialize)]
pub struct CartSelection {
    item_id: String,
    product_id: i64,
    quantity: i64,
    cents: i64,
    currency: String,
    zero: bool,
}

#[derive(Serialize)]
pub struct CartResult {
    item_id: String,
    added: bool,
    error: Option<String>,
}

fn api_error(text: &str) -> AppError {
    AppError::Network(format!("CardTrader · {text}"))
}

async fn request<T: DeserializeOwned>(builder: RequestBuilder) -> AppResult<T> {
    let _gate = REQUEST_GATE.lock().await;
    // The marketplace has a separate limit of ten requests per second.
    tokio::time::sleep(Duration::from_millis(125)).await;
    let response = builder
        .send()
        .await
        .map_err(|_| api_error("Connessione non riuscita."))?;
    match response.status().as_u16() {
        200..=299 => response
            .json()
            .await
            .map_err(|_| api_error("Risposta non riconosciuta.")),
        401 | 403 => Err(api_error("Verifica il token API nel profilo CardTrader.")),
        429 => Err(api_error(
            "Limite di richieste raggiunto. Attendi e riprova.",
        )),
        code => Err(api_error(&format!("Richiesta rifiutata (HTTP {code})."))),
    }
}

fn preferences(item: &WishlistItem) -> AppResult<(Option<&str>, bool, &'static str)> {
    let lang = match item.preferred_language.as_str() {
        "any" => None,
        "ja" => Some("jp"),
        "ko" => Some("kr"),
        "zhs" => Some("zh-CN"),
        "zht" => Some("zh-TW"),
        other => Some(other),
    };
    let foil = match item.preferred_finish.as_str() {
        "foil" => true,
        "nonfoil" => false,
        _ => {
            return Err(api_error(
                "La finitura richiesta non è verificabile nell’API.",
            ))
        }
    };
    let condition = match item.condition_target.as_str() {
        "M" => "Mint",
        "NM" => "Near Mint",
        "LP" => "Slightly Played",
        "MP" => "Moderately Played",
        "HP" => "Heavily Played",
        "DMG" => "Poor",
        _ => return Err(api_error("Condizione non riconosciuta.")),
    };
    Ok((lang, foil, condition))
}

fn filter_product(
    product: Product,
    blueprint: i64,
    language: Option<&str>,
    foil: bool,
    condition: &str,
) -> Option<Offer> {
    let property = |name: &str| product.properties_hash.get(name);
    let lang = property("mtg_language")?.as_str()?;
    let grade = property("condition")?.as_str()?;
    if product.blueprint_id != blueprint
        || product.quantity <= 0
        || product.price.cents < 0
        || product.graded
        || product.on_vacation
        || product.bundle_size.is_some_and(|n| n != 1)
        || !language.is_none_or(|wanted| wanted.eq_ignore_ascii_case(lang))
        || !condition.eq_ignore_ascii_case(grade)
        || property("mtg_foil").and_then(Value::as_bool) != Some(foil)
        || ["etched", "mtg_etched", "altered", "signed"]
            .iter()
            .any(|key| property(key).and_then(Value::as_bool) == Some(true))
    {
        return None;
    }
    Some(Offer {
        product_id: product.id,
        available: product.quantity,
        price: product.price,
        seller: product.user.username,
        zero: product.user.can_sell_via_hub,
        language: lang.to_owned(),
        condition: grade.to_owned(),
        finish: if foil { "foil" } else { "nonfoil" }.into(),
    })
}

impl Marketplace {
    async fn connect(token: &str) -> AppResult<Self> {
        let token = token.trim();
        if token.is_empty()
            || token.len() > credentials::MAX_TOKEN_BYTES
            || token.chars().any(char::is_whitespace)
        {
            return Err(AppError::Validation(
                "Inserisci il token API dal profilo CardTrader.".into(),
            ));
        }
        let mut auth = header::HeaderValue::from_str(&format!("Bearer {token}"))
            .map_err(|_| AppError::Validation("Token API non valido.".into()))?;
        auth.set_sensitive(true);
        let client = Client::builder()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(20))
            .user_agent("ManaTeca/0.1")
            .build()
            .map_err(|_| api_error("Impossibile preparare la connessione."))?;
        let expansions = request(
            client
                .get(format!("{BASE}/expansions"))
                .header(header::AUTHORIZATION, auth.clone()),
        )
        .await?;
        Ok(Self {
            client,
            auth,
            expansions,
            blueprints: HashMap::new(),
        })
    }

    fn get(&self, path: &str) -> RequestBuilder {
        self.client
            .get(format!("{BASE}{path}"))
            .header(header::AUTHORIZATION, self.auth.clone())
    }

    async fn offers(
        &mut self,
        item: &WishlistItem,
        scryfall: &CardIdentificationService,
    ) -> AppResult<Vec<Offer>> {
        let (language, foil, condition) = preferences(item)?;
        let expansion = self
            .expansions
            .iter()
            .find(|entry| entry.game_id == 1 && entry.code.eq_ignore_ascii_case(&item.set_code))
            .ok_or_else(|| api_error("Edizione non trovata."))?
            .id;
        if !self.blueprints.contains_key(&expansion) {
            let catalog = request(
                self.get("/blueprints/export")
                    .query(&[("expansion_id", expansion)]),
            )
            .await?;
            self.blueprints.insert(expansion, catalog);
        }
        let catalog = &self.blueprints[&expansion];
        let matching = |id: &str| {
            catalog
                .iter()
                .filter(|entry| entry.scryfall_id.as_deref() == Some(id))
                .map(|entry| entry.id)
                .collect::<Vec<_>>()
        };
        let mut candidates = matching(&item.scryfall_id);
        if candidates.is_empty() {
            if let Ok(reference) = scryfall
                .identify_by_set_and_number_lang(&item.set_code, &item.collector_number, Some("en"))
                .await
            {
                if reference.name.eq_ignore_ascii_case(&item.card_name)
                    && reference.set.eq_ignore_ascii_case(&item.set_code)
                    && reference.collector_number == item.collector_number
                {
                    candidates = matching(&reference.id);
                }
            }
        }
        let [blueprint] = candidates.as_slice() else {
            return Err(api_error("Stampa esatta non identificata con certezza."));
        };
        let mut query = self.get("/marketplace/products").query(&[
            ("blueprint_id", blueprint.to_string()),
            ("foil", foil.to_string()),
        ]);
        if let Some(language) = language {
            // The API documents only two-letter codes for its server-side filter.
            if language.len() == 2 {
                query = query.query(&[("language", language)]);
            }
        }
        let mut response: HashMap<String, Vec<Product>> = request(query).await?;
        let products = response.remove(&blueprint.to_string()).unwrap_or_default();
        Ok(products
            .into_iter()
            .filter_map(|p| filter_product(p, *blueprint, language, foil, condition))
            .collect())
    }
}

#[derive(Serialize)]
pub struct CredentialStatus {
    configured: bool,
    persistent: bool,
}

#[tauri::command]
pub fn cardtrader_credential_status() -> AppResult<CredentialStatus> {
    Ok(CredentialStatus {
        configured: credentials::read()?.is_some(),
        persistent: cfg!(windows),
    })
}

#[tauri::command]
pub async fn cardtrader_save_credential(token: String) -> AppResult<()> {
    let _guard = CREDENTIAL_GATE.lock().await;
    let token = token.trim();
    // Preserve the previous token when the replacement cannot authenticate.
    Marketplace::connect(token).await?;
    credentials::write(token)
}

#[tauri::command]
pub async fn cardtrader_disconnect() -> AppResult<()> {
    let _guard = CREDENTIAL_GATE.lock().await;
    credentials::delete()
}

async fn connect_saved() -> AppResult<Marketplace> {
    let token = credentials::read()?
        .ok_or_else(|| AppError::Validation("Collega CardTrader nelle Impostazioni.".into()))?;
    Marketplace::connect(&token).await
}

#[tauri::command]
pub async fn cardtrader_quotes(
    item_ids: Vec<String>,
    db: State<'_, Arc<Database>>,
    scryfall: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<Vec<Quote>> {
    if item_ids.is_empty() || item_ids.len() > BATCH_LIMIT {
        return Err(api_error("Seleziona da 1 a 30 carte."));
    }
    let items = item_ids
        .iter()
        .map(|id| db.get_wishlist_item_by_id(id))
        .collect::<AppResult<Vec<_>>>()?;
    let mut market = connect_saved().await?;
    let mut quotes = Vec::with_capacity(items.len());
    for item in items {
        let result = market.offers(&item, &scryfall).await;
        let (offers, error) = match result {
            Ok(offers) => (offers, None),
            Err(error) => (Vec::new(), Some(error.to_string())),
        };
        quotes.push(Quote {
            item_id: item.id,
            offers,
            error,
        });
    }
    Ok(quotes)
}

#[tauri::command]
pub async fn cardtrader_add_to_cart(
    selections: Vec<CartSelection>,
    db: State<'_, Arc<Database>>,
    scryfall: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<Vec<CartResult>> {
    let products: HashSet<_> = selections.iter().map(|row| row.product_id).collect();
    let entries: HashSet<_> = selections.iter().map(|row| &row.item_id).collect();
    if selections.is_empty()
        || selections.len() > BATCH_LIMIT
        || products.len() != selections.len()
        || entries.len() != selections.len()
    {
        return Err(api_error(
            "Seleziona da 1 a 30 offerte, una diversa per ogni voce.",
        ));
    }
    let mut market = connect_saved().await?;
    let mut results = Vec::with_capacity(selections.len());
    for selection in selections {
        let result = async {
            let item = db.get_wishlist_item_by_id(&selection.item_id)?;
            let offers = market.offers(&item, &scryfall).await?;
            if selection.quantity <= 0 || selection.quantity > item.desired_quantity ||
                !offers.iter().any(|offer| offer.product_id == selection.product_id && offer.available >= selection.quantity
                    && offer.price.cents == selection.cents && offer.price.currency == selection.currency
                    && (!selection.zero || offer.zero)) {
                return Err(api_error("Offerta, quantità o prezzo cambiati. Aggiorna le offerte."));
            }
            let builder = market.client.post(format!("{BASE}/cart/add")).header(header::AUTHORIZATION, market.auth.clone())
                .json(&serde_json::json!({
                    "product_id": selection.product_id, "quantity": selection.quantity, "via_cardtrader_zero": selection.zero,
                }));
            let response: Value = request(builder).await?;
            let present = response.get("subcarts").and_then(Value::as_array).into_iter().flatten()
                .flat_map(|cart| cart.get("cart_items").and_then(Value::as_array).into_iter().flatten())
                .any(|line| {
                    let id = &line["product"]["id"];
                    (id.as_i64() == Some(selection.product_id)
                        || id.as_str().and_then(|v| v.parse().ok()) == Some(selection.product_id))
                        && line["quantity"].as_i64().is_some_and(|n| n >= selection.quantity)
                        && line["price_cents"].as_i64() == Some(selection.cents)
                        && line["price_currency"].as_str() == Some(selection.currency.as_str())
                });
            if !present { return Err(api_error("Esito da verificare nel carrello CardTrader.")); }
            Ok(())
        }.await;
        results.push(CartResult {
            item_id: selection.item_id,
            added: result.is_ok(),
            error: result.err().map(|e| e.to_string()),
        });
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offers_require_exact_printing_language_finish_and_condition() {
        let product = || {
            serde_json::from_value::<Product>(serde_json::json!({
            "id": 17, "blueprint_id": 10050, "quantity": 4, "price": {"cents": 45, "currency": "EUR"},
            "properties_hash": {"condition": "Near Mint", "mtg_language": "it", "mtg_foil": true},
            "user": {"username": "test seller", "can_sell_via_hub": true}, "bundle_size": 1
        })).unwrap()
        };
        assert!(filter_product(product(), 10050, Some("it"), true, "Near Mint").is_some());
        assert!(filter_product(product(), 10051, Some("it"), true, "Near Mint").is_none());
        assert!(filter_product(product(), 10050, Some("en"), true, "Near Mint").is_none());
        assert!(filter_product(product(), 10050, Some("it"), false, "Near Mint").is_none());
        assert!(filter_product(product(), 10050, Some("it"), true, "Slightly Played").is_none());
    }
}
