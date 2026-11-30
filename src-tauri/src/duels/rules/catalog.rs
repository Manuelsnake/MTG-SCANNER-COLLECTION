use super::effects::{Effect, SearchFilter};
use super::triggers::TriggerCondition;
use super::types::{CardKind, LoyaltyAbility, ManaCost, ManaPool};

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct CardDefinition {
    pub name: String,
    pub mana_cost: Option<ManaCost>,
    pub kinds: Vec<CardKind>,
    pub spell_effects: Vec<Effect>,
    pub etb_effects: Vec<Effect>,
    pub static_trigger: Option<(TriggerCondition, String, Vec<Effect>, Option<String>)>,
    pub mana_ability: Option<ManaPool>,
    pub starting_loyalty: Option<u16>,
    pub loyalty_abilities: Vec<LoyaltyAbility>,
    pub static_vigilance: bool,
    pub static_abilities: Vec<String>,
    pub rules_supported: bool,
    pub unsupported_reason: Option<String>,
}

pub fn get_card_definition(
    name: &str,
    type_line: Option<&str>,
    oracle: Option<&str>,
    mana_cost_str: Option<&str>,
) -> CardDefinition {
    let lower_name = name.trim().to_lowercase();

    // 1. Check known catalog cards
    if let Some(mut def) = known_definition(&lower_name) {
        def.rules_supported = true;
        return def;
    }

    // 2. Incremental Oracle Parser (Template Recognition)
    parse_oracle_template(name, type_line, oracle, mana_cost_str)
}

