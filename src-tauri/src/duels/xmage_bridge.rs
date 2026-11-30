use super::discovery;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ring::{
    aead, hmac,
    rand::{SecureRandom, SystemRandom},
};
use rustls::{
    pki_types::{CertificateDer, PrivatePkcs8KeyDer, ServerName},
    ClientConfig, RootCertStore, ServerConfig,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    io,
    net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpListener as StdListener, UdpSocket},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{
    io::{copy_bidirectional, AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    task::{JoinHandle, JoinSet},
    time::timeout,
};
use tokio_rustls::{TlsAcceptor, TlsConnector};
use uuid::Uuid;

const PREFIX: &str = "manateca-xmage-1.";
const NAME: &str = "manateca-xmage.local";
const PORT: u16 = 47643;
const DISCOVERY_PORT: u16 = 47644;
const CODE_LENGTH: usize = 12;
const CODE_ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LIFETIME: Duration = Duration::from_secs(20 * 60);
const TIMEOUT: Duration = Duration::from_secs(8);
const CONNECTION_LIMIT: usize = 12;
const PROBE: u8 = 0;
const FORWARD: u8 = 1;
const ACCEPTED: u8 = 0x4d;
const ONLINE_PREFIX: &str = "MTI-";
const SHORT_ALPHABET: &[u8] = b"23456789ABCDEFGHJKMNPQRSTVWXYZ";

fn short_online_code(input: &str) -> Option<String> {
    let code = input.trim().to_ascii_uppercase();
    (code.len() == 6 && code.bytes().all(|byte| SHORT_ALPHABET.contains(&byte))).then_some(code)
}

type Result<T> = std::result::Result<T, String>;

#[derive(Serialize, Deserialize)]
struct Invitation {
    address: SocketAddrV4,
    certificate: Vec<u8>,
    secret: [u8; 32],
    table_id: Uuid,
    password: Uuid,
}

impl Invitation {
    fn lan_code(&self) -> String {
        let mut digest = Sha256::new();
        digest.update(b"ManaTeca XMage LAN invitation v1");
        digest.update(self.address.ip().octets());
        digest.update(self.address.port().to_be_bytes());
        digest.update(self.table_id.as_bytes());
        digest.update(self.password.as_bytes());
        digest.update(self.secret);
        digest.update(&self.certificate);
        let bits = u64::from_be_bytes(digest.finalize()[..8].try_into().unwrap());
        (0..CODE_LENGTH)
            .map(|index| char::from(CODE_ALPHABET[((bits >> (59 - 5 * index)) & 31) as usize]))
            .collect()
    }
}

fn normalize_lan_code(input: &str) -> Option<String> {
    let code: String = input
        .chars()
        .filter(|character| !character.is_ascii_whitespace() && *character != '-')
        .map(|character| match character.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            value => value,
        })
        .collect();
    (code.len() == CODE_LENGTH && code.bytes().all(|byte| CODE_ALPHABET.contains(&byte)))
        .then_some(code)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Guest {
    token: String,
    table_id: Uuid,
    password: Uuid,
    socket_port: u16,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Hosted {
    invitation: String,
    lan_code: Option<String>,
}

pub(super) async fn host_online(
    endpoint: &str,
    seats: u8,
    table_id: Uuid,
    password: Uuid,
    token: String,
    proxy_port: u16,
) -> Result<(Bridge, Hosted)> {
    use manateca_relay::{dial_room, read, send, Signal, HELLO_TIMEOUT};
    let rcgen::CertifiedKey { cert, signing_key } =
        rcgen::generate_simple_self_signed(vec![NAME.into()]).map_err(error)?;
    let certificate = cert.der().clone();
    let tls = TlsAcceptor::from(Arc::new(
        ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_protocol_versions(&[&rustls::version::TLS13])
            .map_err(error)?
            .with_no_client_auth()
            .with_single_cert(
                vec![certificate.clone()],
                PrivatePkcs8KeyDer::from(signing_key.serialize_der()).into(),
            )
            .map_err(error)?,
    ));
    let secret = random().map_err(error)?;
    // The address is deliberately inert. Online guests use only the configured relay.
    let invite = Invitation {
        address: SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0),
        certificate: certificate.to_vec(),
        secret,
        table_id,
        password,
    };
    let code = Uuid::new_v4().simple().to_string();
    // The invitation key goes over WSS to the relay. It is never part of the visible code.
    let invite_key = random().map_err(error)?;
    let mut nonce_bytes = [0; 12];
    SystemRandom::new().fill(&mut nonce_bytes).map_err(error)?;
    let nonce = aead::Nonce::assume_unique_for_key(nonce_bytes);
    let cipher = aead::LessSafeKey::new(
        aead::UnboundKey::new(&aead::AES_256_GCM, &invite_key).map_err(error)?,
    );
    let mut sealed = serde_json::to_vec(&invite).map_err(error)?;
    cipher
        .seal_in_place_append_tag(nonce, aead::Aad::from(code.as_bytes()), &mut sealed)
        .map_err(error)?;
    let invitation = URL_SAFE_NO_PAD.encode([nonce_bytes.as_slice(), &sealed].concat());
    let mut socket = dial_room(endpoint, Some(&code)).await?;
    send(
        &mut socket,
        Signal::HostShort {
            invitation,
            seats,
            code: code.clone(),
            invite_key: URL_SAFE_NO_PAD.encode(invite_key),
        },
    )
    .await?;
    let Signal::HostedShort { code: hosted } = timeout(HELLO_TIMEOUT, read(&mut socket))
        .await
        .map_err(error)??
    else {
        return Err("Risposta di creazione stanza Internet non valida.".into());
    };
    if short_online_code(&hosted).is_none() {
        return Err("Identificativo stanza Internet non valido.".into());
    }
    let key = Arc::new(hmac::Key::new(hmac::HMAC_SHA256, &secret));
    let token: Arc<str> = token.into();
    let endpoint = endpoint.to_owned();
    let routing_id = code.clone();
    let task = tokio::spawn(async move {
        let mut peers = JoinSet::new();
        loop {
            tokio::select! {
                _ = peers.join_next(), if !peers.is_empty() => {},
                message = read(&mut socket) => {
                    let Ok(Signal::Incoming { pipe }) = message else { break; };
                    if peers.len() >= CONNECTION_LIMIT { continue; }
                    let (endpoint, routing_id, tls, key, token) = (endpoint.clone(), routing_id.clone(), tls.clone(), key.clone(), token.clone());
                    peers.spawn(async move {
                        let Ok(mut link) = dial_room(&endpoint, Some(&routing_id)).await else { return; };
                        if send(&mut link, Signal::Attach { pipe }).await.is_err() { return; }
                        let flow = match timeout(HELLO_TIMEOUT, read(&mut link)).await {
                            Ok(Ok(Signal::PairedFlow)) => true,
                            Ok(Ok(Signal::Paired)) => false,
                            _ => return,
                        };
                        let (transport, local) = tokio::io::duplex(manateca_relay::CHUNK * 2);
                        let _ = tokio::join!(manateca_relay::tunnel(link, transport, flow),
                            serve(local, tls, key, token, proxy_port));
                    });
                },
            }
        }
    });
    Ok((
        Bridge(task),
        Hosted {
            invitation: hosted,
            lan_code: None,
        },
    ))
}

async fn resolve_online(endpoint: &str, code: &str, key: &[u8]) -> Result<(Invitation, String)> {
    use manateca_relay::{dial_room, read, send, Signal, HELLO_TIMEOUT};
    let mut socket = dial_room(endpoint, Some(code)).await?;
    send(&mut socket, Signal::Resolve { code: code.into() }).await?;
    let Signal::Resolved { invitation, resume } = timeout(HELLO_TIMEOUT, read(&mut socket))
        .await
        .map_err(error)??
    else {
        return Err("Risposta di ricerca stanza Internet non valida.".into());
    };
    Ok((open_invitation(&invitation, code, key)?, resume))
}

fn open_invitation(invitation: &str, code: &str, key: &[u8]) -> Result<Invitation> {
    let mut sealed = URL_SAFE_NO_PAD.decode(invitation).map_err(error)?;
    let (nonce, sealed) = sealed
        .split_at_mut_checked(12)
        .ok_or("Invito Internet non valido.")?;
    let cipher =
        aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM, key).map_err(error)?);
    let data = cipher
        .open_in_place(
            aead::Nonce::try_assume_unique_for_key(nonce).map_err(error)?,
            aead::Aad::from(code.as_bytes()),
            sealed,
        )
        .map_err(|_| "La chiave dell’invito Internet non è valida.")?;
    let invite: Invitation = serde_json::from_slice(data).map_err(error)?;
    if invite.address != SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0) {
        return Err("Invito Internet non valido.".into());
    }
    Ok(invite)
}

