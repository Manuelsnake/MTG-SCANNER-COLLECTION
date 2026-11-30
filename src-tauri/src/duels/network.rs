use std::{
    collections::{HashMap, VecDeque},
    io::{self, Read, Write},
    net::{Ipv4Addr, SocketAddrV4, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use super::{
    discovery::{self, Responder},
    game::{Action, Game, Id, Result, Setup, View},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rustls::{
    pki_types::{CertificateDer, PrivatePkcs8KeyDer, ServerName},
    ClientConfig, ClientConnection, RootCertStore, ServerConfig, ServerConnection, StreamOwned,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[cfg(test)]
#[path = "network_tests.rs"]
mod tests;

const SERVER_NAME: &str = "manateca-duelli.local";
const PREFIX: &str = "mana-duelli-1.";
const PACKET_LIMIT: usize = 12 * 1024 * 1024;
const PRESENCE: Duration = Duration::from_secs(16);
const IO_TIMEOUT: Duration = Duration::from_secs(4);

#[derive(Clone, Serialize, Deserialize)]
pub struct Invite {
    pub(super) address: SocketAddrV4,
    pub(super) room: Id,
    pub(super) certificate: Vec<u8>,
}

impl Invite {
    #[cfg(test)]
    fn encode(&self, address: SocketAddrV4) -> String {
        let mut invite = self.clone();
        invite.address = address;
        format!(
            "{PREFIX}{}",
            URL_SAFE_NO_PAD.encode(serde_json::to_vec(&invite).expect("serializable invitation"))
        )
    }

    pub fn decode(input: &str, address: Option<Ipv4Addr>) -> Result<Self> {
        let encoded = input
            .trim()
            .strip_prefix(PREFIX)
            .filter(|s| s.len() <= 16_000)
            .ok_or("Invito Duelli non valido.")?;
        let bytes = URL_SAFE_NO_PAD
            .decode(encoded)
            .map_err(|_| "Invito Duelli non valido.")?;
        let mut invite: Self =
            serde_json::from_slice(&bytes).map_err(|_| "Invito Duelli non valido.")?;
        if let Some(address) = address {
            invite.address.set_ip(address);
        }
        if invite.address.ip().is_unspecified()
            || invite.address.ip().is_multicast()
            || invite.address.port() == 0
            || invite.certificate.len() > 4096
        {
            return Err("Indirizzo o certificato della stanza non valido.".into());
        }
        Ok(invite)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "request", rename_all = "snake_case")]
enum Request {
    Join {
        room: Id,
        token: Id,
        setup: Setup,
    },
    Poll {
        token: Id,
        known: Option<u64>,
    },
    Act {
        token: Id,
        nonce: Id,
        action: Action,
    },
}

#[derive(Serialize)]
struct Reply {
    error: Option<String>,
    snapshot: Option<View>,
    connected: Vec<Id>,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct Update {
    pub snapshot: Option<Value>,
    pub connected: Vec<Id>,
    error: Option<String>,
}

impl Update {
    pub(super) fn from_view(view: View) -> Result<Self> {
        let connected = view.players.iter().map(|player| player.id).collect();
        let snapshot =
            serde_json::to_value(view).map_err(|_| "Stato del tavolo non disponibile.")?;
        Ok(Self {
            snapshot: Some(snapshot),
            connected,
            error: None,
        })
    }
}

struct Presence {
    player: Id,
    seen: Instant,
    nonces: VecDeque<Id>,
}

struct Room {
    id: Id,
    game: Game,
    players: HashMap<Id, Presence>,
}

impl Room {
    fn connected(&self) -> Vec<Id> {
        self.players
            .values()
            .filter(|peer| peer.seen.elapsed() <= PRESENCE && self.game.contains(peer.player))
            .map(|peer| peer.player)
            .collect()
    }

    fn handle(&mut self, request: Request) -> Result<Reply> {
        let (token, known) = match request {
            Request::Join { room, token, setup } => {
                if room != self.id {
                    return Err("Invito non valido per questa stanza.".into());
                }
                if !self.players.contains_key(&token) {
                    let player = Id::new_v4();
                    self.game.join(player, setup)?;
                    self.players.insert(
                        token,
                        Presence {
                            player,
                            seen: Instant::now(),
                            nonces: VecDeque::new(),
                        },
                    );
                }
                (token, None)
            }
            Request::Poll { token, known } => (token, known),
            Request::Act {
                token,
                nonce,
                action,
            } => {
                let presence = self.players.get_mut(&token).ok_or("Sessione non valida.")?;
                presence.seen = Instant::now();
                let player = presence.player;
                if !presence.nonces.contains(&nonce) {
                    if matches!(action, Action::Start) {
                        let connected = self.connected();
                        if !self.game.participants().all(|id| connected.contains(&id)) {
                            return Err("Attendi che tutti i giocatori siano collegati.".into());
                        }
                    }
                    self.game.act(player, action)?;
                    if !self.game.contains(player) {
                        self.players.remove(&token);
                        return Ok(Reply {
                            error: None,
                            snapshot: None,
                            connected: self.connected(),
                        });
                    }
                    let nonces = &mut self
                        .players
                        .get_mut(&token)
                        .expect("authorized peer")
                        .nonces;
                    if nonces.len() >= 80 {
                        nonces.pop_front();
                    }
                    nonces.push_back(nonce);
                }
                (token, None)
            }
        };
        let peer = self.players.get_mut(&token).ok_or("Sessione non valida.")?;
        peer.seen = Instant::now();
        let snapshot = if known == Some(self.game.revision) {
            None
        } else {
            Some(self.game.view(peer.player)?)
        };
        Ok(Reply {
            error: None,
            snapshot,
            connected: self.connected(),
        })
    }
}

fn packet<R: serde::de::DeserializeOwned>(stream: &mut impl Read) -> io::Result<R> {
    let mut header = [0; 4];
    stream.read_exact(&mut header)?;
    let size = u32::from_be_bytes(header) as usize;
    if size == 0 || size > PACKET_LIMIT {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "invalid packet size",
        ));
    }
    let mut bytes = vec![0; size];
    stream.read_exact(&mut bytes)?;
    serde_json::from_slice(&bytes).map_err(io::Error::other)
}

fn send(stream: &mut impl Write, message: &impl Serialize) -> io::Result<()> {
    let bytes = serde_json::to_vec(message).map_err(io::Error::other)?;
    if bytes.len() > PACKET_LIMIT {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "packet too large",
        ));
    }
    stream.write_all(&(bytes.len() as u32).to_be_bytes())?;
    stream.write_all(&bytes)?;
    stream.flush()
}

fn socket_options(socket: &TcpStream) -> io::Result<()> {
    // Windows can inherit nonblocking mode from the listener.
    socket.set_nonblocking(false)?;
    socket.set_nodelay(true)?;
    socket.set_read_timeout(Some(IO_TIMEOUT))?;
    socket.set_write_timeout(Some(IO_TIMEOUT))
}

fn serve(
    mut stream: TcpStream,
    config: Arc<ServerConfig>,
    room: &Mutex<Room>,
    discovery: &Responder,
) -> io::Result<()> {
    socket_options(&stream)?;
    let mut first = [0; 1];
    if stream.peek(&mut first)? == 0 {
        return Ok(());
    }
    if first == [b'M'] {
        return discovery.answer_tcp(&mut stream);
    }
    let session = ServerConnection::new(config).map_err(io::Error::other)?;
    let mut stream = StreamOwned::new(session, stream);
    let request = packet(&mut stream)?;
    let result = room.lock().unwrap().handle(request);
    let reply = result.unwrap_or_else(|error| Reply {
        error: Some(error),
        snapshot: None,
        connected: Vec::new(),
    });
    send(&mut stream, &reply)
}

pub struct Host {
    stop: Arc<AtomicBool>,
    invite: Invite,
    udp_available: bool,
    #[cfg(test)]
    discovery_port: Option<u16>,
    #[cfg(test)]
    room: Arc<Mutex<Room>>,
}

impl Drop for Host {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
    }
}

