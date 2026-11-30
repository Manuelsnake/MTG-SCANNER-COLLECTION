import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { LogOut } from "lucide-react";
import type { Deck } from "../../deckList";
import { readNexusDeck } from "./deckExport";
import { TablePreferences, useTablePlaymat } from "./TablePreferences";
import { RoomAppearance } from "./RoomAppearance";
import { CommanderLoading, CommanderMenu, type LaunchPhase, type NetworkSetup } from "./CommanderScreens";
import { getService, loadNexus, stopService, type ServiceStatus } from "./nexusService";
import "./nexus/host.css";
import "./nexus/ornate.css";

type Nexus = Awaited<ReturnType<typeof loadNexus>>;
type Room = { kind: "host" | "guest" | "local"; invitation?: string; lanCode?: string; seats: number };
type GuestTicket = { token: string; tableId: string; password: string; socketPort?: number };
let parkedHost: string | undefined;

export function NexusExperimental({ decks, italian, onBack }: {
  decks: Deck[];
  italian: boolean;
  onBack?: () => void;
}) {
  const tr = (it: string, en: string) => italian ? it : en;
  const [deckId, setDeckId] = useState("");
  const [bots, setBots] = useState(3);
  const [botConfigs, setBotConfigs] = useState<{ name: string; deckId: string }[]>([]);
  const botDeckIds = botConfigs.map(bot => bot.deckId);
  const chooseDeck = useCallback(async (id: string) => {
    const deck = decks.find(candidate => candidate.id === id);
    return deck ? readNexusDeck(deck) : undefined;
  }, [decks]);
  const selectBotDeck = useCallback((seat: number, id: string) => {
    setBotConfigs(previous => previous.map((bot, index) => index === seat ? { ...bot, deckId: id } : bot));
  }, []);
  const [player, setPlayer] = useState(() => localStorage.getItem("manateca-duels-player") ?? "Giocatore");
  const [avatarImage, setAvatarImage] = useState(() => localStorage.getItem("manateca-duels-avatar-image") ?? undefined);
  const [avatar, setAvatar] = useState(() => {
    const saved = localStorage.getItem("manateca-duels-avatar-id");
    return saved === "0" && avatarImage ? 0 : saved === "11" || saved === "12" ? Number(saved) : 10;
  });
  function chooseAvatar(value: number) {
    setAvatar(value);
    try { localStorage.setItem("manateca-duels-avatar-id", String(value)); } catch { /* Storage can be unavailable. */ }
  }
  function saveAvatar(value: number, image?: string) {
    if (image) {
      active.current?.savePlayerAvatar(image);
      setAvatarImage(image);
    }
    chooseAvatar(value);
  }
  const [serviceLost, setServiceLost] = useState(false);
  const [simpleTheme, setSimpleTheme] = useState(() => localStorage.getItem("manateca-duels-simple") === "1");
  const [graphicsProfile, setGraphicsProfile] = useState<"full" | "light" | "minimal">(() => {
    const saved = localStorage.getItem("manateca-duels-perf");
    return saved === "minimal" ? "minimal" : saved === "light" ? "light" : "full";
  });
  const updateGraphicsProfile = (value: "full" | "light" | "minimal") => {
    setGraphicsProfile(value);
    try { localStorage.setItem("manateca-duels-perf", value); } catch { /* Private storage may be unavailable. */ }
  };
  const [tokenPileLimit, setTokenPileLimit] = useState(() => {
    const saved = Number(localStorage.getItem("manateca-duels-token-pile-limit"));
    return [5, 10, 20, 50, 100, 250].includes(saved) ? saved : 100;
  });
  const [runtime, setRuntime] = useState<Nexus>();
  const [status, setStatus] = useState<"setup" | "starting" | "playing" | "closing" | "hosting">(() => parkedHost ? "hosting" : "setup");
  const [room, setRoom] = useState<Room>();
  const [phase, setPhase] = useState<LaunchPhase>("preparing");
  const [error, setError] = useState("");
  const [retryLaunch, setRetryLaunch] = useState(false);
  const active = useRef<Nexus>(undefined);
  const run = useRef(0);
  const session = useRef(parkedHost);
  const host = useRef(Boolean(parkedHost));
  const matchStarted = useRef(Boolean(parkedHost));
  const markStarted = useCallback(() => { matchStarted.current = true; }, []);
  const running = status !== "setup";
  const nexusActive = running && status !== "hosting";
  const playmat = useTablePlaymat();

  useEffect(() => {
    if (nexusActive) {
      document.body.dataset.duelsPlaying = "1";
    } else {
      delete document.body.dataset.duelsPlaying;
    }
    return () => {
      delete document.body.dataset.duelsPlaying;
    };
  }, [nexusActive]);

  // Prevent F9 / quick-pass from submitting empty choices when a decision/target prompt is active
  useEffect(() => {
    if (!nexusActive) return;
    const handleKeyCapture = (e: KeyboardEvent) => {
      if (
        e.key === "F9" ||
        e.code === "F9" ||
        (e.key === " " && (e.target as HTMLElement)?.tagName !== "INPUT" && (e.target as HTMLElement)?.tagName !== "TEXTAREA")
      ) {
        const activePrompt = document.querySelector(
          ".nexus-prompt, .nexus-dialog, .nexus-modal, [data-nexus-prompt], .mana-nexus-prompt, .prompt-bar, .choice-dialog, .target-picker, .modal-choices, [role='dialog']"
        );
        if (activePrompt) {
          const isTargetInsidePrompt = (e.target as HTMLElement)?.closest(".nexus-prompt, .nexus-dialog, [role='dialog']");
          if (!isTargetInsidePrompt && (e.key === "F9" || e.code === "F9")) {
            e.preventDefault();
            e.stopPropagation();
            console.warn("[NexusExperimental] Quick-pass (F9) blocked: active decision/target prompt requires player interaction.");
          }
        }
      }
    };
    window.addEventListener("keydown", handleKeyCapture, true);
    return () => window.removeEventListener("keydown", handleKeyCapture, true);
  }, [nexusActive]);

  useEffect(() => () => {
    run.current++;
    const id = session.current;
    const nexus = active.current;
    const preserve = host.current && matchStarted.current;
    session.current = undefined;
    active.current = undefined;
    if (preserve) parkedHost = id;
    void (async () => {
      await nexus?.closeCommander(preserve).catch(() => {});
      if (id && !preserve) await stopService(id).catch(() => {});
    })();
  }, []);

  useEffect(() => {
    const id = session.current;
    if (status !== "playing" || !id) return;
    let live = true;
    const timer = setInterval(() => {
      void getService(id).then(async ({ phase, error }) => {
        if (!live || session.current !== id || phase === "ready") return;
        setServiceLost(true);
        if (error) setError(error);
      }).catch(() => {});
    }, 2000);
    return () => { live = false; clearInterval(timer); };
  }, [status, italian]);

  async function start(event?: FormEvent<HTMLFormElement>, network?: NetworkSetup, warmSession?: string, restarting = false) {
    event?.preventDefault();
    if (session.current || (running && !restarting)) return;
    const name = player.trim();
    if (!/^[A-Za-z0-9_]{3,14}$/.test(name)) {
      if (warmSession) await stopService(warmSession).catch(() => {});
      setError(tr("Nome giocatore non valido.", "Invalid player name."));
      return;
    }
    try { localStorage.setItem("manateca-duels-player", name); } catch { /* Private storage may be unavailable. */ }
    const sessionId = warmSession ?? crypto.randomUUID();
    session.current = sessionId;
    host.current = network?.kind === "host";
    matchStarted.current = false;
    setRoom(undefined);
    const attempt = ++run.current;
    setError("");
    setRetryLaunch(false);
    setServiceLost(false);
    setPhase("preparing");
    setStatus("starting");
    try {
      const deck = network || restarting ? decks.find(item => item.id === deckId) : undefined;
      if (network && !deck) throw new Error(tr("Seleziona un mazzo Commander salvato prima di entrare.", "Select a saved Commander deck before joining."));
      if (!deck) setDeckId("");
      const list = deck ? await readNexusDeck(deck) : undefined;
      if (attempt !== run.current) return;
      const guest = network?.kind === "guest"
        ? invoke<GuestTicket>("xmage_join_room", { sessionId, invitation: network.invitation })
        : undefined;
      const serviceTask = guest ?? invoke<ServiceStatus>("xmage_start", { sessionId });
      const [nexus, connection] = await Promise.all([loadNexus(), serviceTask]);
      let token: string | undefined;
      let ports: ServiceStatus["ports"] | undefined;
      let ticket: GuestTicket | undefined;
      if ("tableId" in connection) {
        ticket = connection;
        token = ticket.token;
      } else {
        let service = connection;
        while (attempt === run.current && service.phase !== "ready") {
          if (service.phase === "failed" || service.phase === "stopped" || service.phase === "stopping") {
            throw new Error(service.error ?? tr("Avvio di XMage interrotto.", "XMage startup was interrupted."));
          }
          setPhase(service.phase);
          await new Promise(resolve => setTimeout(resolve, 250));
          if (attempt === run.current) service = await getService(sessionId);
        }
        token = service.token;
        ports = service.ports;
      }
      if (attempt !== run.current) {
        await stopService(sessionId).catch(() => {});
        return;
      }
      if (!token) throw new Error(tr("Credenziale XMage assente.", "XMage credential is missing."));
      setPhase("ready");
      active.current = nexus;
      setRuntime(nexus);
      const targetBotCount = network?.kind === "host" ? network.bots : ticket ? 0 : bots;
      const initialBots = Array.from({ length: targetBotCount }, (_, index) => ({
        name: `Bot ${index + 1}`,
        deckId: deckId || (decks[index % Math.max(1, decks.length)]?.id ?? ""),
      }));
      if (attempt === run.current) setBotConfigs(initialBots);
      const created = await nexus.openCommander({ token, socketPort: ports?.socket ?? ticket?.socketPort, serverPort: ports?.server, list, italian, bots: targetBotCount,
        botConfigs: initialBots, chooseDeck,
        player: name, avatarId: avatar || undefined, stageLocal: !network, room: ticket ? { kind: "guest", tableId: ticket.tableId, password: ticket.password }
          : network?.kind === "host" ? { kind: "host", seats: network.seats } : undefined, onPreparingMatch: () => {
        if (attempt === run.current) setPhase("preparing_match");
      } });
      if (attempt !== run.current) return;
      if (network?.kind === "host") {
        if (!created) throw new Error(tr("Stanza XMage assente.", "XMage room missing."));
        const invite = await invoke<{ invitation: string; lanCode?: string }>("xmage_host_room", {
          sessionId, address: null, vpn: false,
          onlineSeats: network.online ? Math.max(2, Math.min(4, network.seats)) : undefined, ...created,
        });
        if (attempt !== run.current) return;
        setRoom({ kind: "host", ...invite, seats: network.seats });
      } else if (ticket) setRoom({ kind: "guest", seats: 0 });
      else setRoom({ kind: "local", seats: bots + 1 });
      if (attempt === run.current) setStatus("playing");
    } catch (failure) {
      if (attempt !== run.current) return;
      await active.current?.closeCommander().catch(() => {});
      await stopService(sessionId).catch(() => {});
      if (attempt !== run.current) return;
      session.current = undefined;
      active.current = undefined;
      setRuntime(undefined);
      setRoom(undefined);
      setStatus("setup");
      setRetryLaunch(!network);
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }

  async function leave(restart = false, stopHost = false) {
    if (!session.current || status === "closing") return;
    const attempt = ++run.current;
    setStatus("closing");
    const nexus = active.current;
    const id = session.current;
    const preserve = host.current && matchStarted.current && !stopHost && !serviceLost;
    active.current = undefined;
    await nexus?.closeCommander(preserve).catch(() => {});
    if (attempt !== run.current) return;
    setRoom(undefined);
    setRuntime(undefined);
    if (preserve) {
      parkedHost = id;
      setStatus("hosting");
      return;
    }
    const warm = restart && room?.kind === "local" && (await getService(id).catch(() => undefined))?.phase === "ready";
    if (!warm) await stopService(id).catch(() => {});
    if (attempt !== run.current) return;
    parkedHost = undefined;
    session.current = undefined;
    host.current = false;
    matchStarted.current = false;
    setStatus("setup");
    if (restart) await start(undefined, undefined, warm ? id : undefined, true);
    else onBack?.();
  }

  return <section className="nexus-experimental" data-duels-theme={simpleTheme ? "simple" : "arcane"} data-duels-perf={graphicsProfile} data-duels-playing={nexusActive ? "1" : undefined}>
    <header className="duel-actions">
      <h2>ManaTeca — Duelli</h2>
      {running && status !== "hosting" && <div className="duel-actions">
        {status === "playing" && runtime && <TablePreferences italian={italian} playmat={playmat} runtime={runtime}
          simpleTheme={simpleTheme} setSimpleTheme={value => {
            setSimpleTheme(value);
            try { localStorage.setItem("manateca-duels-simple", value ? "1" : "0"); } catch { /* Private storage may be unavailable. */ }
          }}
          graphicsProfile={graphicsProfile} setGraphicsProfile={updateGraphicsProfile}
          tokenPileLimit={tokenPileLimit} setTokenPileLimit={limit => {
            setTokenPileLimit(limit);
            try { localStorage.setItem("manateca-duels-token-pile-limit", String(limit)); } catch { /* Private storage may be unavailable. */ }
          }} />}
        <button type="button" className="duel-button" disabled={status === "closing"} onClick={() => void leave()}>
          <LogOut size={14} aria-hidden="true" />
          <span>{status === "starting" ? tr("Annulla avvio", "Cancel startup") : tr("Esci dalla partita", "Leave match")}</span>
        </button>
      </div>}
    </header>
    {!running && <CommanderMenu italian={italian} bots={bots} setBots={setBots} player={player} setPlayer={setPlayer}
      decks={decks} deckId={deckId} setDeckId={setDeckId}
      graphicsProfile={graphicsProfile} setGraphicsProfile={updateGraphicsProfile}
      onStart={event => void start(event)} onNetwork={setup => void start(undefined, setup)} error={error}
      retryLaunch={retryLaunch} />}
    {status === "hosting" && <div className="commander-scene commander-menu">
      <div className="commander-loading-content">
        <h2>{tr("Stanza ancora attiva", "Room still running")}</h2>
        <p>{tr("Gli altri giocatori possono continuare. Chiudi la stanza quando hanno finito.", "The other players can continue. Close the room when they finish.")}</p>
        <button type="button" className="duel-button" onClick={() => void leave(false, true)}>{tr("Chiudi stanza per tutti", "Close room for everyone")}</button>
      </div>
    </div>}
    {running && status !== "hosting" && <div className="mana-nexus" data-appearance="dark" data-duels-perf={graphicsProfile} lang={italian ? "it" : "en"}>
      {runtime && status === "playing"
        ? <runtime.Battlefield italian={italian} mats={playmat.mats} avatarId={avatar} tokenPileLimit={tokenPileLimit} serviceLost={serviceLost}
          room={room ? { ...room, decks, deckId, acceptDeck: setDeckId, chooseDeck, botConfigs, updateBots: setBotConfigs, botDeckIds, selectBotDeck,
            customize: options => <RoomAppearance key={options.kind} italian={italian} options={options} runtime={runtime} decks={decks} deckLocked={options.kind !== "bot" && room.kind !== "local"}
              playmat={playmat} avatar={avatar} avatarImage={avatarImage} saveAvatar={saveAvatar} />,
          } : undefined} onStarted={markStarted} onReturn={() => void leave()} onRestart={() => void leave(true)} />
        : <CommanderLoading italian={italian} phase={phase} closing={status === "closing"} />}
    </div>}
  </section>;
}