async fn resolve_short(endpoint: &str, code: &str) -> Result<(String, Invitation, String)> {
    use manateca_relay::{dial_room, read, send, Signal, HELLO_TIMEOUT};
    let mut socket = dial_room(endpoint, Some(code)).await?;
    send(&mut socket, Signal::ResolveShort { code: code.into() }).await?;
    let Signal::ResolvedShort {
        invitation,
        resume,
        invite_key,
        room,
    } = timeout(HELLO_TIMEOUT, read(&mut socket))
        .await
        .map_err(error)??
    else {
        return Err("Risposta di ricerca stanza Internet non valida.".into());
    };
    if room.len() != 32 || !room.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Identificativo stanza Internet non valido.".into());
    }
    let key = URL_SAFE_NO_PAD.decode(invite_key).map_err(error)?;
    let invite = open_invitation(&invitation, &room, &key)?;
    Ok((room, invite, resume))
}

async fn online_pipe(
    endpoint: &str,
    id: &str,
    resume: String,
) -> Result<(manateca_relay::ClientSocket, bool)> {
    use manateca_relay::{dial_room, read, send, Signal, HELLO_TIMEOUT};
    let ticket = {
        let mut control = dial_room(endpoint, Some(id)).await?;
        send(&mut control, Signal::Resume { resume }).await?;
        let Signal::Ticket { ticket } = timeout(HELLO_TIMEOUT, read(&mut control))
            .await
            .map_err(error)??
        else {
            return Err("Credenziale di riconnessione Duelli non valida.".into());
        };
        ticket
    };
    let mut link = dial_room(endpoint, Some(id)).await?;
    send(&mut link, Signal::Guest { ticket }).await?;
    match timeout(HELLO_TIMEOUT, read(&mut link))
        .await
        .map_err(error)??
    {
        Signal::PairedFlow => Ok((link, true)),
        Signal::Paired => Ok((link, false)),
        _ => Err("Il relay non è riuscito a collegare l’ospite all’host.".into()),
    }
}

