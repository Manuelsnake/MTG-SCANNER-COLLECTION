use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use chrono::DateTime;
use log::warn;
use serde::{Deserialize, Serialize};
use tokio::sync::{watch, Notify};

use crate::error::{AppError, AppResult};

pub const MIN_REQUEST_INTERVAL_MS: u64 = 350; // <= 2.86 req/s (strictly <= 3 req/s)
pub const MIN_429_COOLDOWN_SECS: u64 = 60;
pub const MAX_429_COOLDOWN_SECS: u64 = 600;
pub const SCRYFALL_USER_AGENT: &str =
    "ManaTeca-ScryAndTell/0.2.21 (https://github.com/Manuelsnake/MTG-SCANNER-COLLECTION)";

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum ScryfallPriority {
    Interactive = 0,
    Background = 1,
}

#[derive(Debug, Clone)]
pub struct SearchToken {
    revision: Arc<AtomicU64>,
    expected: u64,
}

impl SearchToken {
    pub fn is_cancelled(&self) -> bool {
        self.revision.load(Ordering::Acquire) != self.expected
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScryfallRateLimitStatus {
    pub blocked: bool,
    pub retry_after_secs: u64,
    pub consecutive_429: u32,
    pub message: Option<String>,
}

tokio::task_local! {
    static TASK_PRIORITY: ScryfallPriority;
}

tokio::task_local! {
    static TASK_SEARCH_TOKEN: SearchToken;
}

pub async fn with_scryfall_priority<F>(priority: ScryfallPriority, fut: F) -> F::Output
where
    F: std::future::Future,
{
    TASK_PRIORITY.scope(priority, fut).await
}

pub async fn with_search_token<F>(token: SearchToken, fut: F) -> F::Output
where
    F: std::future::Future,
{
    TASK_SEARCH_TOKEN.scope(token, fut).await
}

pub fn current_priority() -> ScryfallPriority {
    TASK_PRIORITY
        .try_with(|p| *p)
        .unwrap_or(ScryfallPriority::Background)
}

fn current_search_token() -> Option<SearchToken> {
    TASK_SEARCH_TOKEN.try_with(Clone::clone).ok()
}

pub fn is_current_request_cancelled() -> bool {
    current_search_token().is_some_and(|t| t.is_cancelled())
}

#[derive(Clone)]
enum CachedError {
    NotFound(String),
    RateLimit(String),
    Network(String),
    Scryfall(String),
    Validation(String),
    Internal(String),
}

impl CachedError {
    fn from_app_error(err: &AppError) -> Self {
        match err {
            AppError::NotFound(m) => Self::NotFound(m.clone()),
            AppError::RateLimit(m) => Self::RateLimit(m.clone()),
            AppError::Network(m) => Self::Network(m.clone()),
            AppError::Scryfall(m) => Self::Scryfall(m.clone()),
            AppError::Validation(m) => Self::Validation(m.clone()),
            AppError::Database(e) => Self::Internal(e.to_string()),
            AppError::Migration(m)
            | AppError::Conflict(m)
            | AppError::Internal(m)
            | AppError::Io(m) => Self::Internal(m.clone()),
        }
    }

    fn into_app_error(self) -> AppError {
        match self {
            Self::NotFound(m) => AppError::NotFound(m),
            Self::RateLimit(m) => AppError::RateLimit(m),
            Self::Network(m) => AppError::Network(m),
            Self::Scryfall(m) => AppError::Scryfall(m),
            Self::Validation(m) => AppError::Validation(m),
            Self::Internal(m) => AppError::Internal(m),
        }
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct PersistedBudgetState {
    next_allowed_epoch_ms: u64,
    blocked_until_epoch_ms: u64,
    consecutive_429: u32,
}

#[derive(Clone)]
struct Waiter {
    id: u64,
    notify: Arc<Notify>,
}

struct SchedulerState {
    active: bool,
    next_allowed_epoch_ms: u64,
    blocked_until_epoch_ms: u64,
    consecutive_429: u32,
    next_ticket_id: u64,
    interactive_queue: VecDeque<Waiter>,
    background_queue: VecDeque<Waiter>,
}

impl SchedulerState {
    fn new() -> Self {
        Self {
            active: false,
            next_allowed_epoch_ms: 0,
            blocked_until_epoch_ms: 0,
            consecutive_429: 0,
            next_ticket_id: 1,
            interactive_queue: VecDeque::new(),
            background_queue: VecDeque::new(),
        }
    }

    fn wake_head(&self) {
        if let Some(front) = self
            .interactive_queue
            .front()
            .or_else(|| self.background_queue.front())
        {
            front.notify.notify_one();
        }
    }

    fn is_my_turn(&self, id: u64) -> bool {
        if let Some(front) = self.interactive_queue.front() {
            return front.id == id;
        }
        self.background_queue
            .front()
            .is_some_and(|front| front.id == id)
    }

    fn remove_ticket(&mut self, id: u64, priority: ScryfallPriority) {
        let queue = match priority {
            ScryfallPriority::Interactive => &mut self.interactive_queue,
            ScryfallPriority::Background => &mut self.background_queue,
        };
        if let Some(pos) = queue.iter().position(|w| w.id == id) {
            queue.remove(pos);
        }
    }
}

type InFlightMap = HashMap<String, watch::Receiver<Option<Result<String, CachedError>>>>;

pub struct ScryfallCoordinator {
    min_interval: Duration,
    persist_path: Option<PathBuf>,
    state: Mutex<SchedulerState>,
    in_flight: Mutex<InFlightMap>,
    channels: Mutex<HashMap<String, Arc<AtomicU64>>>,
}

static GLOBAL_COORDINATOR: OnceLock<Arc<ScryfallCoordinator>> = OnceLock::new();

impl ScryfallCoordinator {
    pub fn global() -> &'static Arc<ScryfallCoordinator> {
        GLOBAL_COORDINATOR.get_or_init(|| {
            let persist_path =
                if cfg!(test) || std::env::var_os("MANATECA_SCRYFALL_DISABLE_IPC").is_some() {
                    None
                } else {
                    Some(std::env::temp_dir().join("manateca-scryfall-budget.json"))
                };
            Arc::new(Self::new_with_config(
                Duration::from_millis(MIN_REQUEST_INTERVAL_MS),
                persist_path,
            ))
        })
    }

    pub fn new_isolated(min_interval: Duration, persist_path: Option<PathBuf>) -> Arc<Self> {
        Arc::new(Self::new_with_config(min_interval, persist_path))
    }

    fn new_with_config(min_interval: Duration, persist_path: Option<PathBuf>) -> Self {
        let mut initial = SchedulerState::new();
        if let Some(ref path) = persist_path {
            if let Some(persisted) = read_persisted_state(path) {
                initial.next_allowed_epoch_ms = persisted.next_allowed_epoch_ms;
                initial.blocked_until_epoch_ms = persisted.blocked_until_epoch_ms;
                initial.consecutive_429 = persisted.consecutive_429;
            }
        }
        Self {
            min_interval,
            persist_path,
            state: Mutex::new(initial),
            in_flight: Mutex::new(HashMap::new()),
            channels: Mutex::new(HashMap::new()),
        }
    }

    /// Bumps the monotonic revision counter for a named search channel so older
    /// queued requests in that channel abort before touching the network.
    pub async fn next_search_token(&self, channel: &str) -> SearchToken {
        let rev = {
            let mut map = self.channels.lock().unwrap_or_else(|e| e.into_inner());
            map.entry(channel.to_string())
                .or_insert_with(|| Arc::new(AtomicU64::new(0)))
                .clone()
        };
        let expected = rev.fetch_add(1, Ordering::AcqRel) + 1;
        SearchToken {
            revision: rev,
            expected,
        }
    }

    pub async fn status(&self) -> ScryfallRateLimitStatus {
        let now_ms = now_epoch_ms();
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        self.sync_from_disk_locked(&mut state);
        if state.blocked_until_epoch_ms > now_ms {
            let remaining_ms = state.blocked_until_epoch_ms - now_ms;
            let retry_after_secs = remaining_ms.div_ceil(1000).max(1);
            ScryfallRateLimitStatus {
                blocked: true,
                retry_after_secs,
                consecutive_429: state.consecutive_429,
                message: Some(format!(
                    "Limite richieste Scryfall attivo: attendi {retry_after_secs}s prima di riprovare."
                )),
            }
        } else {
            ScryfallRateLimitStatus {
                blocked: false,
                retry_after_secs: 0,
                consecutive_429: state.consecutive_429,
                message: None,
            }
        }
    }

    /// Runs a coordinated GET request with deduplication, global rate limit pacing,
    /// interactive-over-background priority, cancellation checks, and 429 cooldown enforcement.
    pub async fn execute_get<F, Fut>(&self, dedup_key: &str, executor: F) -> AppResult<String>
    where
        F: FnOnce() -> Fut,
        Fut: std::future::Future<Output = AppResult<String>>,
    {
        if is_current_request_cancelled() {
            return Err(AppError::Validation(
                "Ricerca superata da una richiesta più recente".into(),
            ));
        }

        // Check active 429 cooldown before even joining or scheduling.
        self.ensure_not_blocked().await?;

        // Join an existing identical in-flight GET or become leader cleanly.
        enum Role {
            Follower(watch::Receiver<Option<Result<String, CachedError>>>),
            Leader(watch::Sender<Option<Result<String, CachedError>>>),
        }

        let role = {
            let mut map = self.in_flight.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(existing) = map.get(dedup_key) {
                Role::Follower(existing.clone())
            } else {
                let (tx, rx) = watch::channel(None);
                map.insert(dedup_key.to_string(), rx);
                Role::Leader(tx)
            }
        };

        if let Role::Follower(mut rx) = role {
            loop {
                if is_current_request_cancelled() {
                    return Err(AppError::Validation(
                        "Ricerca superata da una richiesta più recente".into(),
                    ));
                }
                if let Some(res) = rx.borrow().clone() {
                    return res.map_err(CachedError::into_app_error);
                }
                if rx.changed().await.is_err() {
                    break;
                }
            }
            return Err(AppError::Internal(
                "Richiesta Scryfall condivisa interrotta".into(),
            ));
        }

        let tx = match role {
            Role::Leader(tx) => tx,
            Role::Follower(_) => unreachable!(),
        };
        let cleanup = InFlightCleanup {
            coordinator: self,
            key: dedup_key.to_string(),
            tx: Some(tx),
        };

        let result = self.execute_exclusive(executor).await;
        cleanup.finish(result)
    }

    /// Runs a coordinated non-deduplicated request (such as POST /cards/collection).
    pub async fn execute_exclusive<F, Fut>(&self, executor: F) -> AppResult<String>
    where
        F: FnOnce() -> Fut,
        Fut: std::future::Future<Output = AppResult<String>>,
    {
        let _permit = self.acquire_slot().await?;
        executor().await
    }

    async fn ensure_not_blocked(&self) -> AppResult<()> {
        let now_ms = now_epoch_ms();
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        self.sync_from_disk_locked(&mut state);
        if state.blocked_until_epoch_ms > now_ms {
            let secs = (state.blocked_until_epoch_ms - now_ms)
                .div_ceil(1000)
                .max(1);
            return Err(AppError::RateLimit(format!(
                "Limite richieste Scryfall (HTTP 429): attendi {secs}s prima di riprovare"
            )));
        }
        Ok(())
    }

    async fn acquire_slot(&self) -> AppResult<SlotGuard<'_>> {
        let priority = current_priority();
        let notify = Arc::new(Notify::new());

        let ticket_id = {
            let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
            let id = state.next_ticket_id;
            state.next_ticket_id += 1;
            let waiter = Waiter {
                id,
                notify: notify.clone(),
            };
            match priority {
                ScryfallPriority::Interactive => state.interactive_queue.push_back(waiter),
                ScryfallPriority::Background => state.background_queue.push_back(waiter),
            }
            id
        };

        let mut ticket_guard = TicketGuard {
            coordinator: self,
            id: ticket_id,
            priority,
            active: false,
        };

        loop {
            if is_current_request_cancelled() {
                return Err(AppError::Validation(
                    "Ricerca superata da una richiesta più recente".into(),
                ));
            }

            let sleep_dur = {
                let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                self.sync_from_disk_locked(&mut state);
                let now_ms = now_epoch_ms();

                if state.blocked_until_epoch_ms > now_ms {
                    let secs = (state.blocked_until_epoch_ms - now_ms)
                        .div_ceil(1000)
                        .max(1);
                    return Err(AppError::RateLimit(format!(
                        "Limite richieste Scryfall (HTTP 429): attendi {secs}s prima di riprovare"
                    )));
                }

                if !state.active && state.is_my_turn(ticket_id) {
                    if now_ms >= state.next_allowed_epoch_ms {
                        // Claim the single execution slot and advance pacing deadline immediately.
                        state.active = true;
                        state.remove_ticket(ticket_id, priority);
                        let interval_ms = self.min_interval.as_millis() as u64;
                        state.next_allowed_epoch_ms = now_ms.saturating_add(interval_ms);
                        self.persist_locked(&state);
                        ticket_guard.active = true;
                        return Ok(SlotGuard {
                            ticket: ticket_guard,
                        });
                    }
                    Some(Duration::from_millis(state.next_allowed_epoch_ms - now_ms))
                } else {
                    None
                }
            };

            match sleep_dur {
                Some(wait) => {
                    // Wake immediately if superseded by an interactive request or notification.
                    tokio::select! {
                        _ = tokio::time::sleep(wait) => {}
                        _ = notify.notified() => {}
                    }
                }
                None => {
                    notify.notified().await;
                }
            }
        }
    }

    pub async fn record_success(&self) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if state.consecutive_429 > 0 || state.blocked_until_epoch_ms > 0 {
            state.consecutive_429 = 0;
            state.blocked_until_epoch_ms = 0;
            self.persist_locked(&state);
        }
    }

    pub async fn record_429(&self, retry_after_secs: Option<u64>) -> u64 {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        self.sync_from_disk_locked(&mut state);
        state.consecutive_429 = state.consecutive_429.saturating_add(1);

        let escalating_floor = match state.consecutive_429 {
            0 | 1 => MIN_429_COOLDOWN_SECS,
            2 => 90,
            _ => 150,
        };
        let requested = retry_after_secs.unwrap_or(MIN_429_COOLDOWN_SECS);
        let pause_secs = requested.max(escalating_floor).min(MAX_429_COOLDOWN_SECS);

        let now_ms = now_epoch_ms();
        let target_ms = now_ms.saturating_add(pause_secs.saturating_mul(1000));
        if target_ms > state.blocked_until_epoch_ms {
            state.blocked_until_epoch_ms = target_ms;
        }
        state.next_allowed_epoch_ms = state
            .next_allowed_epoch_ms
            .max(state.blocked_until_epoch_ms);

        self.persist_locked(&state);

        // Wake all queued waiters so they abort quickly with RateLimit instead of waiting.
        for waiter in state
            .interactive_queue
            .iter()
            .chain(state.background_queue.iter())
        {
            waiter.notify.notify_one();
        }

        warn!(
            "Scryfall HTTP 429 detected (consecutive={}): global cooldown set for {}s",
            state.consecutive_429, pause_secs
        );
        pause_secs
    }

    fn sync_from_disk_locked(&self, state: &mut SchedulerState) {
        let Some(ref path) = self.persist_path else {
            return;
        };
        if let Some(persisted) = read_persisted_state(path) {
            if persisted.next_allowed_epoch_ms > state.next_allowed_epoch_ms {
                state.next_allowed_epoch_ms = persisted.next_allowed_epoch_ms;
            }
            if persisted.blocked_until_epoch_ms > state.blocked_until_epoch_ms {
                state.blocked_until_epoch_ms = persisted.blocked_until_epoch_ms;
            }
            if persisted.consecutive_429 > state.consecutive_429 {
                state.consecutive_429 = persisted.consecutive_429;
            }
        }
    }

    fn persist_locked(&self, state: &SchedulerState) {
        let Some(ref path) = self.persist_path else {
            return;
        };
        let snapshot = PersistedBudgetState {
            next_allowed_epoch_ms: state.next_allowed_epoch_ms,
            blocked_until_epoch_ms: state.blocked_until_epoch_ms,
            consecutive_429: state.consecutive_429,
        };
        if let Ok(json) = serde_json::to_string(&snapshot) {
            let _ = std::fs::write(path, json);
        }
    }
}

struct TicketGuard<'a> {
    coordinator: &'a ScryfallCoordinator,
    id: u64,
    priority: ScryfallPriority,
    active: bool,
}