fn known_definition(lower_name: &str) -> Option<CardDefinition> {
    match lower_name {
        // Group A: Simple Spells
        "divination" | "divinazione" => Some(CardDefinition {
            name: "Divination".into(),
            mana_cost: Some(ManaCost::parse("{2}{U}")),
            kinds: vec![CardKind::Sorcery],
            spell_effects: vec![Effect::DrawCards { count: 2 }],
            ..Default::default()
        }),
        "opt" | "optare" => Some(CardDefinition {
            name: "Opt".into(),
            mana_cost: Some(ManaCost::parse("{U}")),
            kinds: vec![CardKind::Instant],
            spell_effects: vec![
                Effect::Scry { count: 1 },
                Effect::DrawCards { count: 1 },
            ],
            ..Default::default()
        }),
        "lightning bolt" | "fulmine" => Some(CardDefinition {
            name: "Lightning Bolt".into(),
            mana_cost: Some(ManaCost::parse("{R}")),
            kinds: vec![CardKind::Instant],
            spell_effects: vec![Effect::DealDamage { amount: 3 }],
            ..Default::default()
        }),
        "swords to plowshares" | "da spade a spighe!" | "da spade a spighe" => Some(CardDefinition {
            name: "Swords to Plowshares".into(),
            mana_cost: Some(ManaCost::parse("{W}")),
            kinds: vec![CardKind::Instant],
            spell_effects: vec![Effect::ExilePermanent],
            ..Default::default()
        }),
        "counterspell" | "contromagia" => Some(CardDefinition {
            name: "Counterspell".into(),
            mana_cost: Some(ManaCost::parse("{U}{U}")),
            kinds: vec![CardKind::Instant],
            spell_effects: vec![Effect::CounterSpell],
            ..Default::default()
        }),

        // Group B: Permanents & Mana
        "sol ring" | "anello solare" => Some(CardDefinition {
            name: "Sol Ring".into(),
            mana_cost: Some(ManaCost::parse("{1}")),
            kinds: vec![CardKind::Artifact],
            mana_ability: Some(ManaPool { colorless: 2, ..Default::default() }),
            ..Default::default()
        }),
        "arcane signet" | "sigillo arcano" => Some(CardDefinition {
            name: "Arcane Signet".into(),
            mana_cost: Some(ManaCost::parse("{2}")),
            kinds: vec![CardKind::Artifact],
            mana_ability: Some(ManaPool { colorless: 1, ..Default::default() }),
            ..Default::default()
        }),
        "command tower" | "torre del comando" => Some(CardDefinition {
            name: "Command Tower".into(),
            mana_cost: None,
            kinds: vec![CardKind::Land],
            mana_ability: Some(ManaPool { colorless: 1, ..Default::default() }),
            ..Default::default()
        }),
        "tranquil cove"
        | "baia tranquilla"
        | "dismal backwater"
        | "acque torbide"
        | "bloodfell caves"
        | "caverne macchiate di sangue"
        | "rugged highlands"
        | "altopiani aspri"
        | "blossoming sands"
        | "sabbie fiorenti"
        | "scoured barrens"
        | "lande desolate"
        | "swiftwater cliffs"
        | "scogliere di acquarapid"
        | "jungle hollow"
        | "conca nella giungla"
        | "wind-scarred crag"
        | "rupe sfregiata dal vento"
        | "thornwood falls"
        | "cascate di boscospino" => Some(CardDefinition {
            name: "Tranquil Cove".into(),
            mana_cost: None,
            kinds: vec![CardKind::Land],
            etb_effects: vec![Effect::GainLife { amount: 1 }],
            mana_ability: Some(ManaPool { white: 1, ..Default::default() }),
            static_abilities: vec!["enters_tapped".into()],
            ..Default::default()
        }),
        "emry, lurker of the loch" | "emry, in agguato nel loch" => Some(CardDefinition {
            name: "Emry, Lurker of the Loch".into(),
            mana_cost: Some(ManaCost::parse("{2}{U}")),
            kinds: vec![CardKind::Creature],
            etb_effects: vec![Effect::MillSelf { count: 4 }],
            ..Default::default()
        }),
        "llanowar elves" | "elfi di llanowar" => Some(CardDefinition {
            name: "Llanowar Elves".into(),
            mana_cost: Some(ManaCost::parse("{G}")),
            kinds: vec![CardKind::Creature],
            mana_ability: Some(ManaPool { green: 1, ..Default::default() }),
            ..Default::default()
        }),
        "evolving wilds" | "terre selvagge in evoluzione" | "terramorphic expanse" | "distese terramorfiche" => Some(CardDefinition {
            name: "Evolving Wilds".into(),
            mana_cost: None,
            kinds: vec![CardKind::Land],
            spell_effects: vec![
                Effect::SearchLibrary { filter: SearchFilter::BasicLand },
                Effect::ShuffleLibrary,
            ],
            ..Default::default()
        }),
        "fabled passage" | "passaggio leggendario" => Some(CardDefinition {
            name: "Fabled Passage".into(),
            mana_cost: None,
            kinds: vec![CardKind::Land],
            spell_effects: vec![
                Effect::SearchLibrary { filter: SearchFilter::BasicLand },
                Effect::ShuffleLibrary,
            ],
            ..Default::default()
        }),

        // Group C: Triggered Abilities
        "soul warden" | "custode dell'anima" => Some(CardDefinition {
            name: "Soul Warden".into(),
            mana_cost: Some(ManaCost::parse("{W}")),
            kinds: vec![CardKind::Creature],
            static_trigger: Some((
                TriggerCondition::WheneverAnotherCreatureEnters,
                "Ogniqualvolta un'altra creatura entra nel campo di battaglia, guadagni 1 punto vita.".into(),
                vec![Effect::GainLife { amount: 1 }],
                None,
            )),
            rules_supported: true,
            ..Default::default()
        }),
        "essence warden" | "custode dell'essenza" => Some(CardDefinition {
            name: "Essence Warden".into(),
            mana_cost: Some(ManaCost::parse("{G}")),
            kinds: vec![CardKind::Creature],
            static_trigger: Some((
                TriggerCondition::WheneverAnotherCreatureEnters,
                "Ogniqualvolta un'altra creatura entra nel campo di battaglia, guadagni 1 punto vita.".into(),
                vec![Effect::GainLife { amount: 1 }],
                None,
            )),
            rules_supported: true,
            ..Default::default()
        }),
        "mulldrifter" | "vagabondo truffaldino" => Some(CardDefinition {
            name: "Mulldrifter".into(),
            mana_cost: Some(ManaCost::parse("{4}{U}")),
            kinds: vec![CardKind::Creature],
            etb_effects: vec![Effect::DrawCards { count: 2 }],
            ..Default::default()
        }),
        "elvish visionary" | "veggente di llanowar" | "visionaria elfica" => Some(CardDefinition {
            name: "Elvish Visionary".into(),
            mana_cost: Some(ManaCost::parse("{1}{G}")),
            kinds: vec![CardKind::Creature],
            etb_effects: vec![Effect::DrawCards { count: 1 }],
            ..Default::default()
        }),
        "spirited companion" | "compagno spiritico" => Some(CardDefinition {
            name: "Spirited Companion".into(),
            mana_cost: Some(ManaCost::parse("{1}{W}")),
            kinds: vec![CardKind::Creature, CardKind::Enchantment],
            etb_effects: vec![Effect::DrawCards { count: 1 }],
            ..Default::default()
        }),
        "doomed traveler" | "viandante condannato" => Some(CardDefinition {
            name: "Doomed Traveler".into(),
            mana_cost: Some(ManaCost::parse("{W}")),
            kinds: vec![CardKind::Creature],
            static_trigger: Some((
                TriggerCondition::WheneverCreatureDies,
                "Quando il Viandante Condannato muore, crea una pedina creatura Spirito 1/1 bianca con volare.".into(),
                vec![Effect::CreateToken {
                    name: "Spirito 1/1 Volare".into(),
                    power: Some("1".into()),
                    toughness: Some("1".into()),
                    count: 1,
                }],
                None,
            )),
            ..Default::default()
        }),
        "dragon fodder" | "foraggio per draghi" => Some(CardDefinition {
            name: "Dragon Fodder".into(),
            mana_cost: Some(ManaCost::parse("{1}{R}")),
            kinds: vec![CardKind::Sorcery],
            spell_effects: vec![Effect::CreateToken {
                name: "Goblin 1/1".into(),
                power: Some("1".into()),
                toughness: Some("1".into()),
                count: 2,
            }],
            ..Default::default()
        }),
        "raise the alarm" | "dare l'allarme" => Some(CardDefinition {
            name: "Raise the Alarm".into(),
            mana_cost: Some(ManaCost::parse("{1}{W}")),
            kinds: vec![CardKind::Instant],
            spell_effects: vec![Effect::CreateToken {
                name: "Soldato 1/1".into(),
                power: Some("1".into()),
                toughness: Some("1".into()),
                count: 2,
            }],
            ..Default::default()
        }),
        "hero of bladehold" | "eroina di rifugio delle lame" => Some(CardDefinition {
            name: "Hero of Bladehold".into(),
            mana_cost: Some(ManaCost::parse("{2}{W}{W}")),
            kinds: vec![CardKind::Creature],
            static_trigger: Some((
                TriggerCondition::WheneverAttacks,
                "Ogniqualvolta l'Eroina di Rifugio delle Lame attacca, crea due pedine creatura Soldato 1/1 bianche.".into(),
                vec![Effect::CreateToken {
                    name: "Soldato 1/1".into(),
                    power: Some("1".into()),
                    toughness: Some("1".into()),
                    count: 2,
                }],
                None,
            )),
            rules_supported: true,
            ..Default::default()
        }),
        "phyrexian arena" | "arena firexiana" | "arena di phyrexia" => Some(CardDefinition {
            name: "Phyrexian Arena".into(),
            mana_cost: Some(ManaCost::parse("{1}{B}{B}")),
            kinds: vec![CardKind::Enchantment],
            static_trigger: Some((
                TriggerCondition::AtBeginningOfUpkeep,
                "All'inizio del tuo mantenimento, peschi una carta e perdi 1 punto vita.".into(),
                vec![
                    Effect::DrawCards { count: 1 },
                    Effect::LoseLife { amount: 1 },
                ],
                None,
            )),
            rules_supported: true,
            ..Default::default()
        }),
        "ajani's pridemate" | "compagno di branco di ajani" => Some(CardDefinition {
            name: "Ajani's Pridemate".into(),
            mana_cost: Some(ManaCost::parse("{1}{W}")),
            kinds: vec![CardKind::Creature],
            static_trigger: Some((
                TriggerCondition::WheneverLifeGained,
                "Ogniqualvolta guadagni punti vita, metti un segnalino +1/+1 sul Compagno di Branco di Ajani.".into(),
                vec![Effect::AddCounter {
                    name: "+1/+1".into(),
                    count: 1,
                }],
                None,
            )),
            rules_supported: true,
            ..Default::default()
        }),
        "ninja of the deep hours" | "ninja delle ore tarde" => Some(CardDefinition {
            name: "Ninja of the Deep Hours".into(),
            mana_cost: Some(ManaCost::parse("{3}{U}")),
            kinds: vec![CardKind::Creature],
            static_trigger: Some((
                TriggerCondition::WheneverDealsCombatDamage,
                "Ogniqualvolta il Ninja delle Ore Tarde infligge danno da combattimento a un giocatore, puoi pescare una carta.".into(),
                vec![Effect::DrawCards { count: 1 }],
                None,
            )),
            rules_supported: true,
            ..Default::default()
        }),

        // Group D: Commander & Advanced
        "ajani, the greathearted" | "ajani, il cuorerandagio" => Some(CardDefinition {
            name: "Ajani, the Greathearted".into(),
            mana_cost: Some(ManaCost::parse("{2}{G}{W}")),
            kinds: vec![CardKind::Planeswalker],
            starting_loyalty: Some(5),
            loyalty_abilities: vec![
                LoyaltyAbility {
                    cost: 1,
                    text: "+1: Guadagni 3 punti vita.".into(),
                    effects: vec![Effect::GainLife { amount: 3 }],
                    requires_target: false,
                },
                LoyaltyAbility {
                    cost: -2,
                    text: "-2: Metti un segnalino +1/+1 su ogni creatura che controlli e un segnalino fedeltà su ogni altro planeswalker che controlli.".into(),
                    effects: vec![Effect::AjaniGreatheartedMinusTwo],
                    requires_target: false,
                },
            ],
            static_vigilance: true,
            static_abilities: vec!["Le creature che controlli hanno cautela (CR 702.20).".into()],
            rules_supported: true,
            ..Default::default()
        }),
        "ajani unrelenting" => Some(CardDefinition {
            name: "Ajani Unrelenting".into(),
            mana_cost: Some(ManaCost::parse("{2}{R}{W}")),
            kinds: vec![CardKind::Planeswalker],
            starting_loyalty: Some(4),
            static_trigger: Some((
                TriggerCondition::WheneverYouActivateLoyalty,
                "Ogniqualvolta attivi un'abilità di fedeltà, crei una pedina Cadet 2/2 incolore Wizard Soldier.".into(),
                vec![Effect::CreateToken {
                    name: "Cadet 2/2".into(),
                    power: Some("2".into()),
                    toughness: Some("2".into()),
                    count: 1,
                }],
                None,
            )),
            loyalty_abilities: vec![
                LoyaltyAbility {
                    cost: 1,
                    text: "+1: Le creature che controlli prendono +1/+0 e rapidità fino alla fine del turno.".into(),
                    effects: vec![Effect::AjaniUnrelentingPlusOne],
                    requires_target: false,
                },
                LoyaltyAbility {
                    cost: -2,
                    text: "-2: Scarta la tua mano, poi pesca una carta per ogni creatura che controlli.".into(),
                    effects: vec![Effect::AjaniUnrelentingMinusTwo],
                    requires_target: false,
                },
                LoyaltyAbility {
                    cost: -3,
                    text: "-3: Ajani infligge 4 danni a ogni creatura eccetto le pedine che controlli.".into(),
                    effects: vec![Effect::AjaniUnrelentingMinusThree],
                    requires_target: false,
                },
            ],
            static_vigilance: false,
            static_abilities: vec!["Innescata: Quando attivi un'abilità di fedeltà, crei una pedina Cadet 2/2.".into()],
            rules_supported: true,
            ..Default::default()
        }),
        "chandra, torch of defiance" | "chandra, torcia della sfida" => Some(CardDefinition {
            name: "Chandra, Torch of Defiance".into(),
            mana_cost: Some(ManaCost::parse("{2}{R}{R}")),
            kinds: vec![CardKind::Planeswalker],
            starting_loyalty: Some(4),
            loyalty_abilities: vec![
                LoyaltyAbility {
                    cost: 1,
                    text: "+1: Esilia la prima carta del tuo grimorio. Puoi lanciare quella carta. Se non lo fai, Chandra infligge 2 danni a ciascun avversario.".into(),
                    effects: vec![Effect::ChandraTorchOfDefiancePlusOneA],
                    requires_target: false,
                },
                LoyaltyAbility {
                    cost: 1,
                    text: "+1: Aggiungi {R}{R} alla tua riserva di mana.".into(),
                    effects: vec![Effect::ChandraTorchOfDefiancePlusOneB],
                    requires_target: false,
                },
                LoyaltyAbility {
                    cost: -3,
                    text: "-3: Chandra infligge 4 danni a una creatura bersaglio.".into(),
                    effects: vec![Effect::ChandraTorchOfDefianceMinusThree],
                    requires_target: true,
                },
                LoyaltyAbility {
                    cost: -7,
                    text: "-7: Ottieni un emblema con 'Ogniqualvolta lanci una magia, questo emblema infligge 5 danni a un qualsiasi bersaglio.'".into(),
                    effects: vec![Effect::ChandraTorchOfDefianceMinusSeven],
                    requires_target: false,
                },
            ],
            static_vigilance: false,
            static_abilities: vec![],
            rules_supported: true,
            ..Default::default()
        }),
        "rhystic study" | "studio ristico" => Some(CardDefinition {
            name: "Rhystic Study".into(),
            mana_cost: Some(ManaCost::parse("{2}{U}")),
            kinds: vec![CardKind::Enchantment],
            static_trigger: Some((
                TriggerCondition::WheneverOpponentCastsSpell,
                "Ogniqualvolta un avversario lancia una magia, puoi pescare una carta a meno che quel giocatore non paghi {1}.".into(),
                vec![Effect::RhysticStudy],
                Some("{1}".into()),
            )),
            ..Default::default()
        }),
        "torbran, thane of red fell" | "torbran, barone di boscofondo" => Some(CardDefinition {
            name: "Torbran, Thane of Red Fell".into(),
            mana_cost: Some(ManaCost::parse("{1}{R}{R}{R}")),
            kinds: vec![CardKind::Creature],
            static_abilities: vec![
                "Se una fonte rossa che controlli sta per infliggere danno a un avversario o a un permanente controllato da un avversario, infligge invece quel danno più 2 (CR 614.16).".into(),
            ],
            rules_supported: true,
            ..Default::default()
        }),
        "teferi's tutelage" | "tutoraggio di teferi" => Some(CardDefinition {
            name: "Teferi's Tutelage".into(),
            mana_cost: Some(ManaCost::parse("{2}{U}")),
            kinds: vec![CardKind::Enchantment],
            static_trigger: Some((
                TriggerCondition::WheneverYouDrawCard,
                "Ogniqualvolta peschi una carta, il giocatore bersaglio macina due carte.".into(),
                vec![Effect::MillCards { count: 2 }],
                None,
            )),
            rules_supported: true,
            ..Default::default()
        }),

        _ => None,
    }
}