pub(super) fn is_online(code: &str) -> bool {
    (code.trim().len() == 6 && code.trim().bytes().all(|byte| byte.is_ascii_alphanumeric()))
        || code
            .trim()
            .get(..ONLINE_PREFIX.len())
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case(ONLINE_PREFIX))
}

pub(super) async fn join_online(
    endpoint: &str,
    code: &str,
    proxy_port: u16,
) -> Result<(Bridge, Guest)> {
    let (id, invite, resume) = if code.trim().len() == 6 {
        let code = short_online_code(code).ok_or("Codice stanza errato o scaduto.")?;
        resolve_short(endpoint, &code).await?
    } else {
        let (id, key) = code
            .trim()
            .get(ONLINE_PREFIX.len()..)
            .and_then(|code| code.split_once('.'))
            .filter(|(id, key)| {
                id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()) && key.len() == 43
            })
            .ok_or("Codice stanza Internet incompleto o non valido.")?;
        let key = URL_SAFE_NO_PAD
            .decode(key)
            .map_err(|_| "Chiave dell’invito Internet non valida.")?;
        let id = id.to_ascii_lowercase();
        let (invite, resume) = resolve_online(endpoint, &id, &key).await?;
        (id, invite, resume)
    };
    let tls = connector(&invite)?;
    let key = hmac::Key::new(hmac::HMAC_SHA256, &invite.secret);
    let (link, flow) = online_pipe(endpoint, &id, resume.clone()).await?;
    let (transport, local) = tokio::io::duplex(manateca_relay::CHUNK * 2);
    let (_, token) = tokio::join!(
        manateca_relay::tunnel(link, transport, flow),
        timeout(TIMEOUT, async move {
            let mut probe = authenticate(local, &tls, &key, PROBE).await?;
            let mut credential = [0; 64];
            probe.read_exact(&mut credential).await?;
            Ok::<_, io::Error>((credential, tls, key))
        }),
    );
    let (token, tls, key) = token.map_err(error)?.map_err(error)?;
    if !token.iter().all(u8::is_ascii_hexdigit) {
        return Err("Credenziale Duelli non valida.".into());
    }
    let guest = Guest {
        token: String::from_utf8(token.to_vec()).map_err(error)?,
        table_id: invite.table_id,
        password: invite.password,
        socket_port: proxy_port,
    };
    let socket = listener(SocketAddrV4::new(Ipv4Addr::LOCALHOST, proxy_port))?;
    let endpoint = endpoint.to_owned();
    let task = tokio::spawn(async move {
        let mut peers = JoinSet::new();
        loop {
            tokio::select! {
                _ = peers.join_next(), if !peers.is_empty() => {},
                incoming = socket.accept() => {
                    let Ok((mut local, _)) = incoming else { break; };
                    if peers.len() >= 4 || local.set_nodelay(true).is_err() { continue; }
                    let (endpoint, id, resume, tls, key) = (endpoint.clone(), id.clone(), resume.clone(), tls.clone(), key.clone());
                    peers.spawn(async move {
                        let Ok((link, flow)) = online_pipe(&endpoint, &id, resume).await else { return; };
                        let (transport, peer) = tokio::io::duplex(manateca_relay::CHUNK * 2);
                        let _ = tokio::join!(manateca_relay::tunnel(link, transport, flow), async {
                            if let Ok(Ok(mut remote)) = timeout(TIMEOUT, authenticate(peer, &tls, &key, FORWARD)).await {
                                let _ = copy_bidirectional(&mut local, &mut remote).await;
                            }
                        });
                    });
                },
            }
        }
    });
    Ok((Bridge(task), guest))
}

