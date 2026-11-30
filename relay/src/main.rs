use futures_util::{SinkExt, StreamExt};
use manateca_relay::{config, read, send, Signal, HELLO_TIMEOUT};
use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::{oneshot, Semaphore},
    time::timeout,
};
use tokio_tungstenite::{
    tungstenite::{
        handshake::server::{Request, Response},
        http, Message,
    },
    WebSocketStream,
};
use uuid::Uuid;

type Socket = WebSocketStream<TcpStream>;
type Result<T> = std::result::Result<T, String>;
type Registry = Arc<Mutex<RegistryData>>;
const INVITE_TTL: Duration = Duration::from_secs(20 * 60);
const TICKET_TTL: Duration = Duration::from_secs(60);

#[derive(Default)]
struct RegistryData {
    rooms: HashMap<String, Room>,
    attempts: HashMap<IpAddr, (Instant, usize)>,
    hosting: HashMap<IpAddr, usize>,
}

struct Room {
    invitation: String,
    expires: Instant,
    seats: usize,
    tickets: HashMap<String, Instant>,
    resumes: HashMap<String, Instant>,
    pending: HashMap<String, oneshot::Sender<Socket>>,
    incoming: tokio::sync::mpsc::Sender<String>,
    active: Arc<Semaphore>,
    closed: tokio::sync::watch::Sender<bool>,
}

struct Hosted(Registry, String, IpAddr);
impl Drop for Hosted {
    fn drop(&mut self) {
        let mut state = self.0.lock().unwrap();
        if let Some(count) = state.hosting.get_mut(&self.2) {
            *count -= 1;
            if *count == 0 {
                state.hosting.remove(&self.2);
            }
        }
        if let Some(room) = state.rooms.remove(&self.1) {
            let _ = room.closed.send(true);
        }
    }
}

fn key() -> String {
    Uuid::new_v4().simple().to_string()
}

#[tokio::main]
async fn main() -> Result<()> {
    let bind: SocketAddr = std::env::var("MANATECA_RELAY_BIND")
        .unwrap_or_else(|_| "127.0.0.1:8787".into())
        .parse()
        .map_err(|_| "Invalid MANATECA_RELAY_BIND")?;
    let trusted_frontend = std::env::var("MANATECA_RELAY_TRUST_PROXY").as_deref() == Ok("1");
    if !bind.ip().is_loopback() {
        return Err(
            "The relay backend must listen on loopback behind its TLS reverse proxy".into(),
        );
    }
    let socket = TcpListener::bind(bind).await.map_err(|e| e.to_string())?;
    println!("ManaTeca relay listening on {bind}");
    let registry = Registry::default();
    let limit = Arc::new(Semaphore::new(128));
    loop {
        let (tcp, peer) = socket.accept().await.map_err(|e| e.to_string())?;
        let Ok(permit) = limit.clone().try_acquire_owned() else {
            continue;
        };
        let registry = registry.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let mut tcp = tcp;
            // A plain health request is deliberately separate from WebSocket upgrades.
            let mut prefix = [0; 32];
            if let Ok(Ok(count)) = timeout(HELLO_TIMEOUT, tcp.peek(&mut prefix)).await {
                if prefix[..count].starts_with(b"GET /health HTTP/") {
                    use tokio::io::AsyncWriteExt;
                    let _ = tcp
                        .write_all(
                            b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok",
                        )
                        .await;
                    return;
                }
            }
            let mut address = peer.ip();
            let handshake = tokio_tungstenite::accept_hdr_async_with_config(
                tcp,
                |req: &Request, res: Response| {
                    if req.uri().path() != "/v1/duels"
                        || req.uri().query().is_some()
                        || req.headers().contains_key("origin")
                    {
                        return Err(http::Response::builder().status(403).body(None).unwrap());
                    }
                    if trusted_frontend {
                        address = req
                            .headers()
                            .get("x-real-ip")
                            .and_then(|ip| ip.to_str().ok())
                            .and_then(|ip| ip.parse().ok())
                            .ok_or_else(|| {
                                http::Response::builder().status(403).body(None).unwrap()
                            })?;
                    }
                    Ok(res)
                },
                Some(config()),
            );
            if let Ok(Ok(socket)) = timeout(HELLO_TIMEOUT, handshake).await {
                let _ = handle(socket, registry, address).await;
            }
        });
    }
}

