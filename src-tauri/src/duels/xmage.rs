use super::xmage_bridge::{self, Bridge, Guest, Hosted};
use ring::rand::{SecureRandom, SystemRandom};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    ffi::OsString,
    fs::{self, File},
    io::{self, Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream},
    os::windows::{
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::CommandExt,
    },
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{Manager, State, WebviewWindow};
use uuid::Uuid;
use windows_sys::Win32::{
    NetworkManagement::IpHelper::{
        GetExtendedTcpTable, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER,
    },
    Networking::WinSock::AF_INET,
    System::{
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Threading::CREATE_NO_WINDOW,
    },
};

const ORIGIN: &str = "http://tauri.localhost";
const BETA_ID: &str = "com.mtgcollectionmanager.desktop.beta";
const MAIN_ID: &str = "com.mtgcollectionmanager.desktop";
const HOST: Ipv4Addr = Ipv4Addr::LOCALHOST;
const POLL: Duration = Duration::from_millis(250);
const CATALOG_LIMIT: Duration = Duration::from_secs(20 * 60);
const SERVER_CONFIG: &str = include_str!("xmage_config.xml");
const JAVA_OPENS: [&str; 5] = [
    "--add-opens=java.base/java.io=ALL-UNNAMED",
    "--add-opens=java.base/java.util=ALL-UNNAMED",
    "--add-opens=java.base/java.lang=ALL-UNNAMED",
    "--add-opens=java.base/java.lang.reflect=ALL-UNNAMED",
    "--add-opens=java.base/java.text=ALL-UNNAMED",
];

type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Copy, Serialize)]
struct Ports {
    server: u16,
    callback: u16,
    socket: u16,
    http: u16,
}

