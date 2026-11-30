use uuid::Uuid;

use super::types::{DecisionKind, DecisionOption, PendingDecision};

pub fn create_optional_payment_decision(
    player: Uuid,
    source_card: Option<Uuid>,
    source_name: &str,
    cost_text: &str,
    stack_item_id: Option<Uuid>,
) -> PendingDecision {
    PendingDecision {
        id: Uuid::new_v4(),
        player,
        title: format!("Pagamento Facoltativo — {}", source_name),
        description: format!("Vuoi pagare {} per prevenire l'effetto?", cost_text),
        kind: DecisionKind::OptionalPayment,
        options: vec![
            DecisionOption {
                id: "pay".into(),
                label: format!("Paga {}", cost_text),
                description: Some(
                    "Paga il costo per prevenire l'effetto della magia o abilità.".into(),
                ),
            },
            DecisionOption {
                id: "decline".into(),
                label: "Non pagare".into(),
                description: Some(
                    "Rifiuta il pagamento e lascia che l'abilità si risolva normalmente.".into(),
                ),
            },
        ],
        source_card,
        source_name: source_name.to_string(),
        stack_item_id,
        context: "optional_payment".into(),
    }
}

pub fn create_legend_rule_decision(
    player: Uuid,
    legendary_name: &str,
    duplicates: &[(Uuid, String)],
) -> PendingDecision {
    let options = duplicates
        .iter()
        .map(|(id, name)| DecisionOption {
            id: id.to_string(),
            label: format!("Tieni {}", name),
            description: Some("Mantieni questo permanente sul campo di battaglia. Gli altri andranno al cimitero.".into()),
        })
        .collect();

    PendingDecision {
        id: Uuid::new_v4(),
        player,
        title: format!("Regola delle Leggende (CR 704.5j) — {}", legendary_name),
        description: format!(
            "Controlli {} copie di '{}'. Scegline una da mantenere sul campo di battaglia:",
            duplicates.len(),
            legendary_name
        ),
        kind: DecisionKind::LegendRuleChoice,
        options,
        source_card: duplicates.first().map(|(id, _)| *id),
        source_name: legendary_name.to_string(),
        stack_item_id: None,
        context: "legend_rule".into(),
    }
}

pub fn create_optional_ability_decision(
    player: Uuid,
    source_card: Option<Uuid>,
    source_name: &str,
    prompt: &str,
    stack_item_id: Option<Uuid>,
) -> PendingDecision {
    PendingDecision {
        id: Uuid::new_v4(),
        player,
        title: format!("Abilità Facoltativa — {}", source_name),
        description: prompt.to_string(),
        kind: DecisionKind::OptionalAbility,
        options: vec![
            DecisionOption {
                id: "yes".into(),
                label: "Sì, attiva l'effetto".into(),
                description: None,
            },
            DecisionOption {
                id: "no".into(),
                label: "No, rifiuta".into(),
                description: None,
            },
        ],
        source_card,
        source_name: source_name.to_string(),
        stack_item_id,
        context: "optional_ability".into(),
    }
}

pub fn create_concurrent_replacement_decision(
    player: Uuid,
    source_name: &str,
    target_name: &str,
) -> PendingDecision {
    PendingDecision {
        id: Uuid::new_v4(),
        player,
        title: format!("Ordine Effetti Sostitutivi (CR 616) — {}", source_name),
        description: format!(
            "Più effetti modificano il danno a {}. In qualità di giocatore influenzato, scegli quale applicare per primo:",
            target_name
        ),
        kind: DecisionKind::ConcurrentReplacementsChoice,
        options: vec![
            DecisionOption {
                id: "prevention_first".into(),
                label: "Applica prima la Prevenzione".into(),
                description: Some("Riduce il danno prima dell'applicazione dei modificatori di aumento.".into()),
            },
            DecisionOption {
                id: "bonus_first".into(),
                label: "Applica prima l'Aumento Danno".into(),
                description: Some("Aumenta il danno prima dell'applicazione degli scudi di prevenzione.".into()),
            },
        ],
        source_card: None,
        source_name: source_name.to_string(),
        stack_item_id: None,
        context: "concurrent_replacement".into(),
    }
}
