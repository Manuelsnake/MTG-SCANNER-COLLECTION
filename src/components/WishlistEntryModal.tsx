import { createContext, useRef, useState, type FormEvent } from "react";
import { api } from "../services/api";
import { SUPPORTED_LANGUAGES, type ScryfallSearchResult, type WishlistItem, type WishlistList } from "../types";
import { useI18n } from "../i18n";
import { ChangePrintingModal } from "./ChangePrintingModal";
import { Modal } from "./Modal";

export const WishlistAction = createContext<((card: ScryfallSearchResult) => void) | null>(null);

type EntryProps = {
  lists: WishlistList[];
  onClose: () => void;
  onSaved: () => Promise<void>;
} & ({ card: ScryfallSearchResult; item?: never } | { item: WishlistItem; card?: never });

const control = "w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm";

export function WishlistEntryModal({ card, item, lists, onClose, onSaved }: EntryProps) {
  const { language: uiLanguage } = useI18n();
  const italian = uiLanguage === "it";
  const [printing, setPrinting] = useState(card);
  const [choosing, setChoosing] = useState(false);
  const [listId, setListId] = useState(lists[0]?.id ?? "");
  const [quantity, setQuantity] = useState(item?.desired_quantity ?? 1);
  const [language, setLanguage] = useState(item?.preferred_language ?? card?.lang ?? "en");
  const [finish, setFinish] = useState(item?.preferred_finish ?? card?.finishes?.[0] ?? "nonfoil");
  const [condition, setCondition] = useState(item?.condition_target ?? "NM");
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const title = printing?.printed_name || printing?.name || item?.printed_name || item?.card_name;
  const finishes = printing?.finishes?.length ? printing.finishes : ["nonfoil", "foil", "etched"];

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy.current || !Number.isSafeInteger(quantity) || quantity < 1) return;
    busy.current = true;
    setSaving(true);
    setError("");
    try {
      const preferences = {
        desired_quantity: quantity, preferred_language: language,
        preferred_finish: finish, condition_target: condition, notes: notes.trim() || null,
      };
      if (item) await api.editWishlistItem(item.id, preferences);
      else if (printing) await api.addToWishlist({
        ...preferences, scryfall_id: printing.scryfall_id, oracle_id: printing.oracle_id,
        card_name: printing.name, printed_name: printing.printed_name,
        set_code: printing.set_code, collector_number: printing.collector_number, set_name: printing.set_name,
        rarity: printing.rarity, mana_cost: printing.mana_cost, type_line: printing.type_line,
        image_url: printing.image_url, image_small: printing.image_small,
        estimated_price_eur: finish === "foil" ? printing.price_eur_foil : finish === "nonfoil" ? printing.price_eur : null,
        estimated_price_usd: finish === "foil" ? printing.price_usd_foil : finish === "nonfoil" ? printing.price_usd : null,
      }, listId);
    } catch (failure) {
      setError(String(failure));
      busy.current = false;
      setSaving(false);
      return;
    }
    onClose();
    await onSaved();
  };

  if (choosing && printing) return <ChangePrintingModal isOpen onClose={() => setChoosing(false)}
    cardName={printing.name} oracleId={printing.oracle_id} currentScryfallId={printing.scryfall_id}
    onSelectPrinting={(next) => {
      setPrinting(next);
      setLanguage(next.lang ?? "en");
      if (next.finishes?.length && !next.finishes.includes(finish)) setFinish(next.finishes[0]);
    }} />;

  return <Modal isOpen onClose={() => { if (!busy.current) onClose(); }}
    title={item ? (italian ? "Modifica carta in wishlist" : "Edit wishlist card") : (italian ? "Aggiungi alla wishlist" : "Add to wishlist")}>
    <form onSubmit={save} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><p className="font-semibold">{title}</p><p className="text-xs text-slate-400">
          {printing?.set_name ?? item?.set_name} · {(printing?.set_code ?? item?.set_code)?.toUpperCase()} #{printing?.collector_number ?? item?.collector_number}
        </p></div>
        {printing && <button type="button" onClick={() => setChoosing(true)} className="rounded border border-slate-600 px-2 py-1 text-xs">{italian ? "Cambia edizione" : "Change edition"}</button>}
      </div>
      {!item && <label className="block text-xs text-slate-300">Wishlist
        <select className={control} required value={listId} onChange={(event) => setListId(event.target.value)}>
          {lists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
        </select>
      </label>}
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs text-slate-300">{italian ? "Quantità" : "Quantity"}
          <input className={control} type="number" required min={1} max={9999} value={quantity}
            onChange={(event) => setQuantity(Number(event.target.value))} />
        </label>
        <label className="text-xs text-slate-300">{italian ? "Lingua desiderata" : "Wanted language"}
          <select className={control} value={language} onChange={(event) => setLanguage(event.target.value)}>
            {!SUPPORTED_LANGUAGES.some((entry) => entry.code === language) && <option value={language}>{language}</option>}
            {SUPPORTED_LANGUAGES.map(({ code, nativeName }) => <option key={code} value={code}>{nativeName}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-300">{italian ? "Finitura" : "Finish"}
          <select className={control} value={finish} onChange={(event) => setFinish(event.target.value)}>
            {finishes.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-300">{italian ? "Condizione desiderata" : "Wanted condition"}
          <select className={control} value={condition} onChange={(event) => setCondition(event.target.value)}>
            {["NM", "LP", "MP", "HP", "DMG"].map((value) => <option key={value}>{value}</option>)}
          </select>
        </label>
      </div>
      <label className="block text-xs text-slate-300">{italian ? "Note personali (facoltative)" : "Personal notes (optional)"}
        <textarea className={control} rows={2} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <div className="flex justify-end">
        <button type="submit" disabled={saving || (!item && !listId)} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">
          {saving ? (italian ? "Salvataggio…" : "Saving…") : (italian ? "Salva nella wishlist" : "Save to wishlist")}
        </button>
      </div>
    </form>
  </Modal>;
}