impl Ports {
    fn current() -> Self {
        let offset = if cfg!(debug_assertions)
            && std::env::var("MANATECA_ISOLATED_TEST_MODE").as_deref() == Ok("1")
        {
            std::env::var("MANATECA_XMAGE_ALT_PORTS")
                .ok()
                .and_then(|v| v.trim().parse::<u16>().ok())
                .filter(|n| (1..=9).contains(n))
                .map(|n| n * 1100)
                .unwrap_or(0)
        } else {
            0
        };
        Self {
            server: 27171 + offset,
            callback: 27172 + offset,
            socket: 28787 + offset,
            http: 28788 + offset,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Preparing,
    Extracting,
    ParallelCatalog,
    ServerCatalog,
    ProxyCatalog,
    Ready,
    Stopping,
    Stopped,
    Failed,
}

#[derive(Clone, Serialize)]
pub(crate) struct Status {
    phase: Phase,
    #[serde(skip_serializing_if = "Option::is_none")]
    token: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    ports: Ports,
}

impl Status {
    fn phase(phase: Phase) -> Self {
        Self {
            phase,
            token: None,
            error: None,
            ports: Ports::current(),
        }
    }
}

struct Session {
    id: Uuid,
    status: Status,
    guest: bool,
    bridge: Option<Bridge>,
}

#[derive(Clone, Default)]
pub(crate) struct Supervisor(Arc<Mutex<Option<Session>>>);

impl Supervisor {
    pub(crate) fn stop_all(&self) {
        if let Some(session) = self.0.lock().unwrap().as_mut() {
            request_stop(session);
        }
    }

    fn update(&self, id: Uuid, status: Status) {
        if let Some(session) = self.0.lock().unwrap().as_mut() {
            if session.id == id && session.status.phase != Phase::Stopping {
                session.status = status;
            }
        }
    }

    fn cancelled(&self, id: Uuid) -> bool {
        !self
            .0
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|session| session.id == id && session.status.phase != Phase::Stopping)
    }
}

fn request_stop(session: &mut Session) {
    session.bridge = None;
    if !matches!(session.status.phase, Phase::Stopped | Phase::Failed) {
        session.status = Status::phase(if session.guest {
            Phase::Stopped
        } else {
            Phase::Stopping
        });
    }
}

fn authorize(window: &WebviewWindow) -> Result<()> {
    let identifier = window.config().identifier.as_str();
    let isolated = cfg!(debug_assertions)
        && identifier == "com.mtgcollectionmanager.desktop.rc-test"
        && std::env::var("MANATECA_ISOLATED_TEST_MODE").as_deref() == Ok("1");
    if window.label() != "main"
        || (!matches!(identifier, MAIN_ID | BETA_ID) && !isolated)
        || window
            .url()
            .map(|url| url.origin().ascii_serialization())
            .ok()
            .as_deref()
            != Some(ORIGIN)
    {
        return Err("XMage is available from the main installed ManaTeca window.".into());
    }
    Ok(())
}

fn parse_session(value: &str) -> Result<Uuid> {
    Uuid::parse_str(value).map_err(|_| "Invalid XMage session identifier.".into())
}

#[tauri::command]
pub(crate) fn xmage_start(
    window: WebviewWindow,
    service: State<'_, Supervisor>,
    session_id: String,
    repair: Option<bool>,
) -> Result<Status> {
    authorize(&window)?;
    let id = parse_session(&session_id)?;
    let bundle = window
        .path()
        .resource_dir()
        .map_err(display)?
        .join("bin/xmage");
    let profile = profile_dir(&window)?;
    let status = Status::phase(Phase::Preparing);
    let mut slot = service.0.lock().unwrap();
    if let Some(session) = slot.as_ref() {
        if !matches!(session.status.phase, Phase::Stopped | Phase::Failed) {
            return if session.id == id {
                Ok(session.status.clone())
            } else {
                Err("XMage is already starting or playing in another session.".into())
            };
        }
    }
    *slot = Some(Session {
        id,
        status: status.clone(),
        guest: false,
        bridge: None,
    });
    let worker = service.inner().clone();
    if let Err(error) = thread::Builder::new()
        .name("manateca-xmage".into())
        .spawn(move || {
            let result = supervise(&worker, id, &bundle, &profile, repair.unwrap_or(false));
            if let Some(session) = worker
                .0
                .lock()
                .unwrap()
                .as_mut()
                .filter(|session| session.id == id)
            {
                session.bridge = None;
                session.status = if session.status.phase == Phase::Stopping {
                    Status::phase(Phase::Stopped)
                } else {
                    Status {
                        error: result.err(),
                        ..Status::phase(Phase::Failed)
                    }
                };
            }
        })
    {
        *slot = None;
        return Err(display(error));
    }
    Ok(status)
}

#[tauri::command]
pub(crate) fn xmage_status(
    window: WebviewWindow,
    service: State<'_, Supervisor>,
    session_id: String,
) -> Result<Status> {
    authorize(&window)?;
    let id = parse_session(&session_id)?;
    Ok(service
        .0
        .lock()
        .unwrap()
        .as_ref()
        .filter(|session| session.id == id)
        .map(|session| {
            let mut status = session.status.clone();
            if status.phase == Phase::Ready
                && session.bridge.as_ref().is_some_and(Bridge::is_finished)
            {
                status = Status {
                    error: Some("Collegamento della stanza interrotto.".into()),
                    ..Status::phase(Phase::Failed)
                };
            }
            status
        })
        .unwrap_or_else(|| Status::phase(Phase::Stopped)))
}

#[tauri::command]
pub(crate) fn xmage_stop(
    window: WebviewWindow,
    service: State<'_, Supervisor>,
    session_id: String,
) -> Result<()> {
    authorize(&window)?;
    let id = parse_session(&session_id)?;
    if let Some(session) = service
        .0
        .lock()
        .unwrap()
        .as_mut()
        .filter(|session| session.id == id)
    {
        request_stop(session);
    }
    Ok(())
}

#[tauri::command]
// Tauri IPC command parameters map 1:1 to frontend `invoke('xmage_host_room', ...)` keys and Tauri managed states.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn xmage_host_room(
    window: WebviewWindow,
    service: State<'_, Supervisor>,
    session_id: String,
    address: Option<Ipv4Addr>,
    vpn: bool,
    table_id: Uuid,
    password: Uuid,
    online_seats: Option<u8>,
) -> Result<Hosted> {
    authorize(&window)?;
    let id = parse_session(&session_id)?;
    if let Some(seats) = online_seats {
        if !(2..=4).contains(&seats) {
            return Err("Numero di posti Internet non valido.".into());
        }
        let endpoint = relay_endpoint(&window)?;
        let (token, proxy_port) = {
            let slot = service.0.lock().unwrap();
            let session = slot
                .as_ref()
                .filter(|s| {
                    s.id == id && !s.guest && s.status.phase == Phase::Ready && s.bridge.is_none()
                })
                .ok_or("Il servizio Duelli locale non è pronto o la stanza è già attiva.")?;
            (
                session
                    .status
                    .token
                    .clone()
                    .ok_or("Credenziale Duelli non disponibile.")?,
                session.status.ports.socket,
            )
        };
        let (bridge, hosted) =
            xmage_bridge::host_online(&endpoint, seats, table_id, password, token, proxy_port)
                .await?;
        let mut slot = service.0.lock().unwrap();
        let session = slot
            .as_mut()
            .filter(|s| s.id == id && s.status.phase == Phase::Ready && s.bridge.is_none())
            .ok_or("Apertura della stanza annullata.")?;
        session.bridge = Some(bridge);
        return Ok(hosted);
    }
    let mut slot = service.0.lock().unwrap();
    let session = slot
        .as_mut()
        .filter(|session| {
            session.id == id && !session.guest && session.status.phase == Phase::Ready
        })
        .ok_or("Il servizio XMage locale non è pronto.")?;
    if session.bridge.is_some() {
        return Err("La stanza privata è già attiva.".into());
    }
    let token = session
        .status
        .token
        .clone()
        .ok_or("Credenziale XMage non disponibile.")?;
    let address = address.or_else(|| xmage_bridge::choose_address(vpn)).ok_or(if vpn {
        "VPN privata non rilevata. Collega i due PC alla VPN oppure seleziona l’indirizzo nelle impostazioni avanzate."
    } else {
        "Nessun IPv4 privato trovato. Controlla la connessione LAN."
    })?;
    let (bridge, invitation) = xmage_bridge::host(
        address,
        table_id,
        password,
        token,
        session.status.ports.socket,
    )?;
    session.bridge = Some(bridge);
    Ok(invitation)
}

