import { useContext, useEffect, useState } from "react";
import { BookmarkPlus, ExternalLink } from "lucide-react";
import { useI18n } from "../i18n";
import { api } from "../services/api";
import type { InventoryItemDetail, ScryfallCard, ScryfallSearchResult } from "../types";
import { cardmarketProductLink, cardRules, legalityRows, marketplaceLinks } from "./cardFactsData";
import { WishlistAction } from "./WishlistEntryModal";

function marketCents(value?: string | null) {
  if (!value?.trim()) return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : null;
}

export function CardFacts({ card, owned, showPrices = false, cacheOnly = false }: { card: ScryfallSearchResult; owned?: InventoryItemDetail; showPrices?: boolean; cacheOnly?: boolean }) {
  const { language, formatPrice } = useI18n();
  const addToWishlist = useContext(WishlistAction);
  const italian = language === "it";
  const [details, setDetails] = useState<ScryfallSearchResult>();
  const [requestedId, setRequestedId] = useState<string>();
  const [placement, setPlacement] = useState<Awaited<ReturnType<typeof api.inventoryPlacement>>>();
  const [placementFailed, setPlacementFailed] = useState(false);
  const [reference, setReference] = useState<{ key: string; prices?: ScryfallCard["prices"]; cardmarket?: string }>();
  const id = card.scryfall_id;
  const hasLegalities = Boolean(Object.keys(card.legalities ?? {}).length);
  useEffect(() => {
    if (cacheOnly || hasLegalities || (!id && (!owned?.set_code || !owned.collector_number))) return;
    let cancelled = false;
    const request = id ? api.scryfallCardDetails(id) : api.scryfallSearch(
      `set:${owned!.set_code} cn:${owned!.collector_number}`, 1, owned!.language, null, null, "prints",
    ).then((cards) => cards.find((entry) => entry.name === card.name && entry.lang === owned!.language));
    request.then((result) => {
      if (!cancelled) setDetails(result);
    }).catch(() => {}).finally(() => {
      if (!cancelled) setRequestedId(id);
    });
    return () => { cancelled = true; };
  }, [cacheOnly, hasLegalities, id, owned?.set_code, owned?.collector_number, owned?.language, card.name]);

  useEffect(() => {
    if (!owned?.id) return;
    let cancelled = false;
    setPlacement(undefined); setPlacementFailed(false);
    api.inventoryPlacement(owned.id).then((value) => {
      if (!cancelled) setPlacement(value);
    }).catch(() => { if (!cancelled) setPlacementFailed(true); });
    return () => { cancelled = true; };
  }, [owned?.id]);

  const resolved = details && (details.scryfall_id === id || (!id && details.name === card.name)) ? {
    ...card,
    ...details,
    purchase_uris: details.purchase_uris ?? card.purchase_uris,
    scryfall_uri: details.scryfall_uri ?? card.scryfall_uri,
    legalities: details.legalities ?? card.legalities,
  } : card;
  const formats = legalityRows(resolved.legalities, italian);
  const rules = cardRules(resolved);
  const finish = owned?.finish ?? (resolved.finishes.includes("nonfoil") ? "nonfoil" : resolved.finishes[0] ?? "nonfoil");
  const suffix = finish === "foil" ? "_foil" : finish === "etched" ? "_etched" : "";
  const localEur = owned?.price_eur ?? (suffix === "_foil" ? resolved.price_eur_foil : suffix === "" ? resolved.price_eur : null);
  const localUsd = owned?.price_usd ?? (suffix === "_foil" ? resolved.price_usd_foil : suffix === "" ? resolved.price_usd : null);
  const referenceKey = `${card.set_code.toLowerCase()}/${card.collector_number}/${card.name.toLowerCase()}`;
  const needPriceReference = Boolean((owned || showPrices) && (localEur == null || localUsd == null));
  const needReference = Boolean(!cacheOnly && resolved.lang && resolved.lang !== "en" && card.set_code && card.collector_number &&
    (needPriceReference || !cardmarketProductLink(resolved.purchase_uris?.cardmarket)));
  useEffect(() => {
    if (!needReference || reference?.key === referenceKey) return;
    let cancelled = false;
    api.scryfallGetCard(card.set_code, card.collector_number, "en").then((printing) => {
      if (cancelled) return;
      const exact = printing.lang === "en" && printing.name.toLowerCase() === card.name.toLowerCase()
        && printing.set.toLowerCase() === card.set_code.toLowerCase() && printing.collector_number === card.collector_number;
      setReference({
        key: referenceKey,
        prices: exact ? printing.prices : undefined,
        cardmarket: exact ? cardmarketProductLink(printing.purchase_uris?.cardmarket) : undefined,
      });
    }).catch(() => { if (!cancelled) setReference({ key: referenceKey }); });
    return () => { cancelled = true; };
  }, [needReference, referenceKey, reference?.key, card.set_code, card.collector_number, card.name]);
  const sameEditionReference = reference?.key === referenceKey ? reference : undefined;
  const waitingForCardmarket = needReference && !sameEditionReference && !cardmarketProductLink(resolved.purchase_uris?.cardmarket);
  const prices = sameEditionReference?.prices;
  const eur = localEur ?? marketCents(prices?.[`eur${suffix}`]);
  const usd = localUsd ?? marketCents(prices?.[`usd${suffix}`]);
  const foilEur = resolved.price_eur_foil ?? marketCents(prices?.eur_foil);
  const usingReference = (localEur == null && eur != null) || (localUsd == null && usd != null)
    || (!owned && suffix !== "_foil" && resolved.price_eur_foil == null && foilEur != null);
  const waitingForPrice = needPriceReference && needReference && reference?.key !== referenceKey;
  const dollar = usd == null ? "" : new Intl.NumberFormat(language, { style: "currency", currency: "USD" }).format(usd / 100);
  return <section className="space-y-2 rounded-xl border border-slate-800 p-3 text-xs">
    {(owned || showPrices) && <div className="rounded-lg bg-slate-950/70 p-2.5 space-y-1">
      <h4 className="font-semibold text-slate-300">{italian ? "Prezzo di mercato per copia" : "Market price per copy"} · {finish}</h4>
      <p className="font-semibold text-emerald-300">{eur != null ? formatPrice(eur) : dollar || (waitingForPrice ? (italian ? "Ricerca quotazione…" : "Looking up price…") : (italian ? "Quotazione non disponibile" : "Price unavailable"))}{eur != null && dollar && ` · ${dollar}`}</p>
      {!owned && suffix !== "_foil" && foilEur != null && <p>Foil · {formatPrice(foilEur)}</p>}
      {usingReference && <p className="text-slate-400">{italian ? "Riferimento EN della stessa edizione" : "English reference for the same edition"}</p>}
      {owned?.purchase_price != null && <p className="text-slate-400">{italian ? "Prezzo d’acquisto registrato" : "Recorded purchase price"} · {(owned.purchase_price / 100).toFixed(2)} {owned.currency}</p>}
    </div>}
    {owned && <div className="space-y-2 rounded-lg bg-slate-950/70 p-2.5">
      <div className="text-slate-300">{owned.quantity}× · {owned.condition} · {owned.finish} · {owned.language.toUpperCase()}</div>
      {placement ? <>
        <p><b>{italian ? "Collezioni" : "Collections"}</b> · {placement.collections.join(", ") || (italian ? "Nessuna" : "None")}</p>
        <div><b>{italian ? "Libreria" : "Storage"}</b>
          <ul className="mt-1 space-y-1 text-slate-300">
            {placement.boxes.map(([name, quantity], index) => <li key={index}>{name} · {quantity}×</li>)}
            {placement.unassigned > 0 && <li>{italian ? "Senza posizione" : "Unassigned"} · {placement.unassigned}×</li>}
          </ul>
        </div>
      </> : <p className="text-slate-400">{placementFailed ? (italian ? "Posizione non disponibile" : "Location unavailable") : (italian ? "Caricamento posizione…" : "Loading location…")}</p>}
    </div>}
    {owned && rules.text && <details>
      <summary className="cursor-pointer font-semibold">{italian ? "Testo della carta" : "Card text"}</summary>
      <p className="mt-2 text-slate-200">{rules.typeLine}</p>
      {rules.englishFallback && <p className="text-slate-400">{italian ? "Testo Oracle in inglese" : "English Oracle text"}</p>}
      <p className="mt-1 whitespace-pre-line text-slate-300">{rules.text}</p>
    </details>}
    <div className="flex flex-wrap gap-2">
      {addToWishlist && resolved.scryfall_id && resolved.is_paper !== false &&
        <button type="button" onClick={() => addToWishlist(resolved)}
          className="inline-flex items-center gap-1 rounded-lg border border-violet-500/40 bg-violet-950/60 px-2.5 py-1.5 font-semibold text-violet-100 hover:bg-violet-900">
          <BookmarkPlus className="h-3.5 w-3.5" />{italian ? "Aggiungi alla wishlist" : "Add to wishlist"}
        </button>}
      {marketplaceLinks(resolved, sameEditionReference?.cardmarket).map(([label, url]) =>
        <button type="button" key={label} onClick={() => void api.openExternalUrl(url)}
          disabled={label === "Cardmarket" && waitingForCardmarket}
          className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 font-semibold hover:bg-slate-700 disabled:opacity-50">
          {label}<ExternalLink className="h-3 w-3" />
        </button>,
      )}
    </div>
    <details open={owned ? true : undefined}>
      <summary className="cursor-pointer font-semibold text-slate-200">{italian ? "Legalità per formato" : "Format legality"}</summary>
      {formats.length ? <dl data-format-grid className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(6.75rem,1fr))] gap-1.5">
        {formats.map(({ format, name, label, color }) => <div key={format} className="flex flex-col items-start justify-between gap-1 rounded-md border border-slate-800 bg-slate-950/60 px-2 py-1.5">
          <dt className="text-[11px] leading-tight text-slate-200">{name}</dt>
          <dd className={`rounded bg-slate-800 px-1.5 text-[10px] font-semibold ${color}`}>{label}</dd>
        </div>)}
      </dl> : <p className="mt-2 text-slate-400">
        {id && requestedId !== id
          ? (italian ? "Caricamento da Scryfall…" : "Loading from Scryfall…")
          : (italian ? "Dati non disponibili per questa carta" : "Data unavailable for this card")}
      </p>}
    </details>
  </section>;
}

export function InventoryCardFacts({ item }: { item: InventoryItemDetail }) {
  const card: ScryfallSearchResult = {
    scryfall_id: item.scryfall_id ?? "", oracle_id: null,
    name: item.card_name, printed_name: item.printed_name, lang: item.language,
    set_code: item.set_code, set_name: item.set_name, collector_number: item.collector_number,
    rarity: item.rarity ?? null, mana_cost: item.mana_cost ?? null, type_line: item.type_line ?? null,
    oracle_text: item.oracle_text, colors: item.colors ?? [], released_at: null,
    image_url: item.image_url ?? null, image_small: item.image_small ?? null, image_art_crop: item.image_art_crop ?? null,
    finishes: [item.finish], price_eur: null, price_eur_foil: null, scryfall_uri: null,
  };
  return <CardFacts key={`${item.id}:${item.printing_id}`} card={card} owned={item} />;
}