pub(super) struct Bridge(JoinHandle<()>);

impl Bridge {
    pub(super) fn is_finished(&self) -> bool {
        self.0.is_finished()
    }
}

impl Drop for Bridge {
    fn drop(&mut self) {
        self.0.abort();
    }
}

fn permitted(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    ip.is_private() || (a == 100 && (64..=127).contains(&b))
}

fn proof(key: &hmac::Key, mode: u8, challenge: &[u8; 32]) -> [u8; 33] {
    let mut message = [0; 33];
    message[0] = mode;
    message[1..].copy_from_slice(challenge);
    let tag = hmac::sign(key, &message);
    message[1..].copy_from_slice(tag.as_ref());
    message
}

fn random() -> io::Result<[u8; 32]> {
    let mut data = [0; 32];
    SystemRandom::new()
        .fill(&mut data)
        .map_err(|_| io::Error::other("Randomness unavailable"))?;
    Ok(data)
}

fn error(value: impl std::fmt::Display) -> String {
    value.to_string()
}

fn listener(address: SocketAddrV4) -> Result<TcpListener> {
    let socket = StdListener::bind(address).map_err(|cause| format!("XMage {address}: {cause}"))?;
    socket.set_nonblocking(true).map_err(error)?;
    TcpListener::from_std(socket).map_err(error)
}

async fn serve<S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin>(
    socket: S,
    tls: TlsAcceptor,
    key: Arc<hmac::Key>,
    token: Arc<str>,
    proxy_port: u16,
) -> io::Result<()> {
    let (mut stream, mode) = timeout(TIMEOUT, async {
        let mut stream = tls.accept(socket).await?;
        let challenge = random()?;
        stream.write_all(&challenge).await?;
        stream.flush().await?;
        let mut response = [0; 33];
        stream.read_exact(&mut response).await?;
        let mode = response[0];
        let mut message = response;
        message[1..].copy_from_slice(&challenge);
        if !matches!(mode, PROBE | FORWARD) || hmac::verify(&key, &message, &response[1..]).is_err()
        {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "Invalid invitation",
            ));
        }
        Ok::<_, io::Error>((stream, mode))
    })
    .await??;
    if mode == PROBE {
        timeout(TIMEOUT, async {
            stream.write_all(&[ACCEPTED]).await?;
            stream.write_all(token.as_bytes()).await?;
            stream.shutdown().await
        })
        .await??;
    } else {
        let mut proxy = timeout(
            TIMEOUT,
            TcpStream::connect((Ipv4Addr::LOCALHOST, proxy_port)),
        )
        .await??;
        proxy.set_nodelay(true)?;
        stream.write_all(&[ACCEPTED]).await?;
        stream.flush().await?;
        copy_bidirectional(&mut stream, &mut proxy).await?;
    }
    Ok(())
}

pub(super) fn choose_address(prefer_vpn: bool) -> Option<Ipv4Addr> {
    let routes = discovery::local_routes(PORT);
    if prefer_vpn {
        return routes.into_iter().map(|route| *route.ip()).find(|ip| {
            let [a, b, _, _] = ip.octets();
            a == 100 && (64..=127).contains(&b)
        });
    }
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok();
    // Ask the OS for the default IPv4 route without sending a packet.
    let default = socket.and_then(|socket| {
        socket.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
        match socket.local_addr().ok()? {
            SocketAddr::V4(address) if permitted(*address.ip()) => Some(*address.ip()),
            _ => None,
        }
    });
    default.or_else(|| {
        routes
            .into_iter()
            .map(|route| *route.ip())
            .find(|ip| ip.is_private())
    })
}