#[tauri::command]
pub(crate) async fn xmage_join_room(
    window: WebviewWindow,
    service: State<'_, Supervisor>,
    session_id: String,
    invitation: String,
) -> Result<Guest> {
    authorize(&window)?;
    let id = parse_session(&session_id)?;
    let relay = xmage_bridge::is_online(&invitation)
        .then(|| relay_endpoint(&window))
        .transpose()?;
    {
        let mut slot = service.0.lock().unwrap();
        if slot
            .as_ref()
            .is_some_and(|session| !matches!(session.status.phase, Phase::Stopped | Phase::Failed))
        {
            return Err("Chiudi prima la sessione XMage attuale.".into());
        }
        *slot = Some(Session {
            id,
            status: Status::phase(Phase::Preparing),
            guest: true,
            bridge: None,
        });
    }
    let port = Ports::current().socket;
    let joined = match relay {
        Some(endpoint) => xmage_bridge::join_online(&endpoint, &invitation, port).await,
        None => xmage_bridge::join(&invitation, port).await,
    };
    let mut slot = service.0.lock().unwrap();
    let session = slot
        .as_mut()
        .filter(|session| session.id == id && session.status.phase == Phase::Preparing)
        .ok_or("Collegamento annullato.")?;
    match joined {
        Ok((bridge, guest)) => {
            session.bridge = Some(bridge);
            session.status = Status::phase(Phase::Ready);
            Ok(guest)
        }
        Err(error) => {
            session.status = Status::phase(Phase::Failed);
            Err(error)
        }
    }
}

const PUBLIC_RELAY: &str = "wss://manateca-duels.manateca.workers.dev/v1/duels";

fn relay_endpoint(window: &WebviewWindow) -> Result<String> {
    #[cfg(debug_assertions)]
    if std::env::var("MANATECA_ISOLATED_TEST_MODE").as_deref() == Ok("1") {
        if let Ok(endpoint) = std::env::var("MANATECA_TEST_RELAY_URL") {
            return Ok(endpoint);
        }
    }
    let configured = window
        .path()
        .resource_dir()
        .ok()
        .and_then(|dir| fs::read_to_string(dir.join("bin/xmage/relay-endpoint.txt")).ok());
    Ok(configured
        .as_deref()
        .map(str::trim)
        .filter(|url| url.starts_with("wss://"))
        .or(option_env!("MANATECA_RELAY_URL").filter(|url| url.starts_with("wss://")))
        .unwrap_or(PUBLIC_RELAY)
        .to_owned())
}

