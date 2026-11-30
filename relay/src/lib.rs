use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tokio_tungstenite::{
    tungstenite::{protocol::WebSocketConfig, Message},
    WebSocketStream,
};

pub const HELLO_TIMEOUT: Duration = Duration::from_secs(10);
const HEARTBEAT: Duration = Duration::from_secs(15);
const IDLE: Duration = Duration::from_secs(50);
pub const CHUNK: usize = 32 * 1024;
pub const WINDOW: usize = CHUNK * 4;
pub type ClientSocket = WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

#[derive(Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum Signal {
    Host { invitation: String, seats: u8, #[serde(default, skip_serializing_if = "Option::is_none")] code: Option<String> },
    HostShort { invitation: String, seats: u8, code: String, invite_key: String },
    Hosted { code: String },
    HostedShort { code: String },
    Resolve { code: String },
    ResolveShort { code: String },
    Resolved { invitation: String, resume: String },
    ResolvedShort { invitation: String, resume: String, invite_key: String, room: String },
    Resume { resume: String },
    Ticket { ticket: String },
    Guest { ticket: String },
    Incoming { pipe: String },
    Attach { pipe: String },
    Paired,
    PairedFlow,
    Ack { bytes: usize },
    Error { message: String },
}

pub fn config() -> WebSocketConfig {
    WebSocketConfig::default()
        .max_message_size(Some(CHUNK))
        .max_frame_size(Some(CHUNK))
        .max_write_buffer_size(CHUNK * 4)
        .write_buffer_size(0)
}

pub async fn send<S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin>(
    socket: &mut WebSocketStream<S>,
    signal: Signal,
) -> Result<(), String> {
    socket
        .send(Message::Text(
            serde_json::to_string(&signal)
                .map_err(|e| e.to_string())?
                .into(),
        ))
        .await
        .map_err(|_| "Relay connection closed".into())
}

pub async fn read<S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin>(
    socket: &mut WebSocketStream<S>,
) -> Result<Signal, String> {
    let mut tick = tokio::time::interval_at(tokio::time::Instant::now() + HEARTBEAT, HEARTBEAT);
    let mut idle = tokio::time::Instant::now() + IDLE;
    loop {
        tokio::select! {
            _ = tick.tick() => socket.send(Message::Ping(Default::default())).await.map_err(|_| "Relay heartbeat failed")?,
            _ = tokio::time::sleep_until(idle) => return Err("Relay timed out".into()),
            message = socket.next() => match message {
                Some(Ok(Message::Text(text))) if text.len() <= 8192 => {
                    let signal = serde_json::from_str(&text).map_err(|_| "Invalid relay message")?;
                    return match signal { Signal::Error { message } => Err(message), _ => Ok(signal) };
                }
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {
                    idle = tokio::time::Instant::now() + IDLE;
                    socket.flush().await.map_err(|_| "Relay heartbeat failed")?;
                }
                _ => return Err("Relay connection closed".into()),
            }
        }
    }
}

pub async fn tunnel<S, T>(mut socket: WebSocketStream<S>, mut stream: T, flow: bool)
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
    T: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
{
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut buffer = vec![0; CHUNK];
    let mut in_flight = 0;
    let mut tick = tokio::time::interval_at(tokio::time::Instant::now() + HEARTBEAT, HEARTBEAT);
    let mut idle = tokio::time::Instant::now() + IDLE;
    loop {
        let result = tokio::select! {
            count = stream.read(&mut buffer), if !flow || in_flight <= WINDOW - CHUNK => match count {
                Ok(count) if count > 0 => {
                    if flow { in_flight += count; }
                    tokio::time::timeout(HELLO_TIMEOUT, socket.send(Message::Binary(buffer[..count].to_vec().into()))).await.is_ok_and(|r| r.is_ok())
                },
                _ => false,
            },
            message = socket.next() => {
                idle = tokio::time::Instant::now() + IDLE;
                match message {
                    Some(Ok(Message::Binary(bytes))) if !bytes.is_empty() => tokio::time::timeout(HELLO_TIMEOUT, async {
                        stream.write_all(&bytes).await.map_err(|_| "Local stream closed")?;
                        if flow { send(&mut socket, Signal::Ack { bytes: bytes.len() }).await?; }
                        Ok::<_, String>(())
                    }).await.is_ok_and(|r| r.is_ok()),
                    Some(Ok(Message::Text(text))) if flow && text.len() <= 128 => match serde_json::from_str(&text) {
                        Ok(Signal::Ack { bytes }) if bytes > 0 && bytes <= in_flight => { in_flight -= bytes; true },
                        _ => false,
                    },
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => tokio::time::timeout(HELLO_TIMEOUT, socket.flush()).await.is_ok_and(|r| r.is_ok()),
                    _ => false,
                }
            },
            _ = tick.tick() => tokio::time::timeout(HELLO_TIMEOUT, socket.send(Message::Ping(Default::default()))).await.is_ok_and(|r| r.is_ok()),
            _ = tokio::time::sleep_until(idle) => false,
        };
        if !result {
            break;
        }
    }
}

pub async fn dial(endpoint: &str) -> Result<ClientSocket, String> {
    dial_room(endpoint, None).await
}

pub async fn dial_room(endpoint: &str, room: Option<&str>) -> Result<ClientSocket, String> {
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;
    use tokio_tungstenite::tungstenite::http::Uri;
    let uri: Uri = endpoint.parse().map_err(|_| "Invalid relay endpoint")?;
    let loopback = matches!(uri.host(), Some("127.0.0.1" | "localhost" | "[::1]"));
    if !(uri.scheme_str() == Some("wss") || (loopback && uri.scheme_str() == Some("ws")))
        || uri
            .authority()
            .is_none_or(|authority| authority.as_str().contains('@'))
        || uri.path() != "/v1/duels"
        || uri.query().is_some()
    {
        return Err("Use a WSS endpoint ending in /v1/duels".into());
    }
    let mut request = endpoint.into_client_request().map_err(|_| "Invalid relay endpoint")?;
    if let Some(room) = room {
        let header = room.parse().map_err(|_| "Invalid room identifier")?;
        request.headers_mut().insert("x-manateca-room", header);
    }
    tokio::time::timeout(
        HELLO_TIMEOUT,
        tokio_tungstenite::connect_async_with_config(request, Some(config()), true),
    )
    .await
    .map_err(|_| "Relay connection timed out")?
    .map(|(socket, _)| socket)
    .map_err(|error| match error {
        tokio_tungstenite::tungstenite::Error::Http(response) if response.status().as_u16() == 429 =>
            "Troppi tentativi. Riprova tra un minuto.".into(),
        tokio_tungstenite::tungstenite::Error::Http(response) if response.status().as_u16() == 404 =>
            "Codice stanza errato o scaduto.".into(),
        tokio_tungstenite::tungstenite::Error::Http(response) if response.status().is_server_error() =>
            "Relay temporarily unavailable".into(),
        _ => "Relay connection or TLS verification failed".into(),
    })
}