pub(super) fn host(
    ip: Ipv4Addr,
    table_id: Uuid,
    password: Uuid,
    token: String,
    proxy_port: u16,
) -> Result<(Bridge, Hosted)> {
    if !permitted(ip) {
        return Err("Usa un IPv4 privato della LAN o della VPN di questo PC.".into());
    }
    host_at(
        SocketAddrV4::new(ip, PORT),
        table_id,
        password,
        token,
        proxy_port,
        discovery::bind_udp(DISCOVERY_PORT).ok(),
    )
}

fn host_at(
    address: SocketAddrV4,
    table_id: Uuid,
    password: Uuid,
    token: String,
    proxy_port: u16,
    udp: Option<UdpSocket>,
) -> Result<(Bridge, Hosted)> {
    let socket = listener(address)?;
    let std::net::SocketAddr::V4(address) = socket.local_addr().map_err(error)? else {
        return Err("IPv4 required".into());
    };
    let rcgen::CertifiedKey { cert, signing_key } =
        rcgen::generate_simple_self_signed(vec![NAME.into()]).map_err(error)?;
    let certificate = cert.der().clone();
    let server =
        ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_protocol_versions(&[&rustls::version::TLS13])
            .map_err(error)?
            .with_no_client_auth()
            .with_single_cert(
                vec![certificate.clone()],
                PrivatePkcs8KeyDer::from(signing_key.serialize_der()).into(),
            )
            .map_err(error)?;
    let tls = TlsAcceptor::from(Arc::new(server));
    let secret = random().map_err(error)?;
    let invite = Invitation {
        address,
        certificate: certificate.to_vec(),
        secret,
        table_id,
        password,
    };
    let payload = serde_json::to_vec(&invite).map_err(error)?;
    let invitation = format!("{PREFIX}{}", URL_SAFE_NO_PAD.encode(&payload));
    let lan_code = udp
        .as_ref()
        .filter(|_| payload.len() < 1900)
        .map(|_| invite.lan_code());
    let discovery = udp
        .zip(lan_code.as_ref())
        .map(|(socket, code)| (socket, discovery::Responder::xmage(code, payload)));
    let lan_code = lan_code.map(|code| format!("{}-{}-{}", &code[..4], &code[4..8], &code[8..]));
    let key = Arc::new(hmac::Key::new(hmac::HMAC_SHA256, &secret));
    let token: Arc<str> = token.into();
    let task = tokio::spawn(async move {
        let mut peers = JoinSet::new();
        let mut tick = tokio::time::interval(Duration::from_millis(100));
        let expires = Instant::now() + CODE_LIFETIME;
        let mut discovery = discovery;
        let mut probe_limits = discovery::ProbeLimits::new(Instant::now());
        loop {
            tokio::select! {
                _ = peers.join_next(), if !peers.is_empty() => {}
                _ = tick.tick(), if discovery.is_some() => {
                    if Instant::now() >= expires {
                        discovery = None;
                    } else if let Some((socket, responder)) = discovery.as_ref() {
                        discovery::answer_xmage_udp(socket, responder, &mut probe_limits);
                    }
                }
                incoming = socket.accept() => {
                    let Ok((stream, _)) = incoming else { break };
                    if peers.len() < CONNECTION_LIMIT && stream.set_nodelay(true).is_ok() {
                        let (tls, key, token) = (tls.clone(), key.clone(), token.clone());
                        peers.spawn(async move { let _ = serve(stream, tls, key, token, proxy_port).await; });
                    }
                }
            }
        }
    });
    Ok((
        Bridge(task),
        Hosted {
            invitation,
            lan_code,
        },
    ))
}

fn decode(code: &str) -> Result<Invitation> {
    let encoded = code
        .trim()
        .strip_prefix(PREFIX)
        .filter(|value| value.len() <= 8192)
        .ok_or("Invito XMage non valido.")?;
    let bytes = URL_SAFE_NO_PAD
        .decode(encoded)
        .map_err(|_| "Invito XMage non valido.")?;
    decode_payload(&bytes)
}