#[tauri::command]
pub(crate) fn xmage_relay_available(window: WebviewWindow) -> Result<bool> {
    authorize(&window)?;
    Ok(relay_endpoint(&window).is_ok())
}

fn profile_dir(window: &WebviewWindow) -> Result<PathBuf> {
    #[cfg(debug_assertions)]
    if std::env::var("MANATECA_ISOLATED_TEST_MODE").as_deref() == Ok("1") {
        let test = std::env::var_os("MANATECA_TEST_DATABASE_PATH")
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
            .ok_or("An explicit test profile is required.")?;
        return test
            .parent()
            .map(|parent| parent.join("xmage-test"))
            .ok_or_else(|| "Invalid test profile path.".into());
    }
    Ok(window
        .path()
        .app_local_data_dir()
        .map_err(display)?
        .join("xmage"))
}

fn display(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn supervise(
    service: &Supervisor,
    id: Uuid,
    bundle: &Path,
    profile: &Path,
    repair: bool,
) -> Result<()> {
    let Ports {
        server: server_port,
        callback,
        socket,
        http,
    } = Ports::current();
    let check = || {
        if service.cancelled(id) {
            Err("XMage stopped.".into())
        } else {
            Ok(())
        }
    };
    let runtime_started = Instant::now();
    let engine = install_runtime(service, id, bundle, profile, repair, &check)?;
    let runtime_elapsed = runtime_started.elapsed();
    check()?;
    let mut runtime = Runtime::new().map_err(display)?;

    for port in [server_port, callback, socket, http] {
        TcpListener::bind((HOST, port))
            .map_err(|_| format!("Local XMage port {port} is in use."))?;
    }
    let java = engine.join("jre/bin/java.exe");
    let server = engine.join("server");
    let proxy = engine.join("proxy");
    let config = SERVER_CONFIG
        .replace("port=\"27171\"", &format!("port=\"{server_port}\""))
        .replace(
            "secondaryBindPort=\"27172\"",
            &format!("secondaryBindPort=\"{callback}\""),
        );
    fs::write(server.join("config/config.xml"), config).map_err(display)?;
    let home = profile.join("java-home");
    let temp = profile.join("java-work");
    fs::create_dir_all(&home)
        .and_then(|_| fs::create_dir_all(&temp))
        .map_err(display)?;
    let classpath = std::env::join_paths(
        [
            "classes/Mage",
            "classes/Mage.Common",
            "classes/Mage.Sets",
            "classes/Mage.Server",
            "classes/Mage.Player.AI",
            "lib/*",
        ]
        .map(|part| server.join(part)),
    )
    .map_err(display)?;
    let mut server_cmd = java_command(&java, &home, &temp);
    server_cmd
        .current_dir(&server)
        .arg("-Dxmage.testMode=false")
        .arg("-cp")
        .arg(classpath)
        .arg("mage.server.Main");
    service.update(id, Status::phase(Phase::ParallelCatalog));
    let catalogs_started = Instant::now();
    let server_process = runtime
        .spawn(server_cmd, &profile.join("server.log"), false)
        .map_err(|error| format!("Impossibile avviare Java per XMage Server: {error}"))?;
    let server_pid = runtime.children[server_process].id();

    let mut secret = [0u8; 32];
    SystemRandom::new()
        .fill(&mut secret)
        .map_err(|_| "Cannot generate an XMage credential.")?;
    let token = secret
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let mut proxy_cmd = java_command(&java, &home, &temp);
    proxy_cmd
        .current_dir(&proxy)
        .arg("-cp")
        .arg(proxy.join("mage-proxy.jar"))
        .args([
            "org.mage.proxy.Main",
            "--bind",
            "127.0.0.1",
            "--host",
            "127.0.0.1",
            "--port",
            &server_port.to_string(),
            "--wsPort",
            &socket.to_string(),
            "--httpPort",
            &http.to_string(),
            "--webDir",
        ])
        .arg(proxy.join("web"))
        .args([
            "--allowedOrigins",
            ORIGIN,
            "--restoreIds",
            "none",
            "--sim",
            "off",
        ]);
    let proxy_process = runtime
        .spawn(proxy_cmd, &profile.join("proxy.log"), true)
        .map_err(|error| format!("Impossibile avviare Java per Mage.Proxy: {error}"))?;
    let proxy_pid = runtime.children[proxy_process].id();
    let mut stdin = runtime.children[proxy_process]
        .stdin
        .take()
        .ok_or("XMage credential pipe unavailable.")?;
    writeln!(stdin, "{token}").map_err(display)?;
    drop(stdin);
    let (mut server_ready, mut proxy_catalog_ready) = (None, None);
    wait_ready(
        "XMage and Mage.Proxy catalogs",
        &check,
        &mut runtime,
        || {
            if server_ready.is_none() && owned_ports(server_pid, &[server_port, callback])? {
                server_ready = Some(catalogs_started.elapsed());
                if proxy_catalog_ready.is_none() {
                    service.update(id, Status::phase(Phase::ProxyCatalog));
                }
            }
            if proxy_catalog_ready.is_none()
                && owned_ports(proxy_pid, &[socket, http])?
                && proxy_ready(http)?
            {
                proxy_catalog_ready = Some(catalogs_started.elapsed());
                if server_ready.is_none() {
                    service.update(id, Status::phase(Phase::ServerCatalog));
                }
            }
            Ok(server_ready.is_some() && proxy_catalog_ready.is_some())
        },
    )?;
    if !owned_ports(server_pid, &[server_port, callback])? {
        return Err("The managed XMage server stopped before the proxy became ready.".into());
    }
    let _ = fs::write(profile.join("startup.log"), format!("Runtime verification/extraction: {} ms\nXMage JVM and catalog: {} ms\nMage.Proxy JVM and catalog: {} ms\n",
        runtime_elapsed.as_millis(), server_ready.unwrap_or_default().as_millis(), proxy_catalog_ready.unwrap_or_default().as_millis()));
    service.update(
        id,
        Status {
            token: Some(token),
            ..Status::phase(Phase::Ready)
        },
    );
    loop {
        check()?;
        runtime.ensure_alive()?;
        thread::sleep(POLL);
    }
}

fn java_command(java: &Path, home: &Path, temp: &Path) -> Command {
    let mut command = Command::new(java);
    for variable in [
        "JAVA_TOOL_OPTIONS",
        "JDK_JAVA_OPTIONS",
        "_JAVA_OPTIONS",
        "CLASSPATH",
    ] {
        command.env_remove(variable);
    }
    command.args([
        "-Dfile.encoding=UTF-8",
        "-Dh2.bindAddress=127.0.0.1",
        "-Djava.rmi.server.hostname=127.0.0.1",
        "-Djava.net.preferIPv4Stack=true",
        "-Xms128m",
        "-Xmx1024m",
    ]);
    for (key, path) in [("-Duser.home=", home), ("-Djava.io.tmpdir=", temp)] {
        let mut property = OsString::from(key);
        property.push(path);
        command.arg(property);
    }
    command.args(JAVA_OPENS);
    command
}

fn wait_ready(
    label: &str,
    check: &impl Fn() -> Result<()>,
    runtime: &mut Runtime,
    mut ready: impl FnMut() -> Result<bool>,
) -> Result<()> {
    let start = Instant::now();
    loop {
        check()?;
        runtime.ensure_alive()?;
        if ready()? {
            return Ok(());
        }
        if start.elapsed() >= CATALOG_LIMIT {
            return Err(format!(
                "{label} did not become ready in 20 minutes. See the local XMage logs."
            ));
        }
        thread::sleep(POLL);
    }
}

fn install_runtime(
    service: &Supervisor,
    id: Uuid,
    bundle: &Path,
    profile: &Path,
    repair: bool,
    check: &impl Fn() -> Result<()>,
) -> Result<PathBuf> {
    let archive = bundle.join("runtime-v071.tar.gz");
    let expected = fs::read_to_string(bundle.join("runtime-v071.sha256"))
        .map_err(|_| "The XMage payload is missing. Use the ManaTeca XMage beta installer.")?;
    let digest = expected.trim();
    if digest.len() != 64 || !digest.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Invalid bundled XMage checksum.".into());
    }
    let engine = profile.join(format!("v071-{}", &digest[..16]));
    if runtime_complete(&engine) && !repair {
        return Ok(engine);
    }
    fs::create_dir_all(profile).map_err(display)?;
    service.update(id, Status::phase(Phase::Extracting));
    let mut file = File::open(&archive).map_err(|error| {
        format!("Pacchetto locale Duelli non leggibile. Reinstalla ManaTeca. {error}")
    })?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0; 128 * 1024];
    loop {
        check()?;
        let count = file.read(&mut buffer).map_err(display)?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }
    if !format!("{:x}", hasher.finalize()).eq_ignore_ascii_case(digest) {
        return Err("Verifica del pacchetto Duelli fallita. Reinstalla ManaTeca con un installer verificato.".into());
    }
    use std::io::{Seek, SeekFrom};
    file.seek(SeekFrom::Start(0)).map_err(display)?;
    let stage = profile.join(format!("extract-{id}"));
    fs::create_dir(&stage).map_err(display)?;
    let result = (|| {
        extract_runtime(file, &stage, check)?;
        if !runtime_complete(&stage) {
            return Err("Il pacchetto Duelli verificato è incompleto. Reinstalla ManaTeca.".into());
        }
        check()?;
        let previous = profile.join(format!("runtime-precedente-{id}"));
        let replaced = engine.exists();
        if replaced {
            fs::rename(&engine, &previous).map_err(display)?;
        }
        if let Err(error) = fs::rename(&stage, &engine) {
            if replaced {
                fs::rename(&previous, &engine).map_err(display)?;
            }
            return Err(display(error));
        }
        Ok(engine)
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&stage);
    }
    result
}

