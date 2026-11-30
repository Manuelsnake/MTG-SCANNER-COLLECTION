use std::{
    collections::BTreeSet,
    io::{self, Read, Write},
    net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpStream, UdpSocket},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

use ring::{
    aead, hmac,
    rand::{SecureRandom, SystemRandom},
};
use sha2::{Digest, Sha256};

use super::{
    game::{Id, Result},
    network::Invite,
};

pub const PORT: u16 = 47642;
pub const GAME_PORT: u16 = 47641;
pub const MAX_ROUTES: usize = 6;
const ROUTE_TIMEOUT: Duration = Duration::from_millis(1700);
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LENGTH: usize = 10;
const QUERY: &[u8; 4] = b"MDQ2";
const REPLY: &[u8; 4] = b"MDR2";
const REQUEST_LEN: usize = 4 + 16 + 32;
const NONCE_END: usize = 4 + 12;

pub fn room_code(certificate: &[u8], room: Id) -> String {
    let mut hash = Sha256::new();
    hash.update(b"ManaTeca Duelli room code v2");
    hash.update(room.as_bytes());
    hash.update(certificate);
    let hash = hash.finalize();
    let bits = u64::from_be_bytes(hash[..8].try_into().unwrap());
    (0..CODE_LENGTH)
        .map(|i| char::from(ALPHABET[((bits >> (59 - i * 5)) & 31) as usize]))
        .collect()
}

pub fn normalize_code(input: &str) -> Result<String> {
    let code = input.trim().to_ascii_uppercase();
    if code.len() == CODE_LENGTH && code.bytes().all(|byte| ALPHABET.contains(&byte)) {
        Ok(code)
    } else {
        Err("Inserisci il codice Duelli di 10 caratteri.".into())
    }
}

struct Keys {
    proof: hmac::Key,
    reply: aead::LessSafeKey,
}

impl Keys {
    fn new(code: &str) -> Self {
        let derive = |purpose: &[u8]| {
            let mut hash = Sha256::new();
            hash.update(b"ManaTeca Duelli LAN v2");
            hash.update(purpose);
            hash.update(code);
            hash.finalize()
        };
        Self {
            proof: hmac::Key::new(hmac::HMAC_SHA256, &derive(b"query")),
            reply: aead::LessSafeKey::new(
                aead::UnboundKey::new(&aead::AES_256_GCM, &derive(b"reply")).unwrap(),
            ),
        }
    }

    fn request(&self, challenge: [u8; 16]) -> [u8; REQUEST_LEN] {
        let mut request = [0; REQUEST_LEN];
        request[..4].copy_from_slice(QUERY);
        request[4..20].copy_from_slice(&challenge);
        let tag = hmac::sign(&self.proof, &request[..20]);
        request[20..].copy_from_slice(tag.as_ref());
        request
    }

    fn verify(&self, request: &[u8]) -> bool {
        request.len() == REQUEST_LEN
            && request.starts_with(QUERY)
            && hmac::verify(&self.proof, &request[..20], &request[20..]).is_ok()
    }
}

pub struct Responder {
    keys: Keys,
    payload: Vec<u8>,
}

impl Responder {
    pub fn new(invite: &Invite) -> Self {
        let mut payload = Vec::with_capacity(18 + invite.certificate.len());
        payload.extend_from_slice(&invite.address.port().to_be_bytes());
        payload.extend_from_slice(invite.room.as_bytes());
        payload.extend_from_slice(&invite.certificate);
        Self::with_payload(&room_code(&invite.certificate, invite.room), payload)
    }

    #[cfg(windows)]
    pub(super) fn xmage(code: &str, payload: Vec<u8>) -> Self {
        Self::with_payload(code, payload)
    }

    fn with_payload(code: &str, payload: Vec<u8>) -> Self {
        Self {
            keys: Keys::new(code),
            payload,
        }
    }

    fn reply(&self, request: &[u8]) -> Option<Vec<u8>> {
        if !self.keys.verify(request) {
            return None;
        }
        let mut nonce = [0; 12];
        SystemRandom::new().fill(&mut nonce).ok()?;
        let mut data = self.payload.clone();
        self.keys
            .reply
            .seal_in_place_append_tag(
                aead::Nonce::assume_unique_for_key(nonce),
                aead::Aad::from(request),
                &mut data,
            )
            .ok()?;
        Some([REPLY.as_slice(), &nonce, &data].concat())
    }

    pub fn answer_tcp(&self, stream: &mut TcpStream) -> io::Result<()> {
        let mut request = [0; REQUEST_LEN];
        stream.read_exact(&mut request)?;
        let reply = self
            .reply(&request)
            .ok_or(io::ErrorKind::PermissionDenied)?;
        stream.write_all(&(reply.len() as u16).to_be_bytes())?;
        stream.write_all(&reply)
    }
}

pub fn bind_udp(port: u16) -> io::Result<UdpSocket> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, port))?;
    socket.set_nonblocking(true)?;
    Ok(socket)
}