async fn handle(mut socket: Socket, registry: Registry, address: IpAddr) -> Result<()> {
    let request = timeout(HELLO_TIMEOUT, read(&mut socket))
        .await
        .map_err(|_| "Relay timed out")??;
    match request {
        Signal::Host { invitation, seats, code }
            if (2..=4).contains(&seats) && !invitation.is_empty() && invitation.len() <= 6000 =>
        {
            let code = match code {
                Some(code) if code.len() == 32 && code.bytes().all(|byte| byte.is_ascii_hexdigit()) => code,
                Some(_) => return Err("Invalid room identifier".into()),
                None => key(),
            };
            let (tx, mut rx) = tokio::sync::mpsc::channel(12);
            let registered = {
                let mut state = registry.lock().unwrap();
                if state.rooms.len() >= 24 || state.rooms.contains_key(&code)
                    || state.hosting.get(&address).copied().unwrap_or_default() >= 4
                {
                    false
                } else {
                    *state.hosting.entry(address).or_default() += 1;
                    state.rooms.insert(
                        code.clone(),
                        Room {
                            invitation,
                            expires: Instant::now() + INVITE_TTL,
                            seats: seats as usize - 1,
                            tickets: HashMap::new(),
                            resumes: HashMap::new(),
                            pending: HashMap::new(),
                            incoming: tx,
                            active: Arc::new(Semaphore::new(seats as usize - 1)),
                            closed: tokio::sync::watch::channel(false).0,
                        },
                    );
                    true
                }
            };
            if !registered {
                return send(
                    &mut socket,
                    Signal::Error {
                        message: "Relay full".into(),
                    },
                )
                .await;
            }
            let _host = Hosted(registry, code.clone(), address);
            send(&mut socket, Signal::Hosted { code }).await?;
            let mut tick = tokio::time::interval(Duration::from_secs(15));
            let mut last_seen = Instant::now();
            loop {
                tokio::select! {
                    pipe = rx.recv() => {
                        let Some(pipe) = pipe else { break; };
                        timeout(HELLO_TIMEOUT, send(&mut socket, Signal::Incoming { pipe })).await.map_err(|_| "Host timed out")??;
                    },
                    _ = tick.tick() => {
                        if last_seen.elapsed() > Duration::from_secs(50) { break; }
                        timeout(HELLO_TIMEOUT, socket.send(Message::Ping(Default::default()))).await.map_err(|_| "Host timed out")?.map_err(|_| "Host disconnected")?;
                    },
                    frame = socket.next() => match frame {
                        Some(Ok(Message::Pong(_) | Message::Ping(_))) => {
                            last_seen = Instant::now();
                            socket.flush().await.map_err(|_| "Host disconnected")?;
                        }
                        _ => break,
                    },
                }
            }
        }
        Signal::Resolve { code } => {
            let result = resolve(&registry, address, &code);
            send(
                &mut socket,
                match result {
                    Ok((invitation, resume)) => Signal::Resolved { invitation, resume },
                    Err(message) => Signal::Error { message },
                },
            )
            .await?;
            let _ = socket.close(None).await;
        }
        Signal::Resume { resume } => {
            let ticket = issue_ticket(&registry, &resume);
            send(
                &mut socket,
                match ticket {
                    Ok(ticket) => Signal::Ticket { ticket },
                    Err(message) => Signal::Error { message },
                },
            )
            .await?;
        }
        Signal::Guest { ticket } => {
            let Some((incoming, permit, mut closed, pipe, host)) = guest(&registry, &ticket) else {
                return send(
                    &mut socket,
                    Signal::Error {
                        message: "Room unavailable or full".into(),
                    },
                )
                .await;
            };
            let _permit = permit;
            let host = if incoming.try_send(pipe.clone()).is_ok() {
                timeout(HELLO_TIMEOUT, async {
                    let mut host = host.await.map_err(|_| "Host disconnected")?;
                    send(&mut host, Signal::Paired).await?;
                    send(&mut socket, Signal::Paired).await?;
                    Ok::<_, String>(host)
                })
                .await
                .ok()
                .and_then(std::result::Result::ok)
            } else {
                None
            };
            if let Some(host) = host {
                if !*closed.borrow() {
                    tokio::select! { _ = forward(host, socket) => {}, _ = closed.changed() => {} }
                }
            }
            let mut state = registry.lock().unwrap();
            for room in state.rooms.values_mut() {
                room.pending.remove(&pipe);
            }
        }
        Signal::Attach { pipe } => {
            let channel = registry
                .lock()
                .unwrap()
                .rooms
                .values_mut()
                .find_map(|room| room.pending.remove(&pipe));
            if let Some(channel) = channel {
                let _ = channel.send(socket);
            }
        }
        _ => return Err("Invalid relay request".into()),
    }
    Ok(())
}

