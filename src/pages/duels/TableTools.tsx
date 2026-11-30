import { useState, type ReactNode } from "react";
import {
  BookOpen,
  Layers,
  X,
  Palette,
  Keyboard,
  Search,
  Shuffle,
} from "lucide-react";
import {
  destinations,
  zoneLabel,
  type Destination,
  type DuelCard,
  type DuelView,
  type Send,
  type Translator,
} from "./types";
import { resolveSleeve, getActiveSleeveId } from "./sleeves";
import { AudioControlWidget } from "./AudioControlWidget";

export function StackPanel({
  view,
  send,
  disabled,
  selected,
  tr,
}: {
  view: DuelView;
  send: Send;
  disabled: boolean;
  selected: DuelCard[];
  tr: Translator;
}) {
  const [composer, setComposer] = useState(false);
  const [target, setTarget] = useState("");
  const [ability, setAbility] = useState("");
  const [to, setTo] = useState<Destination>("graveyard");
  const [retarget, setRetarget] = useState("");
  const player = view.players.find((seat) => seat.id === view.priority);
  const hasPriority = view.priority === view.me && !disabled;
  const top = view.stack.at(-1);
  const canResolve =
    view.resolving && (top?.actor === view.me || view.active === view.me) && !disabled;
  const castable =
    selected.length === 1 && ["hand", "command"].includes(selected[0].zone) ? selected[0] : undefined;
  const actor = (id: string) => view.players.find((seat) => seat.id === id)?.name;
  const changeable = view.stack.filter((item) => item.actor === view.me);
  const responds = view.events.at(-1)?.endsWith(" chiede di rispondere.");

  return (
    <section className="duel-panel duel-stack" aria-label={tr("Pila condivisa", "Shared stack")}>
      <div className="duel-section-head">
        <div>
          <h2>
            <Layers size={18} />
            {tr("Pila condivisa", "Shared stack")} · {view.stack.length}
          </h2>
          <p className="duel-muted">
            {view.resolving
              ? tr(
                  "Tutti hanno passato. Conferma l’esito dell’elemento in cima.",
                  "Everyone passed. Confirm the outcome of the top item."
                )
              : player
              ? tr("Priorità a ", "Priority to ") +
                player.name +
                " · " +
                view.passes +
                "/" +
                view.players.filter((p) => !p.conceded).length +
                tr(" passaggi", " passes")
              : tr("Nessuna priorità in questa fase.", "No priority in this phase.")}
          </p>
        </div>
        <div className="duel-actions">
          <button
            type="button"
            className="duel-button primary"
            disabled={!hasPriority}
            onClick={async () => {
              if (await send({ type: "respond" })) setComposer(true);
            }}
          >
            {tr("In risposta", "Respond")}
          </button>
          <button
            type="button"
            className="duel-button"
            disabled={!hasPriority}
            onClick={() => {
              setComposer(false);
              void send({ type: "pass" });
            }}
          >
            {tr("Passa priorità", "Pass priority")}
          </button>
          <button
            type="button"
            className="duel-button"
            disabled={!hasPriority}
            aria-expanded={composer}
            onClick={() => setComposer(!composer)}
          >
            {tr("Lancia o attiva", "Cast or activate")}
          </button>
        </div>
      </div>
      {responds && (
        <p className="duel-alert" role="status">
          {view.events.at(-1)}
        </p>
      )}
      {top ? (
        <ol className="duel-stack-list">
          {view.stack
            .slice()
            .reverse()
            .map((item, index) => (
              <li key={item.id}>
                <span>{index === 0 ? tr("In cima", "Top") : index + 1}</span>
                <div>
                  <strong>{item.name}</strong>
                  <small>
                    {actor(item.actor)}
                    {item.target && " → " + item.target}
                  </small>
                </div>
              </li>
            ))}
        </ol>
      ) : (
        <p className="duel-muted">{tr("La pila è vuota.", "The stack is empty.")}</p>
      )}
      {composer && (
        <div className="duel-fields duel-stack-form">
          <label>
            {tr("Bersagli dichiarati", "Declared targets")}
            <input maxLength={160} value={target} onChange={(e) => setTarget(e.target.value)} />
          </label>
          <button
            type="button"
            className="duel-button primary"
            disabled={!hasPriority || !castable}
            onClick={async () => {
              if (castable && (await send({ type: "cast", card: castable.id, target }))) {
                setTarget("");
                setComposer(false);
              }
            }}
          >
            {castable
              ? tr("Lancia ", "Cast ") + castable.info.name
              : tr("Seleziona una carta dalla mano o dal comando", "Select a card from hand or command")}
          </button>
          <label>
            {tr("Abilità attivata o innescata", "Activated or triggered ability")}
            <input maxLength={80} value={ability} onChange={(e) => setAbility(e.target.value)} />
          </label>
          <button
            type="button"
            className="duel-button"
            disabled={!hasPriority || !ability.trim()}
            onClick={async () => {
              if (await send({ type: "ability", name: ability, target })) {
                setAbility("");
                setTarget("");
                setComposer(false);
              }
            }}
          >
            {tr("Metti abilità in pila", "Put ability on stack")}
          </button>
          {changeable.length > 0 && (
            <>
              <label>
                {tr("Elemento da correggere", "Item to correct")}
                <select value={retarget} onChange={(e) => setRetarget(e.target.value)}>
                  <option value="">{tr("Scegli", "Choose")}</option>
                  {changeable.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="duel-button"
                disabled={!hasPriority || !changeable.some((item) => item.id === retarget)}
                onClick={() => void send({ type: "change_target", item: retarget, target })}
              >
                {tr("Aggiorna bersagli", "Update targets")}
              </button>
            </>
          )}
        </div>
      )}
      {view.resolving && top && (
        <div className="duel-zone-tray">
          <label>
            {tr("Destinazione dopo l’esito", "Destination after outcome")}
            <select value={to} onChange={(e) => setTo(e.target.value as Destination)}>
              {destinations.map((zone) => (
                <option value={zone} key={zone}>
                  {zoneLabel(zone, tr)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="duel-button primary"
            disabled={!canResolve}
            onClick={() => void send({ type: "resolve", to, countered: false })}
          >
            {tr("Conferma risoluzione", "Confirm resolution")}
          </button>
          <button
            type="button"
            className="duel-button"
            disabled={!canResolve}
            onClick={() => void send({ type: "resolve", to, countered: true })}
          >
            {tr("Conferma neutralizzazione", "Confirm countered")}
          </button>
        </div>
      )}
    </section>
  );
}

export function LibraryPanel({
  view,
  tr,
  disabled,
  send,
  selected,
  renderCard,
  move,
  close,
}: {
  view: DuelView;
  tr: Translator;
  disabled: boolean;
  send: Send;
  selected: DuelCard[];
  renderCard?: (card: DuelCard) => ReactNode;
  move?: (cards: string[], to: Destination, shuffle: boolean) => Promise<void>;
  close?: () => void;
}) {
  const [count, setCount] = useState(1);
  const [search, setSearch] = useState("");
  const [to, setTo] = useState<Destination>("hand");
  const [shuffle, setShuffle] = useState(true);
  const visible = view.private_library.filter((card) =>
    card.info.name.toLocaleLowerCase().includes(search.toLocaleLowerCase().trim())
  );

  return (
    <section className="duel-panel">
      <div className="duel-section-head">
        <h2>
          <BookOpen size={18} />
          {tr("Il tuo grimorio", "Your library")}
        </h2>
        {close && (
          <button type="button" className="duel-button" onClick={close} aria-label={tr("Chiudi grimorio", "Close library")}>
            <X size={16} />
          </button>
        )}
      </div>
      <div className="duel-zone-tray">
        <label>
          {tr("Numero di carte", "Card count")}
          <input
            type="number"
            min={1}
            max={250}
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
          />
        </label>
        {(
          [
            ["draw", "Pesca", "Draw"],
            ["look", "Guarda in privato", "Look privately"],
            ["reveal_top", "Rivela a tutti", "Reveal to all"],
            ["mill", "Macina", "Mill"],
          ] as const
        ).map(([type, a, b]) => (
          <button
            key={type}
            type="button"
            className="duel-button"
            disabled={disabled || !Number.isInteger(count) || count < 1 || count > 250}
            onClick={() => {
              if (type === "look") {
                setShuffle(false);
                setSearch("");
              }
              void send({ type, count });
            }}
          >
            {tr(a, b)}
          </button>
        ))}
        <button
          type="button"
          className="duel-button"
          disabled={disabled}
          onClick={() => {
            setShuffle(true);
            setSearch("");
            void send({ type: "search" });
          }}
        >
          {tr("Cerca nel grimorio", "Search library")}
        </button>
        <button type="button" className="duel-button" disabled={disabled} onClick={() => void send({ type: "shuffle" })}>
          {tr("Mescola", "Shuffle")}
        </button>
      </div>
      {view.private_library.length > 0 && (
        <>
          <div className="duel-zone-tray">
            <label>
              {tr("Filtra le carte visibili solo a te", "Filter cards visible only to you")}
              <input value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <label>
              {tr("Destinazione", "Destination")}
              <select value={to} onChange={(e) => setTo(e.target.value as Destination)}>
                {destinations.map((zone) => (
                  <option value={zone} key={zone}>
                    {zoneLabel(zone, tr)}
                  </option>
                ))}
              </select>
            </label>
            <label className="duel-check">
              <input type="checkbox" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} />
              {tr("Mescola dopo lo spostamento", "Shuffle after moving")}
            </label>
            {move && (
              <button
                type="button"
                className="duel-button primary"
                disabled={disabled || !selected.length}
                onClick={() => void move(selected.map((card) => card.id), to, shuffle)}
              >
                {tr("Sposta selezione", "Move selected")}
              </button>
            )}
          </div>
          {renderCard && <div className="duel-card-row duel-library">{visible.map(renderCard)}</div>}
        </>
      )}
    </section>
  );
}

export function TableTools({
  view,
  send,
  disabled,
  tr,
  boardIds,
  onOpenSleeves,
  onOpenShortcuts,
  onSearchLibrary,
  onScry,
  onSurveil,
  onMill,
}: {
  view: DuelView;
  send: Send;
  disabled: boolean;
  tr: Translator;
  boardIds: string[];
  onOpenSleeves?: () => void;
  onOpenShortcuts?: () => void;
  onSearchLibrary?: () => void;
  onScry?: (count: number) => void;
  onSurveil?: (count: number) => void;
  onMill?: (count: number) => void;
}) {
  const [activeTab, setActiveTab] = useState<"dice" | "library" | "combat" | "damage" | "sleeves" | "audio">("dice");
  const [text, setText] = useState("");
  const [target, setTarget] = useState("");
  const [player, setPlayer] = useState("");
  const [commander, setCommander] = useState("");
  const [receiver, setReceiver] = useState("");
  const [amount, setAmount] = useState(1);
  const [life, setLife] = useState(true);

  const cards = [...view.battlefield, ...view.public_zones].filter((card) => card.commander);
  const commanders = new Map(cards.map((card) => [card.id, card.info.name]));
  view.damage.forEach((entry) => commanders.set(entry.commander, entry.commander_name));
  const seats = view.players.filter((seat) => !seat.conceded);
  const receiverId = receiver || view.me;
  const commanderId = commander || commanders.keys().next().value || "";
  const actor = (id: string) => view.players.find((p) => p.id === id)?.name ?? "—";
  const valid = Number.isInteger(amount) && amount > 0 && amount <= 99;
  const boardDisabled = disabled || !boardIds.length;
  const playerId = seats.some((seat) => seat.id === player) ? player : "";
  const targetId = view.battlefield.some((card) => card.id === target) ? target : "";
  const isCombat = view.stage === "playing" && view.phase === "combat";
  const isMyTurn = view.active === view.me;
  const attackDisabled = boardDisabled || (Boolean(playerId) && (!isCombat || !isMyTurn));
  const blockDisabled = boardDisabled || (Boolean(targetId) && (!isCombat || isMyTurn));

  const currentSleeve = resolveSleeve(getActiveSleeveId());

  return (
    <div className="duel-tools" style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
      {/* Category Navigation Bar */}
      <div
        style={{
          display: "flex",
          gap: "0.3rem",
          paddingBottom: "0.4rem",
          borderBottom: "1px solid rgba(255,255,255,0.08)",
          overflowX: "auto",
        }}
      >
        <button
          type="button"
          className={`duel-filter-btn ${activeTab === "dice" ? "active" : ""}`}
          style={{ fontSize: "0.72rem", padding: "0.2rem 0.5rem" }}
          onClick={() => setActiveTab("dice")}
        >
          🎲 {tr("Dadi & Token", "Dice & Tokens")}
        </button>
        <button
          type="button"
          className={`duel-filter-btn ${activeTab === "library" ? "active" : ""}`}
          style={{ fontSize: "0.72rem", padding: "0.2rem 0.5rem" }}
          onClick={() => setActiveTab("library")}
        >
          📚 {tr("Grimorio", "Library")}
        </button>
        <button
          type="button"
          className={`duel-filter-btn ${activeTab === "combat" ? "active" : ""}`}
          style={{ fontSize: "0.72rem", padding: "0.2rem 0.5rem" }}
          onClick={() => setActiveTab("combat")}
        >
          ⚔️ {tr("Permanenti", "Permanents")}
        </button>
        <button
          type="button"
          className={`duel-filter-btn ${activeTab === "damage" ? "active" : ""}`}
          style={{ fontSize: "0.72rem", padding: "0.2rem 0.5rem" }}
          onClick={() => setActiveTab("damage")}
        >
          ❤️ {tr("Danni Comandante", "Commander Dmg")}
        </button>
        <button
          type="button"
          className={`duel-filter-btn ${activeTab === "sleeves" ? "active" : ""}`}
          style={{ fontSize: "0.72rem", padding: "0.2rem 0.5rem" }}
          onClick={() => setActiveTab("sleeves")}
        >
          🎨 {tr("Sleeve", "Sleeves")}
        </button>
        <button
          type="button"
          className={`duel-filter-btn ${activeTab === "audio" ? "active" : ""}`}
          style={{ fontSize: "0.72rem", padding: "0.2rem 0.5rem" }}
          onClick={() => setActiveTab("audio")}
        >
          🎵 {tr("Musica", "Music")}
        </button>
      </div>

      {/* Tab 1: Dice & Tokens */}
      {activeTab === "dice" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
            <button
              type="button"
              className="duel-button primary"
              disabled={disabled}
              onClick={() => void send({ type: "roll", sides: 20 })}
              style={{ fontSize: "0.78rem" }}
            >
              🎲 {tr("Lancia D20", "Roll D20")}
            </button>
            <button
              type="button"
              className="duel-button"
              disabled={disabled}
              onClick={() => void send({ type: "roll", sides: 6 })}
              style={{ fontSize: "0.78rem" }}
            >
              🎲 {tr("Lancia D6", "Roll D6")}
            </button>
            <button
              type="button"
              className="duel-button"
              disabled={disabled}
              onClick={() => void send({ type: "roll", sides: 2 })}
              style={{ fontSize: "0.78rem" }}
            >
              🪙 {tr("Lancia Moneta", "Flip Coin")}
            </button>
          </div>

          <div style={{ padding: "0.6rem", background: "rgba(15,23,42,0.4)", borderRadius: "0.5rem", border: "1px solid rgba(255,255,255,0.06)" }}>
            <div style={{ fontSize: "0.74rem", fontWeight: 700, color: "#f8fafc", marginBottom: "0.4rem" }}>
              ✨ {tr("Generatore Pedine & Segnalini", "Tokens & Counters Generator")}
            </div>
            <div className="duel-fields">
              <label>
                {tr("Nome pedina o segnalino", "Token or counter name")}
                <input maxLength={40} value={text} onChange={(e) => setText(e.target.value)} placeholder="es. Soldato 1/1, Tesoro..." />
              </label>
              <label>
                {tr("Quantità", "Amount")}
                <input type="number" min={1} max={99} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
              </label>
            </div>
            <div className="duel-actions" style={{ marginTop: "0.4rem" }}>
              <button
                type="button"
                className="duel-button primary"
                disabled={disabled || !valid || amount > 20 || !text.trim()}
                onClick={() => void send({ type: "token", name: text, count: amount })}
              >
                {tr("Crea pedine", "Create tokens")}
              </button>
              {([-1, 1] as const).map((sign) => (
                <button
                  key={sign}
                  type="button"
                  className="duel-button"
                  disabled={boardDisabled || !text.trim() || !valid}
                  onClick={() => void send({ type: "counter", cards: boardIds, name: text, delta: amount * sign })}
                >
                  {sign < 0 ? "−" : "+"} {tr("Segnalini sulla selezione", "Counters on selected")}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Library Tools */}
      {activeTab === "library" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
            <button
              type="button"
              className="duel-button primary"
              disabled={disabled}
              onClick={() => onSearchLibrary?.()}
              style={{ fontSize: "0.78rem", display: "flex", alignItems: "center", gap: "0.3rem" }}
            >
              <Search size={14} />
              <span>{tr("Cerca nel Grimorio (Tutor)", "Search Library (Tutor)")}</span>
            </button>
            <button
              type="button"
              className="duel-button"
              disabled={disabled}
              onClick={() => void send({ type: "shuffle" })}
              style={{ fontSize: "0.78rem", display: "flex", alignItems: "center", gap: "0.3rem" }}
            >
              <Shuffle size={14} />
              <span>{tr("Rimescola Grimorio (R)", "Shuffle Library (R)")}</span>
            </button>
          </div>

          <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", padding: "0.4rem 0" }}>
            <span style={{ fontSize: "0.74rem", fontWeight: 700, color: "#94a3b8" }}>{tr("Pesca rapida:", "Quick draw:")}</span>
            {[1, 3, 7].map((n) => (
              <button
                key={n}
                type="button"
                className="duel-button"
                style={{ padding: "0.2rem 0.45rem", fontSize: "0.72rem" }}
                onClick={() => void send({ type: "draw", count: n })}
              >
                +{n}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", padding: "0.4rem 0" }}>
            <span style={{ fontSize: "0.74rem", fontWeight: 700, color: "#38bdf8" }}>{tr("Profetizza:", "Scry:")}</span>
            {[1, 2, 3].map((n) => (
              <button
                key={n}
                type="button"
                className="duel-button"
                style={{ padding: "0.2rem 0.45rem", fontSize: "0.72rem" }}
                onClick={() => onScry?.(n)}
              >
                {n}
              </button>
            ))}
            <span style={{ fontSize: "0.74rem", fontWeight: 700, color: "#a855f7", marginLeft: "0.4rem" }}>{tr("Sorveglia:", "Surveil:")}</span>
            {[1, 2, 3].map((n) => (
              <button
                key={n}
                type="button"
                className="duel-button"
                style={{ padding: "0.2rem 0.45rem", fontSize: "0.72rem" }}
                onClick={() => onSurveil?.(n)}
              >
                {n}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", padding: "0.4rem 0" }}>
            <span style={{ fontSize: "0.74rem", fontWeight: 700, color: "#f87171" }}>{tr("Macina:", "Mill:")}</span>
            {[1, 3, 5].map((n) => (
              <button
                key={n}
                type="button"
                className="duel-button"
                style={{ padding: "0.2rem 0.45rem", fontSize: "0.72rem" }}
                onClick={() => onMill?.(n)}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Tab 3: Permanents & Combat */}
      {activeTab === "combat" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
          <div className="duel-actions">
            <button
              type="button"
              className="duel-button"
              disabled={boardDisabled}
              onClick={() => void send({ type: "tap", cards: boardIds, value: true })}
            >
              Tap
            </button>
            <button
              type="button"
              className="duel-button"
              disabled={boardDisabled}
              onClick={() => void send({ type: "tap", cards: boardIds, value: false })}
            >
              Untap
            </button>
            <button
              type="button"
              className="duel-button"
              disabled={disabled}
              onClick={() => void send({ type: "untap_all" })}
            >
              {tr("Stappa tutto", "Untap all")}
            </button>
            <button
              type="button"
              className="duel-button"
              disabled={boardDisabled}
              onClick={() => void send({ type: "rotate", cards: boardIds })}
            >
              {tr("Ruota", "Rotate")}
            </button>
            <button
              type="button"
              className="duel-button"
              disabled={boardDisabled}
              onClick={() => void send({ type: "arrange", cards: boardIds })}
            >
              {tr("Porta in coda", "Move to end")}
            </button>
          </div>
          <div className="duel-fields">
            <label>
              {tr("Permanente bersaglio", "Target permanent")}
              <select value={targetId} onChange={(e) => setTarget(e.target.value)}>
                <option value="">{tr("Nessuno", "None")}</option>
                {view.battlefield
                  .filter((card) => !boardIds.includes(card.id))
                  .map((card) => (
                    <option key={card.id} value={card.id}>
                      {card.info.name} · {actor(card.controller)}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              {tr("Giocatore bersaglio", "Target player")}
              <select value={playerId} onChange={(e) => setPlayer(e.target.value)}>
                <option value="">{tr("Nessuno", "None")}</option>
                {seats
                  .filter((seat) => seat.id !== view.me)
                  .map((seat) => (
                    <option key={seat.id} value={seat.id}>
                      {seat.name}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <div className="duel-actions">
            <button
              type="button"
              className="duel-button"
              disabled={boardDisabled}
              onClick={() => void send({ type: "attach", cards: boardIds, target: targetId || null })}
            >
              {targetId ? tr("Assegna", "Attach") : tr("Scollega", "Detach")}
            </button>
            <button
              type="button"
              className="duel-button"
              disabled={attackDisabled}
              onClick={() => void send({ type: "attack", cards: boardIds, player: playerId || null })}
            >
              {playerId ? tr("Attacca", "Attack") : tr("Rimuovi attacco", "Clear attack")}
            </button>
            <button
              type="button"
              className="duel-button"
              disabled={blockDisabled}
              onClick={() => void send({ type: "block", cards: boardIds, attacker: targetId || null })}
            >
              {targetId ? tr("Blocca", "Block") : tr("Rimuovi blocco", "Clear block")}
            </button>
            <button
              type="button"
              className="duel-button"
              disabled={boardDisabled || !playerId}
              onClick={() => void send({ type: "give_control", cards: boardIds, player: playerId })}
            >
              {tr("Cedi controllo", "Give control")}
            </button>
          </div>
        </div>
      )}

      {/* Tab 4: Life & Commander Damage */}
      {activeTab === "damage" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
          <div className="duel-fields">
            <label>
              {tr("Quantità", "Amount")}
              <input type="number" min={1} max={99} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
            </label>
            <div className="duel-actions">
              {(["life", "poison"] as const).flatMap((type) =>
                ([-1, 1] as const).map((sign) => (
                  <button
                    type="button"
                    className="duel-button"
                    key={type + sign}
                    disabled={disabled || !valid}
                    onClick={() => void send({ type, delta: sign * amount })}
                  >
                    {sign < 0 ? "−" : "+"} {type === "life" ? tr("Vita", "Life") : tr("Veleno", "Poison")}
                  </button>
                ))
              )}
            </div>
            <label>
              {tr("Comandante", "Commander")}
              <select value={commanderId} onChange={(e) => setCommander(e.target.value)}>
                {!commanders.size && <option value="">{tr("Nessuno disponibile", "None available")}</option>}
                {[...commanders].map(([id, name]) => (
                  <option value={id} key={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tr("Riceve il danno", "Damage recipient")}
              <select value={receiverId} onChange={(e) => setReceiver(e.target.value)}>
                {seats.map((seat) => (
                  <option key={seat.id} value={seat.id}>
                    {seat.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="duel-check">
            <input type="checkbox" checked={life} onChange={(e) => setLife(e.target.checked)} />
            {tr("Aggiorna anche la vita", "Also update life")}
          </label>
          <div className="duel-actions">
            {([-1, 1] as const).map((sign) => (
              <button
                type="button"
                className="duel-button"
                key={sign}
                disabled={disabled || !valid || !commanderId}
                onClick={() =>
                  void send({
                    type: "commander_damage",
                    commander: commanderId,
                    receiver: receiverId,
                    delta: sign * amount,
                    adjust_life: life,
                  })
                }
              >
                {sign < 0 ? tr("Correggi −", "Correct −") : tr("Registra +", "Record +")} {amount}
              </button>
            ))}
          </div>
          <ul className="duel-damage" style={{ maxHeight: "120px", overflowY: "auto", fontSize: "0.72rem" }}>
            {view.damage.map((entry) => (
              <li
                key={entry.commander + entry.receiver}
                style={entry.amount >= 21 ? { color: "#f43f5e", fontWeight: "bold" } : undefined}
              >
                {entry.commander_name} → {actor(entry.receiver)} · <strong>{entry.amount}/21</strong>
                {entry.amount >= 21 && " · ☠️ SCONFITTA (CR 903.10)"}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Tab 5: Sleeves & Customization */}
      {activeTab === "sleeves" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
          <div
            style={{
              padding: "0.6rem",
              borderRadius: "0.5rem",
              background: "rgba(15,23,42,0.4)",
              border: "1px solid rgba(255,255,255,0.08)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div>
              <div style={{ fontSize: "0.82rem", fontWeight: 800, color: "#fbbf24" }}>
                {tr(currentSleeve.name, currentSleeve.nameEn)}
              </div>
              <div style={{ fontSize: "0.68rem", color: "#94a3b8" }}>
                {tr(currentSleeve.description, currentSleeve.descriptionEn)}
              </div>
            </div>
            <button
              type="button"
              className="duel-button primary"
              onClick={() => onOpenSleeves?.()}
              style={{ fontSize: "0.75rem", display: "flex", alignItems: "center", gap: "0.35rem" }}
            >
              <Palette size={14} />
              <span>{tr("Cambia Sleeve...", "Change Sleeve...")}</span>
            </button>
          </div>
        </div>
      )}

      {/* Tab 6: Fantasy Ambient Soundtrack */}
      {activeTab === "audio" && (
        <AudioControlWidget tr={tr} variant="full" />
      )}

      {/* Global Bottom Actions (Shortcuts, Concede, Correction) */}
      <div
        className="duel-actions duel-tools-footer-actions"
        style={{
          borderTop: "1px solid rgba(255,255,255,0.08)",
          paddingTop: "0.5rem",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <button
          type="button"
          className="duel-button"
          onClick={() => onOpenShortcuts?.()}
          style={{ fontSize: "0.74rem", display: "flex", alignItems: "center", gap: "0.3rem" }}
        >
          <Keyboard size={13} color="#38bdf8" />
          <span>{tr("Scorciatoie (F1)", "Shortcuts (F1)")}</span>
        </button>

        <div style={{ display: "flex", gap: "0.35rem" }}>
          <button
            type="button"
            className="duel-button"
            disabled={disabled}
            onClick={() => void send({ type: "correction" })}
            style={{ fontSize: "0.74rem" }}
          >
            ↩️ {tr("Correggi", "Undo")}
          </button>
          <button
            type="button"
            className="duel-button danger"
            disabled={disabled}
            onClick={() => {
              if (window.confirm(tr("Concedere la partita?", "Concede the match?"))) void send({ type: "concede" });
            }}
            style={{ fontSize: "0.74rem" }}
          >
            🏳️ {tr("Concedi", "Concede")}
          </button>
        </div>
      </div>
    </div>
  );
}