pub fn answer_udp(socket: &UdpSocket, responder: &Responder) {
    answer_udp_filtered(socket, responder, |_| true);
}

#[cfg(windows)]
pub(super) struct ProbeLimits {
    window_end: Instant,
    peers: std::collections::HashMap<std::net::IpAddr, u8>,
}

#[cfg(windows)]
impl ProbeLimits {
    pub(super) fn new(now: Instant) -> Self {
        Self {
            window_end: now + Duration::from_secs(10),
            peers: Default::default(),
        }
    }

    pub(super) fn allow(&mut self, ip: std::net::IpAddr, now: Instant) -> bool {
        if now >= self.window_end {
            *self = Self::new(now);
        }
        if self.peers.len() >= 128 && !self.peers.contains_key(&ip) {
            return false;
        }
        let attempts = self.peers.entry(ip).or_default();
        if *attempts >= 24 {
            return false;
        }
        *attempts += 1;
        true
    }
}

#[cfg(windows)]
pub(super) fn answer_xmage_udp(
    socket: &UdpSocket,
    responder: &Responder,
    limits: &mut ProbeLimits,
) {
    let now = Instant::now();
    answer_udp_filtered(socket, responder, |sender| {
        matches!(sender, SocketAddr::V4(address) if lan_ip(*address.ip()))
            && limits.allow(sender.ip(), now)
    });
}

fn answer_udp_filtered(
    socket: &UdpSocket,
    responder: &Responder,
    mut allow: impl FnMut(SocketAddr) -> bool,
) {
    let mut request = [0; REQUEST_LEN + 1];
    for _ in 0..8 {
        let Ok((length, sender)) = socket.recv_from(&mut request) else {
            break;
        };
        if length == REQUEST_LEN && allow(sender) {
            let Some(reply) = responder.reply(&request[..length]) else {
                continue;
            };
            let _ = socket.send_to(&reply, sender);
        }
    }
}

fn direct_probe(code: &str, address: SocketAddrV4) -> Option<Invite> {
    let keys = Keys::new(code);
    let mut challenge = [0; 16];
    SystemRandom::new().fill(&mut challenge).ok()?;
    let request = keys.request(challenge);
    let mut stream = TcpStream::connect_timeout(&address.into(), ROUTE_TIMEOUT).ok()?;
    stream.set_read_timeout(Some(ROUTE_TIMEOUT)).ok()?;
    stream.set_write_timeout(Some(ROUTE_TIMEOUT)).ok()?;
    stream.write_all(&request).ok()?;
    let mut length = [0; 2];
    stream.read_exact(&mut length).ok()?;
    let length = u16::from_be_bytes(length) as usize;
    let mut buffer = [0; 2048];
    let packet = buffer.get_mut(..length)?;
    stream.read_exact(packet).ok()?;
    let mut invite = read_reply(&keys, code, &request, packet, *address.ip())?;
    // A forwarded TCP port can differ from the host's listening port.
    invite.address = address;
    Some(invite)
}

pub fn join_route(
    code: &str,
    manual: Option<SocketAddrV4>,
    routes: Vec<SocketAddrV4>,
    udp_port: u16,
) -> Result<Invite> {
    let code = normalize_code(code)?;
    let addresses: BTreeSet<_> = manual
        .into_iter()
        .chain(routes.into_iter().take(MAX_ROUTES))
        .collect();
    let direct = !addresses.is_empty();
    let (sender, receiver) = mpsc::channel();
    let lookup_sender = sender.clone();
    let lookup_code = code.clone();
    thread::spawn(move || {
        if let Ok(invite) = resolve(&lookup_code, manual.map(|address| *address.ip()), udp_port) {
            if !direct
                || TcpStream::connect_timeout(&invite.address.into(), Duration::from_millis(500))
                    .is_ok()
            {
                let _ = lookup_sender.send(invite);
            }
        }
    });
    for address in addresses {
        let probe_code = code.clone();
        let sender = sender.clone();
        thread::spawn(move || {
            if let Some(invite) = direct_probe(&probe_code, address) {
                let _ = sender.send(invite);
            }
        });
    }
    drop(sender);
    receiver.recv_timeout(Duration::from_millis(2200)).map_err(|_| if direct {
        "Host non raggiungibile. Lascia aperta la stanza e verifica che i PC siano sulla stessa rete o VPN. Sull’host, consenti Duelli nel firewall della rete privata.".into()
    } else {
        "Stanza non trovata con il codice. Chiedi all’host di copiare il link d’invito completo, che prova anche la connessione diretta.".into()
    })
}

pub fn lan_ip(ip: Ipv4Addr) -> bool {
    let [first, second, _, _] = ip.octets();
    ip.is_private() || ip.is_link_local() || (first == 100 && (64..128).contains(&second))
}