fn resolve(registry: &Registry, address: IpAddr, code: &str) -> Result<(String, String)> {
    let mut state = registry.lock().unwrap();
    let now = Instant::now();
    state
        .attempts
        .retain(|_, (since, _)| now.duration_since(*since) < Duration::from_secs(60));
    if state.attempts.len() >= 1024 && !state.attempts.contains_key(&address) {
        return Err("Relay busy".into());
    }
    let attempt = state.attempts.entry(address).or_insert((now, 0));
    attempt.1 += 1;
    if attempt.1 > 24 {
        return Err("Too many attempts. Try again in a minute".into());
    }
    let room = state
        .rooms
        .get_mut(code)
        .filter(|room| now < room.expires)
        .ok_or("Room unavailable or invitation expired")?;
    room.resumes.retain(|_, expires| *expires > now);
    if room.resumes.len() >= 24 || room.active.available_permits() == 0 {
        return Err("Room full".into());
    }
    let resume = key();
    room.resumes
        .insert(resume.clone(), now + Duration::from_secs(12 * 60 * 60));
    Ok((room.invitation.clone(), resume))
}

fn issue_ticket(registry: &Registry, resume: &str) -> Result<String> {
    let now = Instant::now();
    let mut state = registry.lock().unwrap();
    let room = state
        .rooms
        .values_mut()
        .find(|room| room.resumes.get(resume).is_some_and(|expiry| now < *expiry))
        .ok_or("Room unavailable or reconnect credential expired")?;
    room.tickets.retain(|_, expires| *expires > now);
    if room.tickets.len() >= 12 || room.active.available_permits() == 0 {
        return Err("Room full".into());
    }
    let ticket = key();
    room.tickets.insert(ticket.clone(), now + TICKET_TTL);
    Ok(ticket)
}

type Guest = (
    tokio::sync::mpsc::Sender<String>,
    tokio::sync::OwnedSemaphorePermit,
    tokio::sync::watch::Receiver<bool>,
    String,
    oneshot::Receiver<Socket>,
);
fn guest(registry: &Registry, ticket: &str) -> Option<Guest> {
    let now = Instant::now();
    let mut state = registry.lock().unwrap();
    let room = state
        .rooms
        .values_mut()
        .find(|room| room.tickets.contains_key(ticket))?;
    if room.tickets.remove(ticket)? <= now {
        return None;
    }
    let permit = room.active.clone().try_acquire_owned().ok()?;
    if room.pending.len() >= room.seats {
        return None;
    }
    let (tx, rx) = oneshot::channel();
    let pipe = key();
    room.pending.insert(pipe.clone(), tx);
    Some((
        room.incoming.clone(),
        permit,
        room.closed.subscribe(),
        pipe,
        rx,
    ))
}

async fn forward(host: Socket, guest: Socket) {
    let (host_sink, host_src) = host.split();
    let (guest_sink, guest_src) = guest.split();
    tokio::select! { _ = copy(host_src, guest_sink) => {}, _ = copy(guest_src, host_sink) => {} }
}