fn decode_payload(bytes: &[u8]) -> Result<Invitation> {
    let invite: Invitation =
        serde_json::from_slice(bytes).map_err(|_| "Invito XMage non valido.")?;
    if !permitted(*invite.address.ip()) || invite.address.port() != PORT {
        return Err("L’invito deve usare un indirizzo privato LAN/VPN.".into());
    }
    Ok(invite)
}

fn connector(invite: &Invitation) -> Result<TlsConnector> {
    let mut roots = RootCertStore::empty();
    roots
        .add(CertificateDer::from(invite.certificate.clone()))
        .map_err(|_| "Certificato dell’invito non valido.")?;
    let config =
        ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_protocol_versions(&[&rustls::version::TLS13])
            .map_err(error)?
            .with_root_certificates(roots)
            .with_no_client_auth();
    Ok(TlsConnector::from(Arc::new(config)))
}

async fn connect(
    address: SocketAddrV4,
    connector: &TlsConnector,
    key: &hmac::Key,
    mode: u8,
) -> io::Result<tokio_rustls::client::TlsStream<TcpStream>> {
    timeout(TIMEOUT, async {
        let tcp = TcpStream::connect(address).await?;
        tcp.set_nodelay(true)?;
        authenticate(tcp, connector, key, mode).await
    })
    .await?
}

async fn authenticate<S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin>(
    stream: S,
    connector: &TlsConnector,
    key: &hmac::Key,
    mode: u8,
) -> io::Result<tokio_rustls::client::TlsStream<S>> {
    let mut tls = connector
        .connect(ServerName::try_from(NAME).expect("static DNS name"), stream)
        .await?;
    let mut challenge = [0; 32];
    tls.read_exact(&mut challenge).await?;
    tls.write_all(&proof(key, mode, &challenge)).await?;
    tls.flush().await?;
    if tls.read_u8().await? != ACCEPTED {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Invalid invitation",
        ));
    }
    Ok(tls)
}

pub(super) async fn join(code: &str, proxy_port: u16) -> Result<(Bridge, Guest)> {
    let code = code.trim();
    let invite = if let Some(code) = normalize_lan_code(code) {
        let lookup = code.clone();
        let payload =
            tokio::task::spawn_blocking(move || discovery::resolve_xmage(&lookup, DISCOVERY_PORT))
                .await
                .map_err(error)??;
        let invite = decode_payload(&payload)?;
        if invite.lan_code() != code {
            return Err("L’invito trovato non corrisponde al codice della stanza.".into());
        }
        invite
    } else {
        decode(code)?
    };
    join_invite(invite, proxy_port).await
}

async fn join_invite(invite: Invitation, proxy_port: u16) -> Result<(Bridge, Guest)> {
    let tls = connector(&invite)?;
    let key = Arc::new(hmac::Key::new(hmac::HMAC_SHA256, &invite.secret));
    let mut probe = connect(invite.address, &tls, &key, PROBE)
        .await
        .map_err(|_| {
            "Host irraggiungibile o invito scaduto. Controlla LAN/VPN e porta TCP 47643."
        })?;
    let mut credential = [0; 64];
    timeout(TIMEOUT, probe.read_exact(&mut credential))
        .await
        .map_err(error)?
        .map_err(error)?;
    if !credential.iter().all(u8::is_ascii_hexdigit) {
        return Err("Credenziale XMage non valida.".into());
    }
    let token = String::from_utf8(credential.to_vec()).map_err(error)?;
    let socket = listener(SocketAddrV4::new(Ipv4Addr::LOCALHOST, proxy_port))?;
    let task = tokio::spawn(async move {
        let mut peers = JoinSet::new();
        loop {
            tokio::select! {
                _ = peers.join_next(), if !peers.is_empty() => {}
                incoming = socket.accept() => {
                    let Ok((mut local, _)) = incoming else { break };
                    if peers.len() < CONNECTION_LIMIT && local.set_nodelay(true).is_ok() {
                        let (tls, key, address) = (tls.clone(), key.clone(), invite.address);
                        peers.spawn(async move {
                            if let Ok(mut remote) = connect(address, &tls, &key, FORWARD).await {
                                let _ = copy_bidirectional(&mut local, &mut remote).await;
                            }
                        });
                    }
                }
            }
        }
    });
    let guest = Guest {
        token,
        table_id: invite.table_id,
        password: invite.password,
        socket_port: proxy_port,
    };
    Ok((Bridge(task), guest))
}

#[cfg(test)]
#[path = "xmage_bridge_tests.rs"]
mod tests;
