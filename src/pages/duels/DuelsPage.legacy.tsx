import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Copy, Shield, Swords } from "lucide-react";
import { WorkspaceHeading } from "../../components/WorkspaceHeading";
import { useI18n } from "../../i18n";
import { collectionTools } from "../../services/collectionTools";
import type { Deck } from "../deckList";
import { CommanderTable2D } from "./table2d/CommanderTable2D";
import { duelLink, readDuelLink, type DuelInvitation } from "./invitation";
import { resolveDeckCards } from "./duelCardResolver";
import { seatColors, type Action, type Joined, type Update } from "./types";
import { NexusExperimental } from "./xmage/NexusExperimental";
import "./duels.css";

async function buildSetup(deck: Deck, name: string, color: number, language: string) {
  const entries = deck.cards.filter((entry) => !entry.companion);
  const displayLanguage = deck.display_language ?? language;
  const resolvedDeck = await resolveDeckCards(entries, displayLanguage);
  return { name: name.trim(), color, deck: resolvedDeck };
}

export default function DuelsPage({ onDecks, invite }: { onDecks: () => void; invite: DuelInvitation | null }) {
  const { language } = useI18n();
  const it = language === "it";
  const tr = (a: string, b: string) => it ? a : b;
  const [decks, setDecks] = useState<Deck[]>([]);
  const [deckId, setDeckId] = useState("");
  const [name, setName] = useState("");
  const [color, setColor] = useState(0);
  const [code, setCode] = useState(invite?.code ?? "");
  const [address, setAddress] = useState("");
  const [port, setPort] = useState(47641);
  const [room, setRoom] = useState<Joined | null>(null);
  const [lobbyMode, setLobbyMode] = useState<"bot" | "multiplayer" | "sandbox">("bot");
  const [seatCount, setSeatCount] = useState(2);
  const [seatDecks, setSeatDecks] = useState<string[]>(["", "", "", ""]);
  const [update, setUpdate] = useState<Update | null>(null);
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [nexusActive, setNexusActive] = useState(false);
  const [resumeError, setResumeError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [firewallAllowed, setFirewallAllowed] = useState(false);
  const pending = useRef(false);
  const revision = useRef<number | null>(null);
  const copyInput = useRef<HTMLInputElement>(null);
  const joinInput = useRef<HTMLInputElement>(null);
  const validDecks = decks.filter((deck) => deck.cards.some((card) => card.commander));

  useEffect(() => {
    if (invite) {
      setCode(invite.code);
      setLobbyMode("multiplayer");
    }
  }, [invite]);

  // Full-bleed layout while a duel table is mounted (see index.css rules).
  useEffect(() => {
    if (room) {
      document.body.classList.add("manateca-duels-table-active");
    } else {
      document.body.classList.remove("manateca-duels-table-active");
      document.body.classList.remove("manateca-duels-immersive");
    }
    return () => {
      document.body.classList.remove("manateca-duels-table-active");
      document.body.classList.remove("manateca-duels-immersive");
    };
  }, [room]);

  useEffect(() => {
    if (invite && !checking && !room && lobbyMode === "multiplayer") joinInput.current?.focus();
  }, [invite, checking, room, lobbyMode]);

  const merge = useCallback((next: Update) => {
    if (next.snapshot && revision.current !== null && next.snapshot.revision < revision.current) return;
    revision.current = next.snapshot?.revision ?? revision.current;
    setUpdate((old) => ({ snapshot: next.snapshot ?? old?.snapshot ?? null, connected: next.connected }));
  }, []);

  useEffect(() => {
    let live = true;
    collectionTools.listDecks().then((rows) => {
      if (live) {
        setDecks(rows);
        setDeckId(rows.find((d) => d.cards.some((card) => card.commander))?.id ?? "");
      }
    }).catch((e) => { if (live) setError(String(e)); });
    invoke<Joined | null>("duel_status").then((joined) => {
      if (live && joined) {
        setRoom(joined);
        merge(joined.update);
      }
    }).catch((e) => {
      if (live) { setError(String(e)); setResumeError(true); }
    }).finally(() => { if (live) setChecking(false); });
    return () => { live = false; };
  }, [merge]);

  useEffect(() => {
    if (!room || room.solo) return;
    let live = true;
    let timer: number;
    const poll = async () => {
      if (!pending.current) {
        try {
          const next = await invoke<Update>("duel_poll", { known: revision.current });
          if (live && !pending.current) { merge(next); setOffline(false); }
        } catch {
          if (live && !pending.current) setOffline(true);
        }
      }
      if (live) timer = window.setTimeout(poll, 800);
    };
    timer = window.setTimeout(poll, 800);
    return () => { live = false; window.clearTimeout(timer); };
  }, [room, merge]);

  async function run(fn: () => Promise<void>) {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError("");
    try { await fn(); return true; }
    catch (e) { setError(String(e)); return false; }
    finally { pending.current = false; setBusy(false); }
  }

  async function connect(host: boolean) {
    const deck = decks.find((entry) => entry.id === deckId);
    if (!deck || !name.trim()) return;
    await run(async () => {
      const setup = await buildSetup(deck, name, color, language);
      const ip = address.trim() || null;
      const entered = code.trim();
      const invitation = readDuelLink(entered) ?? (invite?.code === entered.toUpperCase() ? invite : null);
      const joined = host
        ? await invoke<Joined>("duel_host", { setup, port })
        : await invoke<Joined>("duel_join", { setup, code: invitation?.code ?? entered, address: ip, routes: invitation?.routes ?? [] });
      enter(joined);
      if (host && seatCount !== 4) {
        try {
          const upd = await invoke<Update>("duel_action", { action: { type: "set_max_players", count: seatCount } });
          merge(upd);
        } catch {}
      }
    });
  }

  function enter(joined: Joined) {
    revision.current = null;
    merge(joined.update);
    setRoom(joined);
    setOffline(false);
    setCopied(false);
    setFirewallAllowed(false);
  }

  const soloDeckIds = seatDecks.slice(0, seatCount).map((id) => id || deckId);
  async function startSolo(bots: number[] = []) {
    await run(async () => {
      const setups = await Promise.all(soloDeckIds.map((id, index) => {
        const deck = validDecks.find((entry) => entry.id === id);
        if (!deck) throw new Error(tr("Scegli un mazzo per ogni posto.", "Choose a deck for each seat."));
        const defaultName = bots.includes(index)
          ? `🤖 Bot ${index}`
          : index === 0 && name.trim() ? name.trim() : tr("Posto ", "Seat ") + (index + 1);
        return buildSetup(deck, defaultName, index, language);
      }));
      enter(await invoke<Joined>("duel_solo_start", { setups, bots }));
    });
  }

  function randomizeBotDecks() {
    if (validDecks.length < 2) return;
    setSeatDecks((old) => {
      const next = [...old];
      for (let i = 1; i < seatCount; i++) {
        const randomDeck = validDecks[Math.floor(Math.random() * validDecks.length)];
        next[i] = randomDeck.id;
      }
      return next;
    });
  }

  const view = update?.snapshot;
  const me = view?.players.find((player) => player.id === view.me);
  const host = view?.host === view?.me;
  const connected = new Set(update?.connected ?? []);
  const ready = !!view && view.players.length >= 2 && view.players.every((player) => player.ready && connected.has(player.id));
  const send = (action: Action) => run(async () => {
    merge(await invoke<Update>("duel_action", { action }));
    setOffline(false);
  });
  const clear = (concede: boolean) => run(async () => {
    await invoke("duel_leave", { concede });
    setRoom(null);
    setUpdate(null);
    revision.current = null;
    setResumeError(false);
    setOffline(false);
  });
  const leave = () => {
    if (room?.solo) {
      if (window.confirm(tr("Chiudere la prova in solitaria?", "Close this solo test?"))) void clear(false);
      return;
    }
    if (view?.stage === "finished" || window.confirm(host
      ? tr("Chiudere la stanza per tutti i partecipanti?", "Close the room for all players?")
      : tr("Uscire dalla stanza e concedere la partita se è iniziata?", "Leave the room and concede if the match has begun?"))) {
      void clear(!host && view?.stage !== "finished" && !me?.conceded);
    }
  };

  const isTableActive = Boolean(view && view.stage !== "lobby");

  if (nexusActive && !room && !invite) {
    return <div className="duels">
      <NexusExperimental decks={validDecks} italian={it} onBack={() => setNexusActive(false)} />
    </div>;
  }

  return <div className={isTableActive ? "duels duels-active-table" : "duels space-y-4"}>
    {!isTableActive && <WorkspaceHeading chapter={tr("Tavolo Commander", "Commander tabletop")} title={tr("Duelli", "Duels")}
      icon={<Swords size={24} />} description={tr("Un tavolo privato per 2–4 giocatori, con i tuoi mazzi.", "A private table for 2–4 players, with your own decks.")}
      actions={room && <button className="duel-button" disabled={busy} onClick={leave}>{room.solo ? tr("Chiudi prova", "Close test") : host ? tr("Chiudi stanza", "Close room") : tr("Lascia stanza", "Leave room")}</button>} />}
    {error && <p role="alert" className="duel-alert">{error}</p>}
    {offline && <p role="status" className="duel-alert">{tr("Host non raggiungibile. Riconnessione in corso…", "Host unreachable. Reconnecting…")}
      {!host && <button className="duel-button" disabled={busy} onClick={() => void clear(false)}>{tr("Chiudi la connessione locale", "Close local connection")}</button>}
    </p>}
    {!checking && !room && !resumeError && <div className="duel-actions" role="group" aria-label={tr("Modalità Duelli", "Duels mode")}>
      <button className="duel-button" disabled={busy} aria-pressed={lobbyMode === "bot"} onClick={() => setLobbyMode("bot")}>🤖 {tr("Sfida contro Bot", "Play vs Bot")}</button>
      <button className="duel-button" disabled={busy} aria-pressed={lobbyMode === "multiplayer"} onClick={() => setLobbyMode("multiplayer")}>🌐 {tr("Multigiocatore LAN/P2P", "Multiplayer LAN/P2P")}</button>
      <button className="duel-button" disabled={busy} aria-pressed={lobbyMode === "sandbox"} onClick={() => setLobbyMode("sandbox")}>🎲 {tr("Tavolo manuale (Sandbox)", "Manual Sandbox")}</button>
    </div>}
    {!checking && !room && !resumeError && !invite && <button type="button" className="duel-button primary" onClick={() => setNexusActive(true)}>
      {tr("Apri XMage Nexus · Sperimentale", "Open XMage Nexus · Experimental")}
    </button>}
    {checking ? <p role="status">{tr("Controllo la stanza…", "Checking room…")}</p> : resumeError
      ? <div className="duel-panel"><button className="duel-button" onClick={() => void clear(false)}>{tr("Chiudi la connessione locale", "Close local connection")}</button></div>
      : !room && lobbyMode === "bot" ? <section className="duel-panel">
        <p className="duel-kicker">Commander Solo</p>
        <h2>{tr("🤖 Sfida contro Bot Solitario", "🤖 Solo Bot Challenge")}</h2>
        <p className="duel-muted">{tr("Gioca comodamente da solo contro bot deterministici: i bot scelgono il mulligan, calano terre, lanciano magie, attaccano e passano la priorità automaticamente.", "Play comfortably solo against deterministic bots: bots mulligan, play lands, cast spells, attack, and auto-pass priority.")}</p>
        <div className="duel-fields">
          <label>{tr("Il tuo mazzo (Posto 1)", "Your deck (Seat 1)")}<select value={soloDeckIds[0]} onChange={(e) => setSeatDecks((old) => [e.target.value, old[1], old[2], old[3]])}>
            <option value="">{tr("Scegli un mazzo", "Choose a deck")}</option>
            {validDecks.map((deck) => <option key={deck.id} value={deck.id}>{deck.name}</option>)}
          </select></label>
          <label>{tr("Avversari al tavolo", "Opponents at table")}<select value={seatCount} onChange={(e) => setSeatCount(Number(e.target.value))}>
            <option value={2}>1 Bot (1v1 Commander - 2 {tr("giocatori", "players")})</option>
            <option value={3}>2 Bot (Tavolo a 3 {tr("giocatori", "players")})</option>
            <option value={4}>3 Bot (Pod Commander a 4 {tr("giocatori", "players")})</option>
          </select></label>
        </div>
        <div style={{ marginTop: "0.5rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.4rem" }}>
            <h3 style={{ fontSize: "0.88rem", fontWeight: 700, color: "#cbd5e1" }}>{tr("Mazzi degli avversari Bot:", "Bot opponent decks:")}</h3>
            {validDecks.length >= 2 && <button type="button" className="duel-button" style={{ fontSize: "0.72rem", padding: "0.15rem 0.5rem" }} onClick={randomizeBotDecks}>🎲 {tr("Assegna casuali", "Assign random")}</button>}
          </div>
          <div className="duel-fields">
            {Array.from({ length: seatCount - 1 }).map((_, i) => {
              const seatIdx = i + 1;
              return <label key={seatIdx}>{`🤖 Mazzo Bot ${seatIdx} (Posto ${seatIdx + 1})`}
                <select value={soloDeckIds[seatIdx]} onChange={(e) => setSeatDecks((old) => old.map((val, idx) => (idx === seatIdx ? e.target.value : val)))}>
                  <option value="">{tr("Scegli un mazzo per il Bot", "Choose deck for Bot")}</option>
                  {validDecks.map((deck) => <option key={deck.id} value={deck.id}>{deck.name}</option>)}
                </select>
              </label>;
            })}
          </div>
        </div>
        {validDecks.length ? <button className="duel-button primary" style={{ marginTop: "0.8rem", width: "100%", padding: "0.6rem" }} disabled={busy || soloDeckIds.slice(0, seatCount).some((id) => !id)} onClick={() => {
          const botIndices = Array.from({ length: seatCount - 1 }, (_, i) => i + 1);
          void startSolo(botIndices);
        }}>🤖 {tr("Inizia Partita contro i Bot", "Start Match vs Bots")}</button>
          : <button className="duel-button" onClick={onDecks}>{tr("Apri Mazzi e imposta un comandante", "Open Decks and set a commander")}</button>}
      </section> : !room && lobbyMode === "sandbox" ? <section className="duel-panel">
        <h2>{tr("Prepara il tavolo di prova", "Set up a test table")}</h2>
        <p className="duel-muted">{tr("Usa i tuoi mazzi, cambia posto quando vuoi e prova l’intera partita sullo stesso PC.", "Use your decks, switch seats at any time and play the full match on one PC.")}</p>
        <label>{tr("Numero di partecipanti", "Number of participants")}<select value={seatCount} onChange={(e) => setSeatCount(Number(e.target.value))}>
          {[2, 3, 4].map((count) => <option key={count} value={count}>{count}</option>)}
        </select></label>
        <div className="duel-fields">{soloDeckIds.map((id, index) => <label key={index}>{tr("Mazzo posto ", "Deck for seat ") + (index + 1)}
          <select value={id} onChange={(e) => setSeatDecks((old) => old.map((value, seat) => seat === index ? e.target.value : value))}>
            <option value="">{tr("Scegli un mazzo", "Choose a deck")}</option>
            {validDecks.map((deck) => <option key={deck.id} value={deck.id}>{deck.name}</option>)}
          </select></label>)}</div>
        {validDecks.length ? <button className="duel-button primary" disabled={busy || soloDeckIds.some((id) => !id)} onClick={() => void startSolo([])}>
          {tr("Inizia la prova", "Start test")}</button>
          : <button className="duel-button" onClick={onDecks}>{tr("Apri Mazzi e imposta un comandante", "Open Decks and set a commander")}</button>}
      </section> : !room ? <div className="duel-setup">
        <section className="duel-panel">
          <p className="duel-kicker">Commander</p>
          <h2>{tr("Prendi posto", "Take a seat")}</h2>
          <div className="duel-fields">
            <label>{tr("Nickname", "Nickname")}<input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} /></label>
            <label>{tr("Mazzo di gioco", "Deck")}<select value={deckId} onChange={(e) => setDeckId(e.target.value)}>
              <option value="">{tr("Scegli un mazzo", "Choose a deck")}</option>
              {validDecks.map((deck) => <option value={deck.id} key={deck.id}>{deck.name}</option>)}
            </select></label>
          </div>
          <div className="duel-swatches" role="group" aria-label={tr("Colore giocatore", "Player color")}>
            {seatColors.map((value, index) => <button key={value} type="button" style={{ backgroundColor: value }}
              aria-label={tr("Colore", "Color") + " " + (index + 1)} aria-pressed={color === index} onClick={() => setColor(index)} />)}
          </div>
          {!validDecks.length && <button className="duel-button" onClick={onDecks}>{tr("Apri Mazzi e imposta un comandante", "Open Decks and set a commander")}</button>}
          <button className="duel-button primary" disabled={busy || !name.trim() || !deckId || port < 1 || port > 65535} onClick={() => void connect(true)}>{tr("Ospita una partita", "Host a match")}</button>
          <details>
            <summary>{tr("Opzioni di chi ospita", "Host options")}</summary>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginTop: "0.4rem" }}>
              <label>{tr("Numero massimo partecipanti", "Max participants")}<select value={seatCount} onChange={(e) => setSeatCount(Number(e.target.value))}>
                {[2, 3, 4].map((count) => <option key={count} value={count}>{count} {tr("giocatori", "players")}</option>)}
              </select></label>
              <label>{tr("Porta TCP per ospitare", "Host TCP port")}<input type="number" min="1" max="65535" value={port} onChange={(e) => setPort(Number(e.target.value))} /></label>
            </div>
          </details>
        </section>
        <section className="duel-panel">
          <p className="duel-kicker">{tr("Multigiocatore", "Multiplayer")}</p>
          <h2>{tr("Raggiungi gli amici", "Join your friends")}</h2>
          <label>{tr("Codice stanza o link d’invito", "Room code or invitation link")}<input ref={joinInput} value={code} maxLength={5000} placeholder="K7M4P2Q8XY"
            spellCheck={false} autoComplete="off" onChange={(e) => setCode(e.target.value)} /></label>
          {invite && code === invite.code && <p className="duel-muted" role="status">{tr("Invito ricevuto. Scegli nome e mazzo per entrare.", "Invitation received. Choose a name and deck to join.")}</p>}
          <button className="duel-button primary" disabled={busy || !name.trim() || !deckId || !code.trim()} onClick={() => void connect(false)}>{tr("Entra nella stanza", "Join room")}</button>
          <details>
            <summary>{tr("Connessione manuale o VPN", "Manual connection or VPN")}</summary>
            <p>{tr("Il link prova automaticamente gli indirizzi dell’host. Usa il campo qui sotto solo per indicare un indirizzo diverso, per esempio quello della VPN.", "The link tries the host addresses automatically. Use the field below to specify a different address, such as a VPN address.")}</p>
            <label>{tr("IPv4 dell’host, con porta facoltativa", "Host IPv4, with optional port")}<input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="100.64.0.1:47641" /></label>
          </details>
        </section>
      </div> : view?.stage === "lobby" ? <section className="duel-panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
          <h2>{tr("Sala d’attesa", "Lobby")} · {view.players.length}/{view.max_players ?? 4}</h2>
          {host && (
            <label style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", fontSize: "0.82rem", color: "#94a3b8" }}>
              <span>{tr("Posti tavolo:", "Table seats:")}</span>
              <select
                value={view.max_players ?? 4}
                disabled={busy}
                onChange={(e) => void send({ type: "set_max_players", count: Number(e.target.value) })}
                style={{ background: "rgba(30,41,59,0.8)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "0.35rem", color: "#f8fafc", padding: "0.15rem 0.4rem" }}
              >
                {[2, 3, 4].map((count) => (
                  <option key={count} value={count} disabled={count < view.players.length}>
                    {count} {tr("giocatori", "players")}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {room.room_code && <div className="duel-invite">
          <div><span className="duel-muted">{tr("Codice stanza", "Room code")}</span><strong className="duel-room-code">{room.room_code}</strong></div>
          <label>{tr("Link d’invito", "Invitation link")}<input ref={copyInput} readOnly value={duelLink(room.room_code, room.routes)} onFocus={(e) => e.target.select()} /></label>
          <button className="duel-button" onClick={async () => {
            if (!room.room_code) return;
            try { await navigator.clipboard.writeText(duelLink(room.room_code, room.routes)); setCopied(true); }
            catch { copyInput.current?.focus(); copyInput.current?.select(); }
          }}><Copy size={14} />{copied ? tr("Link copiato", "Link copied") : tr("Copia link d’invito", "Copy invitation link")}</button>
        </div>}
        {room.room_code && room.udp_available === false && <p className="duel-muted">{tr("Ricerca via codice non disponibile su questo PC. Condividi il link completo.", "Code discovery is unavailable on this PC. Share the full invitation link.")}</p>}
        {room.room_code && room.host_port && navigator.userAgent.includes("Windows") && <div className="duel-zone-tray">
          <button className="duel-button" disabled={busy || firewallAllowed} onClick={() => void run(async () => {
            await invoke("duel_allow_private_network");
            setFirewallAllowed(true);
          })}><Shield size={14} />{tr("Autorizza Duelli sulla rete privata", "Allow Duels on the private network")}</button>
          <span role="status">{firewallAllowed
            ? tr("Regole per la rete privata applicate.", "Private network rules applied.")
            : tr("Se gli ospiti non entrano, usa questa autorizzazione sulla tua rete privata fidata.", "If guests cannot connect, grant this permission on your trusted private network.")}</span>
        </div>}
        <ul className="duel-lobby">
          {view.players.map((player) => <li key={player.id}><i style={{ background: seatColors[player.color] }} />{player.name}
            <span>{connected.has(player.id) ? player.ready ? tr("Pronto", "Ready") : tr("Al tavolo", "At table") : tr("Disconnesso", "Disconnected")}</span>
          </li>)}
        </ul>
        <div className="duel-actions">
          <button className="duel-button" disabled={busy || offline} onClick={() => void send({ type: "ready", value: !me?.ready })}>{me?.ready ? tr("Annulla pronto", "Unready") : tr("Sono pronto", "I’m ready")}</button>
          {host && <button className="duel-button primary" disabled={!ready || busy || offline} onClick={() => void send({ type: "start" })}>{tr("Inizia e tira i dadi", "Start and roll dice")}</button>}
        </div>
      </section> : view && <>
        <CommanderTable2D
          key={view.me}
          view={view}
          send={send}
          locked={busy || offline}
          connected={connected}
          it={it}
          roomCode={room.room_code || ""}
          isSolo={Boolean(room.solo)}
          isBotMatch={Boolean(room.solo && room.bots && room.bots.length > 0)}
          onSwitchSeat={(playerId) => void run(async () => {
            merge(await invoke<Update>("duel_solo_switch", { player: playerId }));
          })}
          onRestart={room.solo ? () => void run(async () => {
            const next = await invoke<Update>("duel_solo_reset");
            revision.current = null;
            merge(next);
          }) : undefined}
          onLeave={leave}
        />
      </>}
  </div>;
}