async fn copy(
    mut src: futures_util::stream::SplitStream<Socket>,
    mut sink: futures_util::stream::SplitSink<Socket, Message>,
) {
    while let Ok(Some(Ok(message))) = timeout(Duration::from_secs(50), src.next()).await {
        match message {
            Message::Binary(bytes) => {
                if !timeout(HELLO_TIMEOUT, sink.send(Message::Binary(bytes)))
                    .await
                    .is_ok_and(|r| r.is_ok())
                {
                    break;
                }
            }
            // Split stream reads schedule automatic pong responses. Flush the opposite
            // writer via its own heartbeat, or its next binary frame.
            Message::Ping(_) | Message::Pong(_) => {
                if !timeout(HELLO_TIMEOUT, sink.send(Message::Pong(Default::default())))
                    .await
                    .is_ok_and(|r| r.is_ok())
                {
                    break;
                }
            }
            _ => break,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use manateca_relay::dial;

    #[tokio::test]
    async fn room_registration_capacity_forwarding_reconnect_and_cleanup() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("ws://{}/v1/duels", listener.local_addr().unwrap());
        let registry = Registry::default();
        let shared = registry.clone();
        let server = tokio::spawn(async move {
            while let Ok((tcp, addr)) = listener.accept().await {
                let registry = shared.clone();
                tokio::spawn(async move {
                    let socket = tokio_tungstenite::accept_async_with_config(tcp, Some(config()))
                        .await
                        .unwrap();
                    let _ = handle(socket, registry, addr.ip()).await;
                });
            }
        });
        let mut host = dial(&endpoint).await.unwrap();
        send(
            &mut host,
            Signal::Host {
                code: None,
                invitation: "fixture".into(),
                seats: 3,
            },
        )
        .await
        .unwrap();
        let Signal::Hosted { code } = read(&mut host).await.unwrap() else {
            panic!("missing room");
        };
        let addr = "127.0.0.1".parse().unwrap();
        assert!(resolve(&registry, addr, "incorrect").is_err());
        let (invitation, first) = resolve(&registry, addr, &code).unwrap();
        let (_, second) = resolve(&registry, addr, &code).unwrap();
        assert_eq!(invitation, "fixture");
        async fn pair(
            endpoint: &str,
            registry: &Registry,
            host: &mut manateca_relay::ClientSocket,
            resume: &str,
        ) -> (manateca_relay::ClientSocket, manateca_relay::ClientSocket) {
            let ticket = issue_ticket(registry, resume).unwrap();
            let mut guest = dial(endpoint).await.unwrap();
            send(
                &mut guest,
                Signal::Guest {
                    ticket: ticket.clone(),
                },
            )
            .await
            .unwrap();
            let Signal::Incoming { pipe } = read(host).await.unwrap() else {
                panic!("missing peer");
            };
            assert!(
                super::guest(registry, &ticket).is_none(),
                "ticket cannot be replayed"
            );
            let mut link = dial(endpoint).await.unwrap();
            send(&mut link, Signal::Attach { pipe }).await.unwrap();
            assert!(matches!(read(&mut link).await.unwrap(), Signal::Paired));
            assert!(matches!(read(&mut guest).await.unwrap(), Signal::Paired));
            (link, guest)
        }
        let (mut link, mut guest) = pair(&endpoint, &registry, &mut host, &first).await;
        let (_second_link, mut second_guest) = pair(&endpoint, &registry, &mut host, &second).await;
        assert!(resolve(&registry, addr, &code).is_err(), "room full");
        guest
            .send(Message::Binary(b"move".to_vec().into()))
            .await
            .unwrap();
        assert_eq!(
            link.next().await.unwrap().unwrap().into_data().as_ref(),
            b"move"
        );
        link.send(Message::Binary(b"state".to_vec().into()))
            .await
            .unwrap();
        assert_eq!(
            guest.next().await.unwrap().unwrap().into_data().as_ref(),
            b"state"
        );
        assert!(
            timeout(Duration::from_millis(50), second_guest.next())
                .await
                .is_err(),
            "peer streams stay separate"
        );
        registry
            .lock()
            .unwrap()
            .rooms
            .get_mut(&code)
            .unwrap()
            .expires = Instant::now();
        assert!(
            resolve(&registry, addr, &code).is_err(),
            "invitation expired"
        );
        guest.close(None).await.unwrap();
        timeout(Duration::from_secs(2), async {
            while registry.lock().unwrap().rooms[&code]
                .active
                .available_permits()
                == 0
            {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        let (_reconnected_host, _reconnected_guest) =
            pair(&endpoint, &registry, &mut host, &first).await;
        assert!(issue_ticket(&registry, "invalid").is_err());
        host.close(None).await.unwrap();
        assert!(matches!(
            timeout(Duration::from_secs(2), second_guest.next())
                .await
                .unwrap(),
            None | Some(Err(_)) | Some(Ok(Message::Close(_)))
        ));
        assert!(!registry.lock().unwrap().rooms.contains_key(&code));
        server.abort();
    }
}
