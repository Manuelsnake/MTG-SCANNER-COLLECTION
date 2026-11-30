import { useState, type FormEvent } from "react";
import { Bot, ChevronLeft, ChevronRight, Lightbulb, Swords, Users } from "lucide-react";
import { duelErrorText } from "./userCopy";

const tips = [
  ["Nel mulligan di Londra peschi sempre sette carte. Quando tieni la mano, metti in fondo una carta per ogni mulligan oltre al primo gratuito nelle partite multigiocatore.", "With the London mulligan, draw seven each time. When keeping, put a card on the bottom for every mulligan after the first free one in multiplayer."],
  ["Il danno da comandante conta solo in combattimento. Ventuno danni dallo stesso comandante fanno perdere la partita.", "Commander damage counts only in combat. Taking 21 from the same commander makes you lose."],
  ["Valuta la mano iniziale insieme al piano dei primi turni. Avere terre giocabili conta più del valore della singola carta.", "Evaluate your opening hand with a plan for the first turns. Playable lands matter more than any single powerful card."],
  ["Una magia in pila può ricevere risposte. Quando tutti passano di seguito, si risolve l’oggetto in cima.", "A spell on the stack can be responded to. When everyone passes in succession, the top object resolves."],
  ["In Commander multigiocatore puoi attaccare avversari diversi nello stesso combattimento. Scegli il difensore quando dichiari ciascun attaccante.", "In multiplayer Commander, you can attack different opponents in the same combat. Choose the defender as you declare each attacker."],
] as const;

export type LaunchPhase = "preparing" | "extracting" | "parallel_catalog" | "server_catalog" | "proxy_catalog" | "ready" | "preparing_match";
export type NetworkSetup = { kind: "host"; online: boolean; seats: number; bots: number } | { kind: "guest"; invitation: string };

const steps = [
  ["Inizializzazione", "Initialization"], ["Catalogo", "Catalog"],
  ["Connessione", "Connection"], ["Preparazione partita", "Match setup"],
] as const;

export function CommanderLoading({ italian, phase, closing }: { italian: boolean; phase: LaunchPhase; closing: boolean }) {
  const [tip, setTip] = useState(() => Math.floor(Math.random() * tips.length));
  const language = italian ? 0 : 1;
  const index = phase === "preparing_match" ? 3 : phase === "ready" ? 2 : phase.endsWith("catalog") ? 1 : 0;
  const title = closing ? (italian ? "Chiusura del tavolo…" : "Closing the table…")
    : phase === "extracting" ? (italian ? "Verifica ed estrazione dei componenti locali…" : "Checking and extracting local components…")
    : phase === "server_catalog" ? (italian ? "Preparazione del catalogo del server…" : "Preparing the server catalog…")
    : phase === "proxy_catalog" ? (italian ? "Preparazione del catalogo del proxy…" : "Preparing the proxy catalog…")
    : index === 1 ? (italian ? "Preparazione del catalogo delle carte..." : "Preparing the card catalog…")
    : `${steps[index][language]}…`;
  return <div className="commander-scene commander-loading">
    <div className="commander-loading-content">
      <img src="/manateca-icon.png" alt="" width={84} height={84} />
      <h1>ManaTeca <span>{italian ? "Duelli" : "Duels"}</span></h1>
      <Swords size={28} aria-hidden="true" />
      <h2 role="status" data-xmage-phase={closing ? "stopping" : phase}>{title}</h2>
      <ol className="commander-steps" aria-label={italian ? "Fasi di avvio" : "Startup steps"}>
        {steps.map((step, position) => <li key={step[0]} data-done={position < index} aria-current={position === index ? "step" : undefined}>
          <span>{step[language]}</span>
        </li>)}
      </ol>
      {!closing && <div className="commander-tip">
        <Lightbulb aria-hidden="true" size={22} />
        <div><b>{italian ? "Consiglio di gioco" : "Game tip"}</b><p>{tips[tip][language]}</p></div>
        <div className="commander-tip-buttons">
          <button type="button" aria-label={italian ? "Consiglio precedente" : "Previous tip"} onClick={() => setTip((tip + tips.length - 1) % tips.length)}><ChevronLeft size={18} /></button>
          <button type="button" aria-label={italian ? "Consiglio successivo" : "Next tip"} onClick={() => setTip((tip + 1) % tips.length)}><ChevronRight size={18} /></button>
        </div>
      </div>}
    </div>
  </div>;
}