fn builder_error(_: impl std::fmt::Display) -> String {
    "Impossibile configurare la connessione cifrata.".into()
}

impl Host {
    pub fn start(port: u16, setup: Setup, discovery_port: Option<u16>) -> Result<(Self, Client)> {
        let socket = TcpListener::bind((Ipv4Addr::UNSPECIFIED, port))
            .or_else(|error| {
                if port == discovery::GAME_PORT && error.kind() == io::ErrorKind::AddrInUse {
                    TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0))
                } else {
                    Err(error)
                }
            })
            .map_err(|_| "Impossibile aprire la porta TCP. Scegli un’altra porta.")?;
        let port = socket.local_addr().map_err(builder_error)?.port();
        socket.set_nonblocking(true).map_err(builder_error)?;
        let rcgen::CertifiedKey { cert, signing_key } =
            rcgen::generate_simple_self_signed(vec![SERVER_NAME.into()]).map_err(builder_error)?;
        let cert = cert.der().clone();
        let server =
            ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
                .with_protocol_versions(&[&rustls::version::TLS13])
                .map_err(builder_error)?
                .with_no_client_auth()
                .with_single_cert(
                    vec![cert.clone()],
                    PrivatePkcs8KeyDer::from(signing_key.serialize_der()).into(),
                )
                .map_err(builder_error)?;
        let invite = Invite {
            address: SocketAddrV4::new(Ipv4Addr::LOCALHOST, port),
            room: Id::new_v4(),
            certificate: cert.to_vec(),
        };
        let udp = discovery_port.and_then(|port| discovery::bind_udp(port).ok());
        let udp_available = udp.is_some();
        let responder = Arc::new(Responder::new(&invite));
        #[cfg(test)]
        let bound_discovery_port = udp
            .as_ref()
            .and_then(|socket| socket.local_addr().ok())
            .map(|address| address.port());
        let host_player = Id::new_v4();
        let client = Client::new(&invite)?;
        let room = Arc::new(Mutex::new(Room {
            id: invite.room,
            game: Game::new(host_player, setup)?,
            players: HashMap::from([(
                client.token,
                Presence {
                    player: host_player,
                    seen: Instant::now(),
                    nonces: VecDeque::new(),
                },
            )]),
        }));
        let stop = Arc::new(AtomicBool::new(false));
        let guard = stop.clone();
        let config = Arc::new(server);
        let count = Arc::new(AtomicUsize::new(0));
        #[cfg(test)]
        let test_room = room.clone();
        thread::Builder::new()
            .name("duelli-host".into())
            .spawn(move || {
                while !guard.load(Ordering::Acquire) {
                    if let Some(udp) = &udp {
                        discovery::answer_udp(udp, &responder);
                    }
                    match socket.accept() {
                        Ok((socket, _)) if count.load(Ordering::Relaxed) < 12 => {
                            count.fetch_add(1, Ordering::Relaxed);
                            struct Slot(Arc<AtomicUsize>);
                            impl Drop for Slot {
                                fn drop(&mut self) {
                                    self.0.fetch_sub(1, Ordering::Relaxed);
                                }
                            }
                            let slot = Slot(count.clone());
                            let (config, room, responder) =
                                (config.clone(), room.clone(), responder.clone());
                            let _ = thread::Builder::new().name("duelli-client".into()).spawn(
                                move || {
                                    let _slot = slot;
                                    let result = serve(socket, config, &room, &responder);
                                    #[cfg(test)]
                                    if let Err(error) = &result {
                                        eprintln!("Duelli server transport: {:?}", error.kind());
                                    }
                                    let _ = result;
                                },
                            );
                        }
                        Ok(_) => {}
                        Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                            thread::sleep(Duration::from_millis(12))
                        }
                        Err(_) => break,
                    }
                }
            })
            .map_err(builder_error)?;
        Ok((
            Self {
                stop,
                invite,
                udp_available,
                #[cfg(test)]
                discovery_port: bound_discovery_port,
                #[cfg(test)]
                room: test_room,
            },
            client,
        ))
    }

    pub fn code(&self) -> String {
        discovery::room_code(&self.invite.certificate, self.invite.room)
    }

    pub fn port(&self) -> u16 {
        self.invite.address.port()
    }

    pub fn udp_available(&self) -> bool {
        self.udp_available
    }
}