impl Drop for TicketGuard<'_> {
    fn drop(&mut self) {
        let mut state = self
            .coordinator
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        state.remove_ticket(self.id, self.priority);
        if self.active {
            state.active = false;
        }
        state.wake_head();
    }
}

struct SlotGuard<'a> {
    ticket: TicketGuard<'a>,
}

impl Drop for SlotGuard<'_> {
    fn drop(&mut self) {
        let mut state = self
            .ticket
            .coordinator
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        state.active = false;
        self.ticket.active = false;
        state.wake_head();
    }
}

struct InFlightCleanup<'a> {
    coordinator: &'a ScryfallCoordinator,
    key: String,
    tx: Option<watch::Sender<Option<Result<String, CachedError>>>>,
}

impl<'a> InFlightCleanup<'a> {
    fn finish(mut self, result: AppResult<String>) -> AppResult<String> {
        let broadcast_val = match &result {
            Ok(body) => Ok(body.clone()),
            Err(err) => Err(CachedError::from_app_error(err)),
        };
        if let Some(tx) = self.tx.take() {
            let _ = tx.send(Some(broadcast_val));
        }
        let mut map = self
            .coordinator
            .in_flight
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        map.remove(&self.key);
        result
    }
}

impl Drop for InFlightCleanup<'_> {
    fn drop(&mut self) {
        if let Some(tx) = self.tx.take() {
            let _ = tx.send(Some(Err(CachedError::Internal(
                "Richiesta Scryfall interrotta".into(),
            ))));
        }
        let mut map = self
            .coordinator
            .in_flight
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        map.remove(&self.key);
    }
}

