use serde::{Deserialize, Serialize};
use super::types::ManaPool;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SearchFilter {
    BasicLand,
    Land,
    Creature,
    Any,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Effect {
    DrawCards {
        count: usize,
    },
    GainLife {
        amount: i16,
    },
    LoseLife {
        amount: i16,
    },
    DealDamage {
        amount: i16,
    },
    AddMana {
        pool: ManaPool,
    },
    TapPermanent,
    UntapPermanent,
    DestroyPermanent,
    ExilePermanent,
    SearchLibrary {
        filter: SearchFilter,
    },
    ShuffleLibrary,
    CreateToken {
        name: String,
        power: Option<String>,
        toughness: Option<String>,
        count: usize,
    },
    Scry {
        count: usize,
    },
    Surveil {
        count: usize,
    },
    CounterSpell,
    ReturnToHand,
    AddCounter {
        name: String,
        count: i16,
    },
    AjaniMinusTwo,
    AjaniGreatheartedMinusTwo,
    AjaniUnrelentingPlusOne,
    AjaniUnrelentingMinusTwo,
    AjaniUnrelentingMinusThree,
    ChandraTorchOfDefiancePlusOneA,
    ChandraTorchOfDefiancePlusOneB,
    ChandraTorchOfDefianceMinusThree,
    ChandraTorchOfDefianceMinusSeven,
    DiscardHand,
    DrawPerCreatureControlled,
    DamageAllExceptTokens {
        amount: i16,
    },
    ModifyPowerToughnessUntilEndOfTurn {
        power: i16,
        toughness: i16,
        grant_haste: bool,
    },
    RhysticStudy,
    MillCards {
        count: usize,
    },
    MillSelf {
        count: usize,
    },
    PreventDamage {
        amount: i16,
    },
}