fn runtime_complete(root: &Path) -> bool {
    [
        "jre/bin/java.exe",
        "jre/bin/server/jvm.dll",
        "jre/lib/modules",
        "server/version.json",
        "server/config/config.xml",
        "server/plugins/mage-game-commanderfreeforall-1.4.63.jar",
        "proxy/mage-proxy.jar",
    ]
    .iter()
    .all(|item| {
        root.join(item)
            .metadata()
            .is_ok_and(|info| info.is_file() && info.len() > 0)
    })
}

fn extract_runtime(file: File, stage: &Path, check: &impl Fn() -> Result<()>) -> Result<()> {
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(io::BufReader::new(file)));
    let start = Instant::now();
    for entry in archive.entries().map_err(display)? {
        check()?;
        if start.elapsed() >= CATALOG_LIMIT {
            return Err("Tempo massimo di estrazione del runtime Duelli superato.".into());
        }
        let mut entry = entry.map_err(display)?;
        let kind = entry.header().entry_type();
        if !(kind.is_file() || kind.is_dir()) || !entry.unpack_in(stage).map_err(display)? {
            return Err("Il pacchetto Duelli contiene una voce non valida.".into());
        }
    }
    Ok(())
}

fn owned_ports(pid: u32, ports: &[u16]) -> Result<bool> {
    let mut size = 0u32;
    unsafe {
        GetExtendedTcpTable(
            std::ptr::null_mut(),
            &mut size,
            0,
            AF_INET as u32,
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        );
    }
    loop {
        let mut buffer = vec![0u32; (size as usize).div_ceil(4).max(1)];
        let result = unsafe {
            GetExtendedTcpTable(
                buffer.as_mut_ptr().cast(),
                &mut size,
                0,
                AF_INET as u32,
                TCP_TABLE_OWNER_PID_LISTENER,
                0,
            )
        };
        if result == 122 {
            continue;
        } // ERROR_INSUFFICIENT_BUFFER, table changed.
        if result != 0 {
            return Err(display(io::Error::from_raw_os_error(result as i32)));
        }
        let count = buffer[0] as usize;
        if count > (buffer.len() * 4 - 4) / size_of::<MIB_TCPROW_OWNER_PID>() {
            return Err("Invalid Windows TCP ownership table.".into());
        }
        let rows = unsafe {
            std::slice::from_raw_parts(buffer.as_ptr().add(1).cast::<MIB_TCPROW_OWNER_PID>(), count)
        };
        let mut all_owned = true;
        for port in ports {
            let mut found = false;
            for row in rows
                .iter()
                .filter(|row| u16::from_be(row.dwLocalPort as u16) == *port)
            {
                if row.dwOwningPid != pid || row.dwLocalAddr != u32::from_ne_bytes(HOST.octets()) {
                    return Err(format!(
                        "Local XMage port {port} is not owned by the expected loopback process."
                    ));
                }
                found = true;
            }
            all_owned &= found;
        }
        return Ok(all_owned);
    }
}

