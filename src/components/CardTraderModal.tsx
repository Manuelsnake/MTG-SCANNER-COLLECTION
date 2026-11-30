import { invoke } from "@tauri-apps/api/core";
import { ArrowUpRight, Check, Package, ShoppingCart } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { api } from "../services/api";
import type { WishlistItem } from "../types";
import { Modal } from "./Modal";
import { CardImage } from "./CardImage";
import type { CardTraderCredentialStatus } from "./CardTraderSettings";

interface Offer {
  product_id: number;
  available: number;
  price: { cents: number; currency: string };
  seller: string;
  zero: boolean;
  language: string;
  condition: string;
  finish: string;
}
interface Quote { item_id: string; offers: Offer[]; error?: string }
interface Result { item_id: string; added: boolean; error?: string }
interface Choice { offer: Offer; quantity: number; zero: boolean }

const button = "rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold hover:bg-slate-700 disabled:opacity-50";
const money = (offer: Offer) => `${(offer.price.cents / 100).toFixed(2)} ${offer.price.currency}`;

export function CardTraderModal({ items, onClose, onOpenSettings }: {
  items: WishlistItem[];
  onClose: () => void;
  onOpenSettings: () => void;
}) {
  const { language } = useI18n();
  const tr = (it: string, en: string) => language === "it" ? it : en;
  const [credential, setCredential] = useState<CardTraderCredentialStatus>();
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [results, setResults] = useState<Result[]>();
  const [fallback, setFallback] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const fallbackText = items.map((item) => `${item.desired_quantity} ${item.card_name}`).join("\n");
  const chosen = Object.entries(choices).filter(([, choice]) => Number.isInteger(choice.quantity) && choice.quantity > 0);

  useEffect(() => {
    let active = true;
    void invoke<CardTraderCredentialStatus>("cardtrader_credential_status")
      .then((value) => { if (active) setCredential(value); })
      .catch((failure) => { if (active) setError(String(failure)); });
    return () => { active = false; };
  }, []);

  const run = async (action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try { await action(); }
    catch (failure) { setError(String(failure)); }
    finally { busy.current = false; setPending(false); }
  };

  return <Modal isOpen title={tr("CardTrader · Offerte e carrello", "CardTrader · Offers and cart")} maxWidth="max-w-5xl"
    onClose={() => { if (!busy.current) onClose(); }}>
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
        <p className="text-sm text-slate-300">
          {tr("Confronta le offerte, scegli le copie e conferma il carrello. Il pagamento si completa sul sito.", "Compare offers, choose quantities and confirm the cart. Complete payment on the website.")}
        </p>
        <button className={button} type="button" disabled={pending || !credential?.configured || items.length > 30}
          onClick={() => void run(async () => {
          setChoices({});
          setResults(undefined);
          setQuotes([]);
          setQuotes(await invoke<Quote[]>("cardtrader_quotes", { itemIds: items.map((item) => item.id) }));
        })}>
          {pending ? tr("Operazione in corso…", "Working…") : tr("Cerca offerte", "Find offers")}
        </button>
        {items.length > 30 && <p className="basis-full text-xs text-amber-300">{tr("Cerca fino a 30 voci per volta.", "Search up to 30 wishlist entries at a time.")}</p>}
        {credential?.configured !== true && <button type="button" className={button} onClick={onOpenSettings}>
          {tr("Configura CardTrader nelle Impostazioni", "Set up CardTrader in Settings")}
        </button>}
      </div>
      {error && <p role="alert" className="rounded bg-rose-950 p-2 text-sm text-rose-200">{error}</p>}
      <div className="space-y-2">
        {items.map((item) => {
          const quote = quotes.find((entry) => entry.item_id === item.id);
          const choice = choices[item.id];
          const result = results?.find((entry) => entry.item_id === item.id);
          const max = choice ? Math.min(item.desired_quantity, choice.offer.available) : 0;
          const name = item.printed_name || item.card_name;
          const offers = [...(quote?.offers ?? [])].sort((a, b) =>
            a.price.currency.localeCompare(b.price.currency) || a.price.cents - b.price.cents || b.available - a.available);
          return <article key={item.id} className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/80 p-3">
            <header className="flex items-center gap-3">
              <CardImage scryfallId={item.scryfall_id} remoteUrl={item.image_small || item.image_url} size="small"
                alt={name} className="h-20 w-[3.6rem] shrink-0 border border-slate-700" />
              <div className="min-w-0">
                <h3 className="text-base font-semibold">{name}</h3>
                <p className="text-sm text-slate-300">{item.set_name} · {item.set_code.toUpperCase()} #{item.collector_number}</p>
                <p className="text-xs text-slate-400">{item.desired_quantity}× · {item.preferred_language.toUpperCase()} · {item.preferred_finish} · {item.condition_target}</p>
              </div>
              {quote && !quote.error && <span className="ml-auto shrink-0 text-xs text-slate-400">{offers.length} {tr("offerte", "offers")}</span>}
            </header>
            {quote?.error && <p className="text-xs text-amber-300">{quote.error}</p>}
            {quote && !quote.error && !offers.length && <p className="text-xs text-slate-400">
              {tr("Nessuna offerta corrispondente su CardTrader.", "No matching offers on CardTrader.")}
            </p>}
            {!!offers.length && <div role="group" aria-label={tr("Offerte per", "Offers for") + " " + name}
              className="grid max-h-60 gap-1 overflow-y-auto overscroll-contain rounded-lg border border-slate-800 p-1.5">
              {offers.map((offer) => {
                const selected = choice?.offer.product_id === offer.product_id;
                return <button key={offer.product_id} type="button" aria-pressed={selected} disabled={pending || !!results}
                  onClick={() => setChoices((previous) => {
                    const next = { ...previous };
                    if (selected) delete next[item.id];
                    else next[item.id] = { offer, quantity: Math.min(offer.available, item.desired_quantity), zero: false };
                    return next;
                  })}
                  className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md border px-2.5 py-2 text-left text-sm sm:flex-nowrap ${selected
                    ? "border-violet-400 bg-violet-950/80" : "border-transparent bg-slate-900 hover:border-slate-600"}`}>
                  <span className="flex min-w-0 items-center gap-2"><span className="w-4 shrink-0">{selected && <Check className="h-4 w-4 text-violet-300" />}</span>
                    <span className="truncate font-semibold" title={offer.seller}>{offer.seller}</span>
                  </span>
                  <span className="text-xs text-slate-400">{offer.language.toUpperCase()} · {offer.finish} · {offer.condition}</span>
                  <span className={`rounded px-1.5 py-0.5 text-xs ${offer.zero ? "bg-cyan-950 text-cyan-200" : "bg-slate-800 text-slate-300"}`}>
                    {offer.zero ? "CardTrader Zero" : tr("Venditore diretto", "Direct seller")}
                  </span>
                  <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-slate-300">
                    {offer.available} {tr("disp.", "avail.")} <strong className="text-sm text-emerald-300">{money(offer)}</strong>
                  </span>
                </button>;
              })}
            </div>}
            {choice && <div className="flex flex-wrap items-end gap-3 border-t border-slate-800 pt-2">
              <label className="text-xs">{tr("Copie", "Copies")}
                <input disabled={pending || !!results} type="number" min={1} max={max} value={choice.quantity}
                  onChange={(event) => setChoices({ ...choices, [item.id]: {
                    ...choice, quantity: Math.max(0, Math.min(max, Math.trunc(Number(event.target.value)))),
                  } })}
                  className="mt-1 block w-20 rounded-lg border border-slate-700 bg-slate-900 p-2" />
              </label>
              {choice.offer.zero && <label className="flex items-center gap-2 py-2 text-sm text-cyan-200">
                <input type="checkbox" disabled={pending || !!results} checked={choice.zero} onChange={(event) => setChoices({
                  ...choices, [item.id]: { ...choice, zero: event.target.checked },
                })} /> {tr("Usa CardTrader Zero", "Use CardTrader Zero")}
              </label>}
              <span className="ml-auto pb-2 text-xs text-slate-300"><Package className="mr-1 inline h-4 w-4" />
                {money({ ...choice.offer, price: { ...choice.offer.price, cents: choice.offer.price.cents * choice.quantity } })}
              </span>
            </div>}
            {result && <p className={`text-sm ${result.added ? "text-emerald-300" : "text-amber-300"}`}>{result.added
              ? tr("Aggiunta al carrello", "Added to cart") : result.error}</p>}
          </article>;
        })}
      </div>
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={pending || !chosen.length || !!results} onClick={() => void run(async () => {
          setResults(await invoke<Result[]>("cardtrader_add_to_cart", {
            selections: chosen.map(([item_id, { offer, quantity, zero }]) => ({
              item_id, product_id: offer.product_id, quantity, zero, cents: offer.price.cents, currency: offer.price.currency,
            })),
          }));
        })}><ShoppingCart className="mr-1 inline h-4 w-4" /> {tr("Conferma e aggiungi al carrello", "Confirm and add to cart")} ({chosen.length})</button>
        <button type="button" className={button} onClick={() => void run(() => api.openExternalUrl("https://www.cardtrader.com/en-EU/cart/edit"))}>
          {tr("Apri carrello sul sito", "Open cart on website")} <ArrowUpRight className="inline h-4 w-4" />
        </button>
        <button type="button" className={button} onClick={() => setFallback(!fallback)}>Importa sul sito senza token</button>
      </div>
      {fallback && <div className="space-y-2 rounded-lg border border-slate-700 p-3">
        <p className="text-xs text-slate-300">Copia queste righe in Wishlist → Paste Text sul sito. Controlla edizione, lingua, condizione e finitura usando le specifiche sopra.</p>
        <textarea aria-label="Lista da copiare su CardTrader" readOnly onFocus={(event) => event.currentTarget.select()}
          value={fallbackText} rows={Math.min(items.length + 1, 10)} className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 font-mono text-xs" />
        <button type="button" className={button} onClick={() => void api.openExternalUrl("https://www.cardtrader.com/en/wishlists/new")}>Apri wishlist CardTrader</button>
      </div>}
    </div>
  </Modal>;
}
