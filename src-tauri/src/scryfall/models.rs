use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
pub struct ScryfallImageUris {
    pub small: Option<String>,
    pub normal: Option<String>,
    pub large: Option<String>,
    pub png: Option<String>,
    pub art_crop: Option<String>,
    pub border_crop: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ScryfallCardFace {
    pub name: String,
    pub printed_name: Option<String>,
    pub printed_text: Option<String>,
    pub printed_type_line: Option<String>,
    pub mana_cost: Option<String>,
    pub type_line: Option<String>,
    pub oracle_text: Option<String>,
    pub colors: Option<Vec<String>>,
    pub image_uris: Option<ScryfallImageUris>,
    #[serde(default)]
    pub power: Option<String>,
    #[serde(default)]
    pub toughness: Option<String>,
    #[serde(default)]
    pub loyalty: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ScryfallPrices {
    pub eur: Option<String>,
    pub eur_foil: Option<String>,
    pub eur_etched: Option<String>,
    pub usd: Option<String>,
    pub usd_foil: Option<String>,
    pub usd_etched: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScryfallCard {
    pub id: String,
    pub oracle_id: Option<String>,
    pub name: String,
    pub printed_name: Option<String>,
    pub printed_text: Option<String>,
    pub printed_type_line: Option<String>,
    pub lang: Option<String>,
    pub set: String,
    pub set_name: String,
    pub collector_number: String,
    pub released_at: Option<String>,
    pub rarity: String,
    pub mana_cost: Option<String>,
    pub type_line: Option<String>,
    pub oracle_text: Option<String>,
    pub colors: Option<Vec<String>>,
    pub color_identity: Option<Vec<String>>,
    pub image_uris: Option<ScryfallImageUris>,
    pub card_faces: Option<Vec<ScryfallCardFace>>,
    #[serde(default)]
    pub finishes: Vec<String>,
    pub prices: Option<ScryfallPrices>,
    pub purchase_uris: Option<HashMap<String, String>>,
    pub legalities: Option<HashMap<String, String>>,
    pub scryfall_uri: Option<String>,
    pub prints_search_uri: Option<String>,
    pub games: Option<Vec<String>>,
    pub digital: Option<bool>,
    pub artist: Option<String>,
    pub flavor_text: Option<String>,
    pub layout: Option<String>,
    #[serde(default)]
    pub cmc: Option<f64>,
    #[serde(default)]
    pub power: Option<String>,
    #[serde(default)]
    pub toughness: Option<String>,
    #[serde(default)]
    pub loyalty: Option<String>,
    #[serde(default)]
    pub edhrec_rank: Option<i64>,
}

impl ScryfallCard {
    /// Older cached JSON discarded the localized rules fields. Refresh details
    /// when rules exist but their printed version has not been retained.
    pub fn needs_printed_rules(&self) -> bool {
        if self.lang.as_deref().unwrap_or("en") == "en" {
            return false;
        }
        let missing = |oracle: &Option<String>, printed: &Option<String>| {
            oracle
                .as_deref()
                .is_some_and(|text| !text.trim().is_empty())
                && printed.as_deref().is_none_or(|text| text.trim().is_empty())
        };
        if let Some(faces) = &self.card_faces {
            if !faces.is_empty() {
                return faces
                    .iter()
                    .any(|face| missing(&face.oracle_text, &face.printed_text));
            }
        }
        missing(&self.oracle_text, &self.printed_text)
    }

    /// Retrieve image URL handling both single-face and multi-face/transform cards
    pub fn get_image_url(&self, size: &str) -> Option<String> {
        if let Some(ref uris) = self.image_uris {
            return match size {
                "small" => uris.small.clone().or_else(|| uris.normal.clone()),
                "art_crop" => uris.art_crop.clone().or_else(|| uris.normal.clone()),
                "large" => uris.large.clone().or_else(|| uris.normal.clone()),
                _ => uris.normal.clone().or_else(|| uris.small.clone()),
            };
        }

        // Double-faced cards have image_uris inside card_faces
        if let Some(ref faces) = self.card_faces {
            if let Some(first_face) = faces.first() {
                if let Some(ref uris) = first_face.image_uris {
                    return match size {
                        "small" => uris.small.clone().or_else(|| uris.normal.clone()),
                        "art_crop" => uris.art_crop.clone().or_else(|| uris.normal.clone()),
                        "large" => uris.large.clone().or_else(|| uris.normal.clone()),
                        _ => uris.normal.clone().or_else(|| uris.small.clone()),
                    };
                }
            }
        }

        None
    }

    /// Parse price string in EUR to integer cents (€1.50 -> 150)
    pub fn get_eur_cents(&self) -> Option<i64> {
        self.prices
            .as_ref()
            .and_then(|p| p.eur.as_deref())
            .and_then(|s| s.parse::<f64>().ok())
            .map(|f| (f * 100.0).round() as i64)
    }

    /// Parse price string in EUR Foil to integer cents
    pub fn get_eur_foil_cents(&self) -> Option<i64> {
        self.prices
            .as_ref()
            .and_then(|p| p.eur_foil.as_deref())
            .and_then(|s| s.parse::<f64>().ok())
            .map(|f| (f * 100.0).round() as i64)
    }

    /// Parse price string in USD to integer cents ($1.50 -> 150)
    pub fn get_usd_cents(&self) -> Option<i64> {
        self.prices
            .as_ref()
            .and_then(|p| p.usd.as_deref())
            .and_then(|s| s.parse::<f64>().ok())
            .map(|f| (f * 100.0).round() as i64)
    }

    /// Parse price string in USD Foil to integer cents
    pub fn get_usd_foil_cents(&self) -> Option<i64> {
        self.prices
            .as_ref()
            .and_then(|p| p.usd_foil.as_deref())
            .and_then(|s| s.parse::<f64>().ok())
            .map(|f| (f * 100.0).round() as i64)
    }

    pub fn is_paper(&self) -> bool {
        if let Some(ref g) = self.games {
            g.iter().any(|game| game.eq_ignore_ascii_case("paper"))
        } else {
            !self.digital.unwrap_or(false)
        }
    }

    pub fn to_search_result(&self) -> ScryfallSearchResult {
        let is_paper = self.is_paper();
        ScryfallSearchResult {
            scryfall_id: self.id.clone(),
            oracle_id: self.oracle_id.clone(),
            name: self.name.clone(),
            printed_name: self.printed_name.clone(),
            printed_text: self.printed_text.clone(),
            printed_type_line: self.printed_type_line.clone(),
            set_code: self.set.to_uppercase(),
            set_name: self.set_name.clone(),
            collector_number: self.collector_number.clone(),
            released_at: self.released_at.clone(),
            rarity: self.rarity.clone(),
            mana_cost: self.mana_cost.clone(),
            type_line: self.type_line.clone(),
            oracle_text: self.oracle_text.clone(),
            colors: self.colors.clone().unwrap_or_default(),
            image_url: self.get_image_url("normal"),
            image_small: self.get_image_url("small"),
            image_art_crop: self.get_image_url("art_crop"),
            finishes: if self.finishes.is_empty() {
                vec!["nonfoil".to_string()]
            } else {
                self.finishes.clone()
            },
            price_eur: self.get_eur_cents(),
            price_eur_foil: self.get_eur_foil_cents(),
            price_usd: self.get_usd_cents(),
            price_usd_foil: self.get_usd_foil_cents(),
            purchase_uris: self.purchase_uris.clone(),
            legalities: self.legalities.clone(),
            scryfall_uri: self.scryfall_uri.clone(),
            prints_search_uri: self.prints_search_uri.clone(),
            lang: self.lang.clone().unwrap_or_else(|| "en".to_string()),
            games: self.games.clone().unwrap_or_default(),
            is_paper,
            digital: self.digital.unwrap_or(false),
            artist: self.artist.clone(),
            card_faces: self.card_faces.clone(),
            color_identity: self.color_identity.clone().unwrap_or_default(),
            cmc: self.cmc,
            power: self.power.clone(),
            toughness: self.toughness.clone(),
            loyalty: self.loyalty.clone(),
            edhrec_rank: self.edhrec_rank,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ScryfallSet {
    pub id: String,
    pub code: String,
    pub name: String,
    pub set_type: String,
    pub released_at: Option<String>,
    pub card_count: u32,
    pub digital: Option<bool>,
    pub foil_only: Option<bool>,
    pub nonfoil_only: Option<bool>,
    pub scryfall_uri: Option<String>,
    pub icon_svg_uri: Option<String>,
    pub search_uri: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScryfallList<T> {
    pub object: String,
    pub total_cards: Option<u32>,
    pub has_more: bool,
    pub next_page: Option<String>,
    pub data: Vec<T>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScryfallAutocomplete {
    pub object: String,
    pub total_values: u32,
    pub data: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScryfallSearchResult {
    pub scryfall_id: String,
    pub oracle_id: Option<String>,
    pub name: String,
    pub printed_name: Option<String>,
    pub printed_text: Option<String>,
    pub printed_type_line: Option<String>,
    pub set_code: String,
    pub set_name: String,
    pub collector_number: String,
    pub released_at: Option<String>,
    pub rarity: String,
    pub mana_cost: Option<String>,
    pub type_line: Option<String>,
    pub oracle_text: Option<String>,
    pub colors: Vec<String>,
    #[serde(default)]
    pub color_identity: Vec<String>,
    pub image_url: Option<String>,
    pub image_small: Option<String>,
    pub image_art_crop: Option<String>,
    pub finishes: Vec<String>,
    pub price_eur: Option<i64>,
    pub price_eur_foil: Option<i64>,
    #[serde(default)]
    pub price_usd: Option<i64>,
    #[serde(default)]
    pub price_usd_foil: Option<i64>,
    #[serde(default)]
    pub cmc: Option<f64>,
    #[serde(default)]
    pub power: Option<String>,
    #[serde(default)]
    pub toughness: Option<String>,
    #[serde(default)]
    pub loyalty: Option<String>,
    #[serde(default)]
    pub edhrec_rank: Option<i64>,
    pub purchase_uris: Option<HashMap<String, String>>,
    pub legalities: Option<HashMap<String, String>>,
    pub scryfall_uri: Option<String>,
    #[serde(default)]
    pub prints_search_uri: Option<String>,
    pub lang: String,
    pub games: Vec<String>,
    pub is_paper: bool,
    pub digital: bool,
    pub artist: Option<String>,
    pub card_faces: Option<Vec<ScryfallCardFace>>,
}