pub fn local_routes(port: u16) -> Vec<SocketAddrV4> {
    if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|interface| match interface.addr {
            if_addrs::IfAddr::V4(address) if lan_ip(address.ip) => {
                Some(SocketAddrV4::new(address.ip, port))
            }
            _ => None,
        })
        .collect::<BTreeSet<_>>()
        .into_iter()
        .take(MAX_ROUTES)
        .collect()
}

fn addresses(port: u16, direct: Option<Ipv4Addr>) -> Vec<SocketAddrV4> {
    if let Some(ip) = direct {
        return vec![SocketAddrV4::new(ip, port)];
    }
    let mut ips = BTreeSet::from([Ipv4Addr::BROADCAST, Ipv4Addr::LOCALHOST]);
    for interface in if_addrs::get_if_addrs().unwrap_or_default() {
        if let if_addrs::IfAddr::V4(address) = interface.addr {
            if !address.ip.is_loopback() {
                if let Some(broadcast) = address.broadcast {
                    ips.insert(broadcast);
                }
            }
        }
    }
    ips.into_iter()
        .map(|ip| SocketAddrV4::new(ip, port))
        .collect()
}

pub fn resolve(code: &str, direct: Option<Ipv4Addr>, port: u16) -> Result<Invite> {
    let code = normalize_code(code)?;
    resolve_with(&code, direct, port, |keys, request, packet, ip| {
        read_reply(keys, &code, request, packet, ip)
    })
}

#[cfg(windows)]
pub(super) fn resolve_xmage(code: &str, port: u16) -> Result<Vec<u8>> {
    resolve_with(code, None, port, |keys, request, packet, ip| {
        if !lan_ip(ip) {
            return None;
        }
        decrypt_reply(keys, request, packet).map(<[u8]>::to_vec)
    })
}

fn resolve_with<T>(
    code: &str,
    direct: Option<Ipv4Addr>,
    port: u16,
    decode: impl Fn(&Keys, &[u8], &mut [u8], Ipv4Addr) -> Option<T>,
) -> Result<T> {
    let targets = addresses(port, direct);
    let keys = Keys::new(code);
    let mut challenge = [0; 16];
    SystemRandom::new()
        .fill(&mut challenge)
        .map_err(|_| "Ricerca sicura della stanza non disponibile.")?;
    let request = keys.request(challenge);
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0))
        .map_err(|_| "Impossibile aprire la ricerca sulla rete locale.")?;
    socket
        .set_broadcast(true)
        .map_err(|_| "Ricerca broadcast non disponibile.")?;
    socket
        .set_read_timeout(Some(Duration::from_millis(120)))
        .map_err(|_| "Ricerca di rete non disponibile.")?;
    let mut next_probe = Instant::now();
    let deadline = next_probe + Duration::from_millis(2000);
    let mut buffer = [0; 2048];
    while Instant::now() < deadline {
        if Instant::now() >= next_probe {
            for target in &targets {
                let _ = socket.send_to(&request, target);
            }
            next_probe = Instant::now() + Duration::from_millis(400);
        }
        let (length, peer) = match socket.recv_from(&mut buffer) {
            Ok((length, SocketAddr::V4(peer))) => (length, peer),
            Err(error)
                if !matches!(
                    error.kind(),
                    io::ErrorKind::WouldBlock
                        | io::ErrorKind::TimedOut
                        | io::ErrorKind::ConnectionReset
                ) =>
            {
                break
            }
            _ => continue,
        };
        if peer.port() != port || direct.is_some_and(|ip| ip != *peer.ip()) {
            continue;
        }
        if let Some(invite) = decode(&keys, &request, &mut buffer[..length], *peer.ip()) {
            return Ok(invite);
        }
    }
    Err(format!("Stanza non trovata. Controlla codice, rete o VPN e la porta UDP {port} sul firewall dell’host."))
}

fn read_reply(
    keys: &Keys,
    code: &str,
    request: &[u8],
    packet: &mut [u8],
    ip: Ipv4Addr,
) -> Option<Invite> {
    let payload = decrypt_reply(keys, request, packet)?;
    let port = u16::from_be_bytes(payload.get(..2)?.try_into().ok()?);
    let room = Id::from_slice(payload.get(2..18)?).ok()?;
    let certificate = payload.get(18..)?;
    if port == 0 || certificate.is_empty() || room_code(certificate, room) != code {
        return None;
    }
    Some(Invite {
        address: SocketAddrV4::new(ip, port),
        room,
        certificate: certificate.to_vec(),
    })
}

fn decrypt_reply<'a>(keys: &Keys, request: &[u8], packet: &'a mut [u8]) -> Option<&'a [u8]> {
    if !packet.starts_with(REPLY) || packet.len() <= NONCE_END {
        return None;
    }
    let nonce = aead::Nonce::try_assume_unique_for_key(&packet[4..NONCE_END]).ok()?;
    keys.reply
        .open_in_place(nonce, aead::Aad::from(request), &mut packet[NONCE_END..])
        .ok()
        .map(|payload| &*payload)
}