fn parse_loyalty_from_oracle(oracle: &str) -> Vec<LoyaltyAbility> {
    let mut abilities = Vec::new();
    for line in oracle.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let s = trimmed.strip_prefix('[').unwrap_or(trimmed);
        let normalized = if let Some(idx) = s.find("]:") {
            format!("{}:{}", &s[..idx], &s[idx + 2..])
        } else {
            s.to_string()
        };
        if let Some((cost_part, rest)) = normalized.split_once(':') {
            let cost_str = cost_part.trim().replace('−', "-").replace('+', "");
            if let Ok(cost) = cost_str.parse::<i16>() {
                let text = trimmed.to_string();
                let requires_target = rest.to_lowercase().contains("target")
                    || rest.to_lowercase().contains("bersaglio");
                abilities.push(LoyaltyAbility {
                    cost,
                    text,
                    effects: vec![],
                    requires_target,
                });
            }
        }
    }
    abilities
}

fn parse_oracle_template(
    name: &str,
    type_line: Option<&str>,
    oracle: Option<&str>,
    mana_cost_str: Option<&str>,
) -> CardDefinition {
    let mut def = CardDefinition {
        name: name.to_string(),
        mana_cost: mana_cost_str.map(ManaCost::parse),
        kinds: type_line.map(CardKind::from_type_line).unwrap_or_default(),
        ..Default::default()
    };

    let Some(oracle_text) = oracle else {
        return def;
    };

    let text = oracle_text.to_lowercase();
    let is_land = def.kinds.contains(&CardKind::Land);
    let is_permanent = def.kinds.contains(&CardKind::Creature)
        || is_land
        || def.kinds.contains(&CardKind::Artifact)
        || def.kinds.contains(&CardKind::Enchantment);
    let is_instant_or_sorcery =
        def.kinds.contains(&CardKind::Instant) || def.kinds.contains(&CardKind::Sorcery);

    if is_land {
        let unconditional_tapped = (text.contains("enters the battlefield tapped")
            || text.contains("this land enters tapped")
            || text.contains("entra nel campo di battaglia tappat")
            || text.contains("questa terra entra tappat"))
            && !text.contains("unless")
            && !text.contains("a meno che")
            && !text.contains("pay")
            && !text.contains("pagare");
        if unconditional_tapped {
            def.static_abilities.push("enters_tapped".into());
        }
    }

    // 1. Mana abilities
    if text.contains("{t}: add {c}{c}") {
        def.mana_ability = Some(ManaPool {
            colorless: 2,
            ..Default::default()
        });
    } else if text.contains("{t}: add {g}") {
        def.mana_ability = Some(ManaPool {
            green: 1,
            ..Default::default()
        });
    } else if text.contains("{t}: add {u}") {
        def.mana_ability = Some(ManaPool {
            blue: 1,
            ..Default::default()
        });
    } else if text.contains("{t}: add {w}") {
        def.mana_ability = Some(ManaPool {
            white: 1,
            ..Default::default()
        });
    } else if text.contains("{t}: add {b}") {
        def.mana_ability = Some(ManaPool {
            black: 1,
            ..Default::default()
        });
    } else if text.contains("{t}: add {r}") {
        def.mana_ability = Some(ManaPool {
            red: 1,
            ..Default::default()
        });
    } else if text.contains("{t}: add one mana of any color")
        || text.contains("{t}: aggiungi un mana di un qualsiasi colore")
    {
        def.mana_ability = Some(ManaPool {
            colorless: 1,
            ..Default::default()
        });
    }

    // 2. Permanent ETB triggers (Creature, Land, Artifact, Enchantment)
    let has_etb_phrase = text.contains("enters the battlefield")
        || text.contains("entra nel campo di battaglia")
        || text.contains("when this land enters")
        || text.contains("when this creature enters")
        || text.contains("when this artifact enters")
        || text.contains("when this enchantment enters")
        || text.contains("quando questa terra entra")
        || text.contains("quando questa creatura entra")
        || text.contains("enters,")
        || text.contains("entra,");

    if is_permanent && has_etb_phrase {
        if text.contains("draw a card") || text.contains("pesca una carta") {
            def.etb_effects.push(Effect::DrawCards { count: 1 });
        } else if text.contains("draw two cards") || text.contains("pesca due carte") {
            def.etb_effects.push(Effect::DrawCards { count: 2 });
        }
        if text.contains("you gain") || text.contains("guadagni") {
            if text.contains("1 life") || text.contains("1 punto vita") {
                def.etb_effects.push(Effect::GainLife { amount: 1 });
            } else if text.contains("2 life") || text.contains("2 punti vita") {
                def.etb_effects.push(Effect::GainLife { amount: 2 });
            } else if text.contains("3 life") || text.contains("3 punti vita") {
                def.etb_effects.push(Effect::GainLife { amount: 3 });
            } else if text.contains("4 life") || text.contains("4 punti vita") {
                def.etb_effects.push(Effect::GainLife { amount: 4 });
            }
        }
        if text.contains("mill four cards")
            || text.contains("macina quattro carte")
            || text.contains("put the top four cards of your library into your graveyard")
            || text.contains("metti nel tuo cimitero le prime quattro carte del tuo grimorio")
        {
            def.etb_effects.push(Effect::MillSelf { count: 4 });
        } else if text.contains("mill three cards")
            || text.contains("macina tre carte")
            || text.contains("put the top three cards of your library into your graveyard")
            || text.contains("metti nel tuo cimitero le prime tre carte del tuo grimorio")
        {
            def.etb_effects.push(Effect::MillSelf { count: 3 });
        } else if text.contains("mill two cards")
            || text.contains("macina due carte")
            || text.contains("put the top two cards of your library into your graveyard")
            || text.contains("metti nel tuo cimitero le prime due carte del tuo grimorio")
        {
            def.etb_effects.push(Effect::MillSelf { count: 2 });
        } else if text.contains("mill a card")
            || text.contains("macina una carta")
            || text.contains("put the top card of your library into your graveyard")
            || text.contains("metti nel tuo cimitero la prima carta del tuo grimorio")
        {
            def.etb_effects.push(Effect::MillSelf { count: 1 });
        }
    }

    // 3. Spells (Instant & Sorcery)
    if is_instant_or_sorcery {
        if text.contains("draw a card") || text.contains("pesca una carta") {
            def.spell_effects.push(Effect::DrawCards { count: 1 });
        } else if text.contains("draw two cards") || text.contains("pesca due carte") {
            def.spell_effects.push(Effect::DrawCards { count: 2 });
        } else if text.contains("draw three cards") || text.contains("pesca tre carte") {
            def.spell_effects.push(Effect::DrawCards { count: 3 });
        } else if text.contains("draw four cards") || text.contains("pesca quattro carte") {
            def.spell_effects.push(Effect::DrawCards { count: 4 });
        }

        if text.contains("scry 1") || text.contains("profetizza 1") {
            def.spell_effects.insert(0, Effect::Scry { count: 1 });
        } else if text.contains("scry 2") || text.contains("profetizza 2") {
            def.spell_effects.insert(0, Effect::Scry { count: 2 });
        }

        if text.contains("surveil 1") || text.contains("sorveglia 1") {
            def.spell_effects.insert(0, Effect::Surveil { count: 1 });
        } else if text.contains("surveil 2") || text.contains("sorveglia 2") {
            def.spell_effects.insert(0, Effect::Surveil { count: 2 });
        }

        if text.contains("deals 3 damage") || text.contains("infligge 3 danni") {
            def.spell_effects.push(Effect::DealDamage { amount: 3 });
        } else if text.contains("deals 2 damage") || text.contains("infligge 2 danni") {
            def.spell_effects.push(Effect::DealDamage { amount: 2 });
        } else if text.contains("deals 4 damage") || text.contains("infligge 4 danni") {
            def.spell_effects.push(Effect::DealDamage { amount: 4 });
        }

        if text.contains("counter target spell") || text.contains("neutralizza una magia bersaglio")
        {
            def.spell_effects.push(Effect::CounterSpell);
        }
    }

    if def.kinds.contains(&CardKind::Planeswalker) {
        if text.contains("creatures you control have vigilance") || text.contains("hanno cautela") {
            def.static_vigilance = true;
            def.static_abilities
                .push("Le creature che controlli hanno cautela (CR 702.20).".into());
        }
        if def.starting_loyalty.is_none() {
            def.starting_loyalty = Some(4);
        }
        if def.loyalty_abilities.is_empty() {
            let parsed = parse_loyalty_from_oracle(oracle_text);
            if !parsed.is_empty() {
                def.loyalty_abilities = parsed;
            }
        }
        if def.loyalty_abilities.is_empty() {
            def.rules_supported = false;
            def.unsupported_reason = Some(
                "Abilità non ancora supportate automaticamente — modalità manuale disponibile."
                    .into(),
            );
        } else {
            def.rules_supported = true;
        }
    } else {
        def.rules_supported = !def.spell_effects.is_empty()
            || !def.etb_effects.is_empty()
            || def.static_trigger.is_some()
            || def.mana_ability.is_some()
            || def.kinds.contains(&CardKind::Land);
        if !def.rules_supported {
            def.unsupported_reason = Some(
                "Abilità non ancora supportate automaticamente — modalità manuale disponibile."
                    .into(),
            );
        }
    }

    def
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tranquil_cove_and_baia_tranquilla_have_tapped_and_gain_life_etb() {
        let def_it = get_card_definition(
            "Baia Tranquilla",
            Some("Terra"),
            Some("La Baia Tranquilla entra nel campo di battaglia TAPpata. Quando la Baia Tranquilla entra nel campo di battaglia, guadagni 1 punto vita. {T}: Aggiungi {W} o {U}."),
            None,
        );
        assert!(def_it
            .static_abilities
            .contains(&"enters_tapped".to_string()));
        assert_eq!(def_it.etb_effects, vec![Effect::GainLife { amount: 1 }]);

        let def_template = parse_oracle_template(
            "Custom Gainland",
            Some("Land"),
            Some("This land enters tapped. When this land enters, you gain 1 life."),
            None,
        );
        assert!(def_template
            .static_abilities
            .contains(&"enters_tapped".to_string()));
        assert_eq!(
            def_template.etb_effects,
            vec![Effect::GainLife { amount: 1 }]
        );
    }

    #[test]
    fn emry_lurker_of_the_loch_has_mill_self_4_etb() {
        let def_en = get_card_definition(
            "Emry, Lurker of the Loch",
            Some("Legendary Creature — Merfolk Wizard"),
            Some("This spell costs {1} less to cast for each artifact you control. When Emry, Lurker of the Loch enters the battlefield, mill four cards."),
            Some("{2}{U}"),
        );
        assert_eq!(def_en.etb_effects, vec![Effect::MillSelf { count: 4 }]);

        let def_template_it = parse_oracle_template(
            "Emry Custom",
            Some("Creatura Leggendaria — Mago Tritone"),
            Some("Quando questa creatura entra nel campo di battaglia, macina quattro carte."),
            Some("{2}{U}"),
        );
        assert_eq!(
            def_template_it.etb_effects,
            vec![Effect::MillSelf { count: 4 }]
        );
    }
}
