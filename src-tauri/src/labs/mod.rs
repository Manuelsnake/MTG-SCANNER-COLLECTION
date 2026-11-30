pub mod availability;
pub mod catalog;
pub mod forge;
pub mod legality;
pub mod scenario;
pub mod synergy;

use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use self::synergy::SpellbookClient;

pub struct LabsService {
    pub oracle_db_path: PathBuf,
    pub spellbook: SpellbookClient,
    pub forge_cancel: Arc<AtomicBool>,
}

impl LabsService {
    pub fn new(oracle_db_path: PathBuf) -> Self {
        Self {
            oracle_db_path,
            spellbook: SpellbookClient::default(),
            forge_cancel: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn oracle_path(&self) -> Option<&Path> {
        if self.oracle_db_path.exists() {
            Some(self.oracle_db_path.as_path())
        } else {
            None
        }
    }
}