fn proxy_ready(port: u16) -> Result<bool> {
    fn response(port: u16) -> io::Result<(bool, bool)> {
        let limit = Duration::from_millis(750);
        let mut stream = TcpStream::connect_timeout(&SocketAddr::from((HOST, port)), limit)?;
        stream.set_read_timeout(Some(limit))?;
        stream.set_write_timeout(Some(limit))?;
        write!(
            stream,
            "GET /ready HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
        )?;
        let mut data = String::new();
        stream.take(8192).read_to_string(&mut data)?;
        Ok(catalog_health(&data))
    }
    match response(port) {
        Ok((_, true)) => Err("Il proxy ha segnalato un errore nella preparazione del catalogo. Apri Impostazioni → Diagnostica Duelli e riprova.".into()),
        Ok((ready, false)) => Ok(ready),
        Err(_) => Ok(false),
    }
}

fn catalog_health(data: &str) -> (bool, bool) {
    let Some((head, body)) = data.split_once("\r\n\r\n") else {
        return (false, false);
    };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(body) else {
        return (false, false);
    };
    let success = head.starts_with("HTTP/1.1 200 ") || head.starts_with("HTTP/1.0 200 ");
    (
        success && json["ready"].as_bool() == Some(true),
        json["cardDb"].as_str() == Some("FAILED"),
    )
}

