import { useState } from "react";
import { Modal } from "../../../components/Modal";
import { PlaymatFields, SleeveFields, type useTablePlaymat } from "./TablePreferences";
import type * as Nexus from "./nexus/runtime";
import type { Deck } from "../../deckList";
import { duelErrorText } from "./userCopy";

type Props = {
  italian: boolean; options: Nexus.RoomCustomization; runtime: typeof Nexus;
  decks: Deck[]; deckLocked: boolean; playmat: ReturnType<typeof useTablePlaymat>;
  avatar: number; avatarImage?: string; saveAvatar: (id: number, image?: string) => void;
};

export function RoomAppearance(props: Props) {
  const { italian, options, runtime, decks, playmat } = props;
  const tr = (it: string, en: string) => italian ? it : en;
  if (options.kind === "bot") {
    return <Modal isOpen onClose={options.close} title={tr("Mazzo di ", "Deck for ") + options.name}>
      <div className="duel-appearance-fields">
        <label>{tr("Mazzo Commander", "Commander deck")}
          <select data-testid="bot-deck-select" value={options.deckId} onChange={event => options.selectDeck(event.currentTarget.value)}>
            <option value="">{tr("Seleziona un mazzo Commander dalla libreria…", "Select a Commander deck from library…")}</option>
            {decks.map(deck => <option key={deck.id} value={deck.id}>
              {deck.name} · {deck.cards.filter(card => card.commander).map(card => card.name).join(" / ")}
            </option>)}
          </select>
        </label>
        {!options.deckId && <p role="alert">{tr("Mazzo bot mancante: assegna un mazzo Commander valido della tua libreria.", "Bot deck missing: assign a valid Commander deck from your library.")}</p>}
        {options.deckId && !options.report && <p role="status">{tr("Verifica compatibilità delle carte...", "Checking card compatibility…")}</p>}
        {options.report?.valid && <p role="status">{tr("Compatibile con Duelli Commander.", "Compatible with Commander Duels.")}</p>}
        {options.report?.unavailable && <p role="alert">{tr("Verifica non disponibile.", "Deck check unavailable.")}{" "}
          <button type="button" className="duel-button" onClick={options.retry}>{tr("Riprova", "Retry")}</button>
        </p>}
        {!!options.report?.issues.length && <ul role="alert">
          {options.report.issues.map(({ name, quantity, reason }, index) =>
            <li key={index}><strong>{name}{quantity === undefined ? "" : " · ×" + quantity}</strong> · {duelErrorText(reason, italian)}</li>)}
        </ul>}
      </div>
    </Modal>;
  }
  const title = options.kind === "avatar" ? tr("Cambia avatar", "Change avatar")
    : options.kind === "deck" ? tr("Mazzo e sleeve", "Deck and sleeve") : tr("Cambia campo", "Change battlefield");
  return <Modal isOpen onClose={options.close} title={title}>
    {options.kind === "avatar" ? <AvatarFields {...props} />
      : options.kind === "mat" ? <PlaymatFields italian={italian} playmat={playmat} runtime={runtime} slot={0} />
      : <div className="duel-appearance-fields">
        <label>{tr("Mazzo Commander", "Commander deck")}
          <select aria-label={tr("Mazzo Commander", "Commander deck")} value={options.deckId} disabled={options.busy || props.deckLocked}
            onChange={event => options.selectDeck(event.currentTarget.value)}>
            <option value="">{tr("Mazzo di prova · Krenko", "Sample deck · Krenko")}</option>
            {decks.map(deck => <option key={deck.id} value={deck.id}>{deck.name}</option>)}
          </select>
        </label>
        {props.deckLocked && <p>{tr("Per cambiare mazzo, esci e selezionalo prima di rientrare. L’host deve riaprire la stanza.", "To change decks, leave and select one before joining again. The host must reopen the room.")}</p>}
        {options.busy && <p role="status">{tr("Verifica compatibilità delle carte...", "Checking card compatibility…")}</p>}
        {options.error && <p role="alert">{options.error}</p>}
        <SleeveFields italian={italian} runtime={runtime} />
      </div>}
  </Modal>;
}

function AvatarFields({ italian, avatar, avatarImage, runtime, saveAvatar, options }: Props) {
  const [selected, setSelected] = useState(avatar);
  const [image, setImage] = useState(avatarImage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const tr = (it: string, en: string) => italian ? it : en;
  const presets = [[10, tr("Guardiano arcano", "Arcane guardian")], [11, tr("Maga del gelo", "Frost mage")],
    [12, tr("Drago astrale", "Astral dragon")]] as const;
  async function preview(file: File) {
    setBusy(true);
    setError("");
    try {
      setImage(await runtime.preparePlayerAvatar(file));
      setSelected(0);
    } catch {
      setError(tr("Impossibile aprire l’immagine.", "Could not open the image."));
    } finally { setBusy(false); }
  }
  return <div className="duel-appearance-fields">
    {selected === 0 && image ? <img className="duel-avatar-preview" alt={tr("Anteprima avatar", "Avatar preview")} src={image} />
      : <span className="duel-portrait duel-avatar-preview" data-portrait={selected} role="img" aria-label={tr("Anteprima avatar", "Avatar preview")} />}
    <div className="duel-avatar-options">
      {presets.map(([id, name]) => <button key={id} className="duel-button" type="button" aria-pressed={selected === id}
        disabled={busy} onClick={() => setSelected(id)}><span className="duel-portrait" data-portrait={id} />{name}</button>)}
      {image && <button className="duel-button" type="button" aria-pressed={selected === 0} disabled={busy} onClick={() => setSelected(0)}>
        {tr("Immagine personale", "Personal image")}</button>}
    </div>
    <label>{tr("Importa avatar", "Import avatar")}<input type="file" accept="image/*" disabled={busy} onChange={event => {
      const file = event.currentTarget.files?.[0];
      if (file) void preview(file);
      event.currentTarget.value = "";
    }} /></label>
    {error && <p role="alert">{error}</p>}
    <button className="duel-button primary" type="button" disabled={busy} onClick={() => {
      saveAvatar(selected, selected === 0 ? image : undefined);
      options.close();
    }}>{tr("Conferma avatar", "Confirm avatar")}</button>
  </div>;
}