pub fn parse_retry_after_secs(header_val: Option<&str>, body: &str) -> Option<u64> {
    if let Some(raw) = header_val.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(secs) = raw.parse::<u64>() {
            return Some(secs.max(1));
        }
        if let Ok(dt) = DateTime::parse_from_rfc2822(raw) {
            let delta = dt.timestamp() - chrono::Utc::now().timestamp();
            return Some(delta.max(1) as u64);
        }
    }

    // Fallback: inspect JSON/body text for "<N> second(s)" hints from Scryfall messages.
    let lower = body.to_ascii_lowercase();
    for marker in ["second", "seconds", "secondi"] {
        if let Some(pos) = lower.find(marker) {
            let prefix = &lower[..pos];
            let digits: String = prefix
                .trim_end()
                .chars()
                .rev()
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if !digits.is_empty() {
                let parsed: String = digits.chars().rev().collect();
                if let Ok(secs) = parsed.parse::<u64>() {
                    return Some(secs.max(1));
                }
            }
        }
    }

    None
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn read_persisted_state(path: &PathBuf) -> Option<PersistedBudgetState> {
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<PersistedBudgetState>(&raw).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scryfall::client::{ReqwestTransport, ScryfallTransport};
    use std::sync::atomic::AtomicUsize;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn parses_retry_after_header_and_body() {
        assert_eq!(parse_retry_after_secs(Some("75"), ""), Some(75));
        assert_eq!(
            parse_retry_after_secs(None, r#"{"details":"Slow down, wait 64 seconds"}"#),
            Some(64)
        );
        assert_eq!(parse_retry_after_secs(None, "HTTP 429"), None);
    }

    #[tokio::test]
    async fn enforces_max_3_rps_pacing_and_single_concurrency() {
        let coord = ScryfallCoordinator::new_isolated(Duration::from_millis(350), None);
        let hits = Arc::new(AtomicUsize::new(0));
        let in_flight_now = Arc::new(AtomicUsize::new(0));
        let max_in_flight = Arc::new(AtomicUsize::new(0));

        let started = std::time::Instant::now();
        let mut handles = Vec::new();
        for i in 0..3 {
            let c = Arc::clone(&coord);
            let h = Arc::clone(&hits);
            let now_cnt = Arc::clone(&in_flight_now);
            let max_cnt = Arc::clone(&max_in_flight);
            handles.push(tokio::spawn(async move {
                let url = format!("https://mock.local/cards/{i}");
                c.execute_get(&url, || async move {
                    let active = now_cnt.fetch_add(1, Ordering::SeqCst) + 1;
                    max_cnt.fetch_max(active, Ordering::SeqCst);
                    tokio::time::sleep(Duration::from_millis(10)).await;
                    now_cnt.fetch_sub(1, Ordering::SeqCst);
                    h.fetch_add(1, Ordering::SeqCst);
                    Ok("ok".to_string())
                })
                .await
            }));
        }

        for h in handles {
            assert_eq!(h.await.unwrap().unwrap(), "ok");
        }
        let elapsed = started.elapsed();
        assert_eq!(hits.load(Ordering::SeqCst), 3);
        assert_eq!(max_in_flight.load(Ordering::SeqCst), 1);
        // 3 spaced requests with 350ms gap require at least ~650ms (0ms, ~350ms, ~700ms).
        assert!(
            elapsed >= Duration::from_millis(620),
            "expected >= 620ms for 3 reqs at <= 3 req/s, got {:?}",
            elapsed
        );
    }

    #[tokio::test]
    async fn deduplicates_concurrent_identical_gets() {
        let coord = ScryfallCoordinator::new_isolated(Duration::from_millis(350), None);
        let hits = Arc::new(AtomicUsize::new(0));
        let mut handles = Vec::new();

        for _ in 0..4 {
            let c = Arc::clone(&coord);
            let h = Arc::clone(&hits);
            handles.push(tokio::spawn(async move {
                c.execute_get(
                    "https://mock.local/cards/named?exact=Sol+Ring",
                    || async move {
                        h.fetch_add(1, Ordering::SeqCst);
                        tokio::time::sleep(Duration::from_millis(40)).await;
                        Ok(r#"{"name":"Sol Ring"}"#.to_string())
                    },
                )
                .await
            }));
        }

        for h in handles {
            assert_eq!(h.await.unwrap().unwrap(), r#"{"name":"Sol Ring"}"#);
        }
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn interactive_priority_preempts_background_and_obsolete_search_cancels() {
        let coord = ScryfallCoordinator::new_isolated(Duration::from_millis(120), None);
        let order = Arc::new(Mutex::new(Vec::<&'static str>::new()));

        // Leader occupies the first pacing window.
        let leader = {
            let c = Arc::clone(&coord);
            let o = Arc::clone(&order);
            tokio::spawn(async move {
                with_scryfall_priority(ScryfallPriority::Background, async {
                    c.execute_get("https://mock.local/lead", || async move {
                        o.lock().unwrap().push("lead");
                        tokio::time::sleep(Duration::from_millis(40)).await;
                        Ok("lead".into())
                    })
                    .await
                })
                .await
            })
        };
        tokio::time::sleep(Duration::from_millis(10)).await;

        let bg = {
            let c = Arc::clone(&coord);
            let o = Arc::clone(&order);
            tokio::spawn(async move {
                with_scryfall_priority(ScryfallPriority::Background, async {
                    c.execute_get("https://mock.local/bg", || async move {
                        o.lock().unwrap().push("bg");
                        Ok("bg".into())
                    })
                    .await
                })
                .await
            })
        };

        let interactive = {
            let c = Arc::clone(&coord);
            let o = Arc::clone(&order);
            tokio::spawn(async move {
                with_scryfall_priority(ScryfallPriority::Interactive, async {
                    c.execute_get("https://mock.local/manual", || async move {
                        o.lock().unwrap().push("manual");
                        Ok("manual".into())
                    })
                    .await
                })
                .await
            })
        };

        // Obsolete search token test: bumped before running.
        let tok_old = coord.next_search_token("manual_search").await;
        let _tok_new = coord.next_search_token("manual_search").await;
        let cancelled = with_scryfall_priority(
            ScryfallPriority::Interactive,
            with_search_token(
                tok_old,
                coord.execute_get("https://mock.local/obsolete", || async {
                    panic!("obsolete search must never execute network closure");
                }),
            ),
        )
        .await;
        assert!(matches!(cancelled, Err(AppError::Validation(_))));

        leader.await.unwrap().unwrap();
        interactive.await.unwrap().unwrap();
        bg.await.unwrap().unwrap();

        let executed = order.lock().unwrap().clone();
        assert_eq!(executed, vec!["lead", "manual", "bg"]);
    }

    #[tokio::test]
    async fn local_http_mock_429_enforces_cooldown_headers_and_zero_retries() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let req_count = Arc::new(AtomicUsize::new(0));
        let seen_ua = Arc::new(Mutex::new(String::new()));
        let seen_accept = Arc::new(Mutex::new(String::new()));

        let srv_count = Arc::clone(&req_count);
        let srv_ua = Arc::clone(&seen_ua);
        let srv_accept = Arc::clone(&seen_accept);
        let server = tokio::spawn(async move {
            for _ in 0..1 {
                let (mut sock, _) = listener.accept().await.unwrap();
                srv_count.fetch_add(1, Ordering::SeqCst);
                let mut buf = [0u8; 2048];
                let n = sock.read(&mut buf).await.unwrap();
                let req = String::from_utf8_lossy(&buf[..n]);
                for line in req.lines() {
                    if let Some(v) = line
                        .strip_prefix("user-agent:")
                        .or_else(|| line.strip_prefix("User-Agent:"))
                    {
                        *srv_ua.lock().unwrap() = v.trim().to_string();
                    }
                    if let Some(v) = line
                        .strip_prefix("accept:")
                        .or_else(|| line.strip_prefix("Accept:"))
                    {
                        *srv_accept.lock().unwrap() = v.trim().to_string();
                    }
                }
                let body = r#"{"object":"error","code":"rate_limit_exceeded","details":"Wait 75 seconds"}"#;
                let resp = format!(
                    "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 75\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = sock.write_all(resp.as_bytes()).await;
            }
        });

        let coord = ScryfallCoordinator::new_isolated(Duration::from_millis(350), None);
        let transport = ReqwestTransport::with_coordinator(Arc::clone(&coord));
        let url = format!("http://{addr}/cards/search?q=krenko");

        let first = transport.get(&url).await;
        assert!(
            matches!(first, Err(AppError::RateLimit(ref msg)) if msg.contains("75s")),
            "got {:?}",
            first
        );

        // Subsequent call during cooldown must fail fast WITHOUT hitting the mock server again.
        let second = transport
            .get(&format!("http://{addr}/cards/search?q=lightning"))
            .await;
        assert!(matches!(second, Err(AppError::RateLimit(_))));

        // Escalating consecutive 429 pause: 2nd >= 90s, 3rd >= 150s
        let second_pause = coord.record_429(Some(10)).await;
        let third_pause = coord.record_429(Some(10)).await;
        assert!(
            second_pause >= 90,
            "expected escalating pause >= 90s, got {second_pause}"
        );
        assert!(
            third_pause >= 150,
            "expected escalating pause >= 150s, got {third_pause}"
        );

        let status = coord.status().await;
        assert!(status.blocked);
        assert!(status.retry_after_secs >= 145);

        server.await.unwrap();
        assert_eq!(
            req_count.load(Ordering::SeqCst),
            1,
            "must NOT auto-retry HTTP 429"
        );
        assert!(seen_ua.lock().unwrap().contains("ManaTeca-ScryAndTell/"));
        assert!(seen_accept.lock().unwrap().contains("application/json"));
    }
}
