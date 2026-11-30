pub(crate) mod artwork;
mod discovery;
#[cfg(windows)]
pub mod firewall;
mod game;
mod network;
pub mod rules;
mod solo;
#[cfg(windows)]
pub(crate) mod xmage;
#[cfg(windows)]
mod xmage_bridge;

use game::{Action, Id, Result, Setup};
use network::{Client, Host, Invite, Update};
use serde::Serialize;
use solo::Solo;
use std::{
    net::{Ipv4Addr, SocketAddrV4},
    sync::{Arc, Mutex},
};
use tauri::State;

#[derive(Default)]
pub struct Duels(Mutex<Option<Session>>);

enum Session {
    Network { client: Client, host: Option<Host> },
    Solo(Box<Solo>),
}

#[derive(Serialize)]
pub struct Joined {
    room_code: Option<String>,
    routes: Vec<SocketAddrV4>,
    host_port: Option<u16>,
    udp_available: bool,
    solo: bool,
    bots: Vec<usize>,
    update: Update,
}

impl Session {
    fn status(&self) -> Result<Joined> {
        let (host, solo, bots, update) = match self {
            Self::Network { client, host } => (host.as_ref(), false, vec![], client.poll(None)?),
            Self::Solo(solo) => (None, true, solo.bot_indices.clone(), solo.view()?),
        };
        Ok(Joined {
            room_code: host.map(Host::code),
            routes: host
                .map(|host| discovery::local_routes(host.port()))
                .unwrap_or_default(),
            host_port: host.map(Host::port),
            udp_available: host.is_some_and(Host::udp_available),
            solo,
            bots,
            update,
        })
    }
}

async fn blocking<T: Send + 'static>(
    run: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(run)
        .await
        .map_err(|_| "Operazione Duelli interrotta.")?
}

fn manual_route(address: Option<String>) -> Result<Option<SocketAddrV4>> {
    address
        .filter(|value| !value.trim().is_empty())
        .map(|address| {
            let address = address.trim();
            let route = address
                .parse::<SocketAddrV4>()
                .or_else(|_| {
                    address
                        .parse::<Ipv4Addr>()
                        .map(|ip| SocketAddrV4::new(ip, discovery::GAME_PORT))
                })
                .map_err(|_| {
                    "Inserisci un indirizzo IPv4 valido, eventualmente seguito dalla porta."
                })?;
            if route.ip().is_unspecified()
                || route.ip().is_multicast()
                || route.ip().is_broadcast()
                || route.port() == 0
            {
                return Err("Inserisci un indirizzo raggiungibile.".into());
            }
            Ok(route)
        })
        .transpose()
}

#[tauri::command]
pub async fn duel_host(setup: Setup, port: u16, duels: State<'_, Arc<Duels>>) -> Result<Joined> {
    let duels = duels.inner().clone();
    blocking(move || {
        let mut state = duels.0.lock().unwrap();
        if state.is_some() {
            return Err("Chiudi prima il tavolo corrente.".into());
        }
        let (host, client) = Host::start(port, setup, Some(discovery::PORT))?;
        let session = Session::Network {
            host: Some(host),
            client,
        };
        let joined = session.status()?;
        *state = Some(session);
        Ok(joined)
    })
    .await
}

#[tauri::command]
pub async fn duel_join(
    setup: Setup,
    code: String,
    address: Option<String>,
    routes: Option<Vec<SocketAddrV4>>,
    duels: State<'_, Arc<Duels>>,
) -> Result<Joined> {
    let duels = duels.inner().clone();
    let address = manual_route(address)?;
    let routes = routes
        .unwrap_or_default()
        .into_iter()
        .take(discovery::MAX_ROUTES)
        .filter(|route| discovery::lan_ip(*route.ip()) && route.port() != 0)
        .collect();
    blocking(move || {
        let mut state = duels.0.lock().unwrap();
        if state.is_some() {
            return Err("Chiudi prima il tavolo corrente.".into());
        }
        let input = code.trim();
        let invitation = if input.starts_with("mana-duelli-1.") {
            Invite::decode(input, address.map(|route| *route.ip()))?
        } else {
            discovery::join_route(input, address, routes, discovery::PORT)?
        };
        let (client, update) = Client::join(&invitation, setup)?;
        *state = Some(Session::Network { host: None, client });
        Ok(Joined {
            room_code: None,
            routes: Vec::new(),
            host_port: None,
            udp_available: false,
            solo: false,
            bots: Vec::new(),
            update,
        })
    })
    .await
}