export function CommanderMenu({ italian, bots, setBots, player, setPlayer, onStart, onNetwork, error, retryLaunch, decks, deckId, setDeckId, graphicsProfile, setGraphicsProfile }: {
  italian: boolean;
  bots: number; setBots: (count: number) => void; onStart: (event: FormEvent<HTMLFormElement>) => void; error: string;
  player: string; setPlayer: (name: string) => void;
  onNetwork: (setup: NetworkSetup) => void;
  retryLaunch: boolean;
  decks: { id: string; name: string }[];
  deckId: string;
  setDeckId: (id: string) => void;
  graphicsProfile?: "full" | "light" | "minimal";
  setGraphicsProfile?: (value: "full" | "light" | "minimal") => void;
}) {
  const tr = (it: string, en: string) => italian ? it : en;
  const [mode, setMode] = useState<"host" | "guest" | "local">();
  const [invitation, setInvitation] = useState("");
  const [seats, setSeats] = useState(2);
  const [roomBots, setRoomBots] = useState(0);
  return <div className="commander-scene commander-menu">
    <div className="commander-intro"><Swords size={32} aria-hidden="true" /><h1>{tr("Duelli Commander", "Commander Duels")}</h1>
      <p>{tr("Prendi posto e prepara la partita.", "Take a seat and set up your match.")}</p></div>
    <form className="commander-setup" onSubmit={onStart}>
      <label>{tr("Nome giocatore", "Player name")}
        <input required maxLength={14} minLength={3} pattern="[A-Za-z0-9_]{3,14}" value={player}
          title={tr("Da 3 a 14 caratteri: lettere A–Z, numeri o trattino basso.", "3–14 characters: letters A–Z, numbers or underscore.")}
          onChange={event => setPlayer(event.currentTarget.value)} />
      </label>
      {setGraphicsProfile && <label>{tr("Livello animazioni e grafica", "Graphics & animation level")}
        <select aria-label={tr("Livello animazioni e grafica", "Graphics & animation level")} value={graphicsProfile ?? "full"} onChange={event => {
          const v = event.currentTarget.value;
          setGraphicsProfile(v === "minimal" ? "minimal" : v === "light" ? "light" : "full");
        }}>
          <option value="full">{tr("Completo (Animazioni raffinate)", "Full (Refined animations)")}</option>
          <option value="light">{tr("Leggero (Animazioni ridotte · Portatili)", "Light (Reduced animations · Laptops)")}</option>
          <option value="minimal">{tr("Minimo (Essenziale · Massima fluidità)", "Minimal (Essential · Maximum smoothness)")}</option>
        </select>
      </label>}
      <div className="commander-modes">
        <section className="commander-mode local-mode"><Bot size={28} aria-hidden="true" /><h2>{tr("Gioca contro Bot", "Play against bots")}</h2>
          <label>{tr("Avversari", "Opponents")}
            <select value={bots} onChange={event => setBots(Number(event.currentTarget.value))}>
              {[1, 2, 3].map(count => <option value={count} key={count}>{count} bot</option>)}
            </select>
          </label>
          <button className="duel-button primary" type="submit">{tr("Avvia Commander", "Start Commander")}</button>
          {retryLaunch && <button className="duel-button" type="submit">{tr("Riprova", "Retry")}</button>}
          <details>
            <summary>{tr("Gioco in rete locale", "Local network play")}</summary>
            <button type="button" className="duel-button" onClick={() => setMode("local")}>{tr("Crea stanza locale", "Create local room")}</button>
          </details>
        </section>
        <section className="commander-mode network-mode"><Users size={28} aria-hidden="true" /><h2>{tr("Multigiocatore", "Multiplayer")}</h2>
          {mode !== "host" && <button type="button" className="duel-button" onClick={() => setMode("host")}>{tr("Crea stanza", "Create room")}</button>}
          {mode !== "guest" && <button type="button" className="duel-button" onClick={() => setMode("guest")}>{tr("Unisciti a partita", "Join match")}</button>}
          {mode && <label>{tr("Mazzo per la stanza", "Room deck")}
            <select value={deckId} onChange={event => setDeckId(event.currentTarget.value)}>
              <option value="">{tr("Seleziona un mazzo Commander", "Select a Commander deck")}</option>
              {decks.map(deck => <option key={deck.id} value={deck.id}>{deck.name}</option>)}
            </select>
          </label>}
          {(mode === "host" || mode === "local") && <>
            <label>{tr("Posti totali", "Total seats")}
              <select value={seats} onChange={event => {
                const total = Number(event.currentTarget.value);
                setSeats(total);
                setRoomBots(Math.min(roomBots, Math.max(0, total - 1)));
              }}>{[2, 3, 4].map(total => <option key={total} value={total}>{total}</option>)}</select>
            </label>
            <label>Bot <select value={roomBots} onChange={event => setRoomBots(Number(event.currentTarget.value))}>
              {Array.from({ length: seats }, (_, count) => <option key={count} value={count}>{count}</option>)}
            </select></label>
            <span className="duel-muted" data-testid="room-composition-summary">
              {seats - roomBots} {tr(seats - roomBots === 1 ? "umano" : "umani", seats - roomBots === 1 ? "human" : "humans")} + {roomBots} {tr(roomBots === 1 ? "bot" : "bots", roomBots === 1 ? "bot" : "bots")}
            </span>
            <button type="button" className="duel-button primary" disabled={!deckId}
              onClick={() => onNetwork({ kind: "host", online: mode === "host", seats, bots: roomBots })}>
              {mode === "host" ? tr("Apri stanza privata", "Open private room") : tr("Apri stanza locale", "Open local room")}
            </button>
          </>}
          {mode === "guest" && <>
            <label>{tr("Codice d’invito", "Invitation code")}
              <input value={invitation} placeholder="K7M9P2" maxLength={8192} autoComplete="off" spellCheck={false}
                onChange={event => setInvitation(event.currentTarget.value)} onKeyDown={event => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  if (deckId && invitation.trim()) onNetwork({ kind: "guest", invitation: invitation.trim() });
                }} />
            </label>
            <button type="button" className="duel-button primary" disabled={!deckId || !invitation.trim()}
              onClick={() => onNetwork({ kind: "guest", invitation: invitation.trim() })}>{tr("Entra nella stanza", "Join room")}</button>
          </>}
        </section>
      </div>
      {error && <p role="alert" className="duel-alert">{duelErrorText(error, italian)}</p>}
    </form>
  </div>;
}