#[cfg(test)]
#[test]
fn catalog_report_distinguishes_pending_failure_and_ready() {
    let health =
        |status: &str, body: &str| catalog_health(&format!("HTTP/1.1 {status}\r\n\r\n{body}"));
    assert_eq!(
        health(
            "503 Service Unavailable",
            r#"{"ready":false,"cardDb":"BUILDING"}"#
        ),
        (false, false)
    );
    assert_eq!(
        health(
            "503 Service Unavailable",
            r#"{"ready":false,"cardDb":"FAILED"}"#
        ),
        (false, true)
    );
    assert_eq!(
        health("200 OK", r#"{"ready":true,"cardDb":"READY"}"#),
        (true, false)
    );
    assert_eq!(health("200 OK", "invalid"), (false, false));
}

struct Runtime {
    job: Option<OwnedHandle>,
    children: Vec<Child>,
}

impl Runtime {
    fn new() -> io::Result<Self> {
        let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        let job = unsafe { OwnedHandle::from_raw_handle(handle) };
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok = unsafe {
            SetInformationJobObject(
                job.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(Self {
            job: Some(job),
            children: Vec::new(),
        })
    }

    fn spawn(&mut self, mut command: Command, log: &Path, with_stdin: bool) -> io::Result<usize> {
        let output = File::create(log)?;
        let mut child = command
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(if with_stdin {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(output.try_clone()?)
            .stderr(output)
            .spawn()?;
        let ok = unsafe {
            AssignProcessToJobObject(
                self.job.as_ref().unwrap().as_raw_handle(),
                child.as_raw_handle(),
            )
        };
        if ok == 0 {
            let error = io::Error::last_os_error();
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
        let index = self.children.len();
        self.children.push(child);
        Ok(index)
    }

    fn ensure_alive(&mut self) -> Result<()> {
        for child in &mut self.children {
            if let Some(status) = child.try_wait().map_err(display)? {
                return Err(format!(
                    "XMage process {} exited ({status}). See the local XMage logs.",
                    child.id()
                ));
            }
        }
        Ok(())
    }

    fn stop(&mut self) {
        drop(self.job.take());
        for mut child in self.children.drain(..) {
            let _ = child.wait();
        }
    }
}

impl Drop for Runtime {
    fn drop(&mut self) {
        self.stop();
    }
}