#[derive(Clone)]
pub struct Client {
    address: SocketAddrV4,
    token: Id,
    config: Arc<ClientConfig>,
}

impl Client {
    fn new(invite: &Invite) -> Result<Self> {
        let mut roots = RootCertStore::empty();
        roots
            .add(CertificateDer::from(invite.certificate.clone()))
            .map_err(builder_error)?;
        let config =
            ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
                .with_safe_default_protocol_versions()
                .map_err(builder_error)?
                .with_root_certificates(roots)
                .with_no_client_auth();
        Ok(Self {
            address: invite.address,
            token: Id::new_v4(),
            config: Arc::new(config),
        })
    }

    fn send(&self, request: &Request) -> Result<Update> {
        let exchange = || -> io::Result<Update> {
            let socket = TcpStream::connect_timeout(&self.address.into(), IO_TIMEOUT)?;
            socket_options(&socket)?;
            let name = ServerName::try_from(SERVER_NAME).expect("valid static DNS name");
            let connection =
                ClientConnection::new(self.config.clone(), name).map_err(io::Error::other)?;
            let mut stream = StreamOwned::new(connection, socket);
            send(&mut stream, request)?;
            packet(&mut stream)
        };
        let result = match exchange() {
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::ConnectionReset | io::ErrorKind::UnexpectedEof
                ) =>
            {
                exchange()
            }
            result => result,
        };
        let update = result.map_err(|error| {
            #[cfg(test)]
            eprintln!("Duelli client transport: {error:?}");
            match error.kind() {
                io::ErrorKind::InvalidData => "Impossibile verificare la connessione cifrata della stanza.".to_string(),
                _ => format!("Host non raggiungibile o connessione interrotta. Controlla rete e porta TCP {} sul firewall dell’host.", self.address.port()),
            }
        })?;
        if let Some(error) = update.error {
            return Err(error);
        }
        Ok(update)
    }

    pub fn join(invite: &Invite, setup: Setup) -> Result<(Self, Update)> {
        let client = Self::new(invite)?;
        let request = Request::Join {
            room: invite.room,
            token: client.token,
            setup,
        };
        let update = client.send(&request)?;
        Ok((client, update))
    }

    pub fn poll(&self, known: Option<u64>) -> Result<Update> {
        self.send(&Request::Poll {
            token: self.token,
            known,
        })
    }

    pub fn act(&self, action: Action) -> Result<Update> {
        self.send(&Request::Act {
            token: self.token,
            nonce: Id::new_v4(),
            action,
        })
    }
}