#[tauri::command]
pub async fn duel_status(duels: State<'_, Arc<Duels>>) -> Result<Option<Joined>> {
    let duels = duels.inner().clone();
    blocking(move || {
        let state = duels.0.lock().unwrap();
        state.as_ref().map(Session::status).transpose()
    })
    .await
}

#[tauri::command]
pub async fn duel_poll(known: Option<u64>, duels: State<'_, Arc<Duels>>) -> Result<Update> {
    let duels = duels.inner().clone();
    blocking(move || {
        let state = duels.0.lock().unwrap();
        let client = match state.as_ref() {
            Some(Session::Network { client, .. }) => client.clone(),
            Some(Session::Solo(solo)) => return solo.view(),
            None => return Err("Nessuna stanza attiva.".into()),
        };
        drop(state);
        client.poll(known)
    })
    .await
}

#[tauri::command]
pub async fn duel_action(action: Action, duels: State<'_, Arc<Duels>>) -> Result<Update> {
    let duels = duels.inner().clone();
    blocking(move || {
        let mut state = duels.0.lock().unwrap();
        let client = match state.as_mut() {
            Some(Session::Network { client, .. }) => client.clone(),
            Some(Session::Solo(solo)) => return solo.act(action),
            None => return Err("Nessuna stanza attiva.".into()),
        };
        drop(state);
        client.act(action)
    })
    .await
}

#[tauri::command]
pub async fn duel_leave(concede: bool, duels: State<'_, Arc<Duels>>) -> Result<()> {
    let duels = duels.inner().clone();
    blocking(move || {
        let mut state = duels.0.lock().unwrap();
        if let Some(Session::Network { client, host: None }) = state.as_ref().filter(|_| concede) {
            client.act(Action::Concede)?;
        }
        *state = None;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn duel_solo_start(
    setups: Vec<Setup>,
    bots: Option<Vec<usize>>,
    duels: State<'_, Arc<Duels>>,
) -> Result<Joined> {
    let duels = duels.inner().clone();
    let bot_indices = bots.unwrap_or_default();
    blocking(move || {
        let mut state = duels.0.lock().unwrap();
        if state.is_some() {
            return Err("Chiudi prima il tavolo corrente.".into());
        }
        let session = Session::Solo(Box::new(Solo::start(setups, bot_indices)?));
        let joined = session.status()?;
        *state = Some(session);
        Ok(joined)
    })
    .await
}

fn with_solo(duels: &Duels, apply: impl FnOnce(&mut Solo) -> Result<Update>) -> Result<Update> {
    match duels.0.lock().unwrap().as_mut() {
        Some(Session::Solo(solo)) => apply(solo),
        _ => Err("Nessuna prova in solitaria attiva.".into()),
    }
}

#[tauri::command]
pub async fn duel_solo_switch(player: Id, duels: State<'_, Arc<Duels>>) -> Result<Update> {
    with_solo(&duels, |solo| solo.switch(player))
}

#[tauri::command]
pub async fn duel_solo_reset(duels: State<'_, Arc<Duels>>) -> Result<Update> {
    let duels = duels.inner().clone();
    blocking(move || with_solo(&duels, Solo::reset)).await
}

#[tauri::command]
pub async fn duel_allow_private_network(duels: State<'_, Arc<Duels>>) -> Result<()> {
    #[cfg(windows)]
    {
        let port = match duels.0.lock().unwrap().as_ref() {
            Some(Session::Network {
                host: Some(host), ..
            }) => host.port(),
            _ => {
                return Err(
                    "Apri una stanza prima di autorizzare Duelli sulla rete privata.".into(),
                )
            }
        };
        blocking(move || firewall::request(port)).await
    }
    #[cfg(not(windows))]
    {
        let _ = duels;
        Err("Autorizzazione disponibile su Windows.".into())
    }
}
