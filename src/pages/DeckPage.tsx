import { WorkspaceHeading } from "../components/WorkspaceHeading";
import { CardImage } from "../components/CardImage";
import { ChangePrintingModal } from "../components/ChangePrintingModal";
import { Modal } from "../components/Modal";
import { CardFacts } from "../components/CardFacts";
import { cardFaces, cardRules, needsPrintedRules } from "../components/cardFactsData";
import { comboLines, comboPieceState } from "./comboDetails";
import { ArrowLeft, BarChart2, Crown, Layers, PanelRight, PanelRightClose, PlusCircle, Printer, Search, Settings2, Trash2, X } from "lucide-react";
import { DeckPrintStudio } from "../components/decks/DeckPrintStudio";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { collectionTools, type ComboPage, type GameChangers } from "../services/collectionTools";
import { api } from "../services/api";
import { formatRateLimitNotice, isScryfallRateLimitError } from "../utils/scryfallRateLimit";
import type { InventoryItemDetail, ScryfallSearchResult } from "../types";
import { addDeckEntry, chooseDeckCommander, deckCoverEntry, deckDisplayPrinting, deckGroup, deckLanguages, deckOwnership, deckPrice, deckStacks, deckTypes, estimateBracket, exportDeckList, parseDeckList, swapDeckPrinting, type Deck, type DeckEntry, type DeckGrouping } from "./deckList";
import { cardFormatLabels, checkDeckFormat, deckFormatLabel, deckFormats, deckRulesMaxAge } from "./deckFormat";
import { deckCardTable, downloadCardFile, readDeckCsv } from "./collectionCsv";
import { DuelsDeckCheck } from "./duels/xmage/DuelsDeckCheck";
import { DeckColumnPreview } from "./DeckColumnPreview";
import "./DeckColumns.css";

const button = "inline-flex items-center justify-center gap-2 rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-sm font-medium transition-colors hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-indigo-400 disabled:opacity-40";
const input = "min-w-0 rounded-lg bg-slate-950 border border-slate-700 p-2 text-sm";
const primaryButton = button.replace("bg-slate-800", "bg-indigo-600").replace("hover:bg-slate-700", "hover:bg-indigo-500");
function DeckImage({ card, name, className, small = false }: { card?: ScryfallSearchResult; name: string; className: string; small?: boolean }) {
  const element = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = element.current;
    if (!node) return;
    if (!("IntersectionObserver" in window)) { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: "300px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <div ref={element} className={`shrink-0 overflow-hidden rounded-lg bg-slate-800 ${className}`} style={{ aspectRatio: "63 / 88", ...(small ? { width: 40, height: 56 } : {}) }}>{visible ? <CardImage scryfallId={card?.scryfall_id}
    remoteUrl={small ? card?.image_small || card?.image_url : card?.image_url || card?.image_small}
    size={small ? "small" : "normal"} alt={name} className="w-full h-full" />
    : <div aria-hidden className="h-full w-full animate-pulse rounded bg-slate-700" />}</div>;
}
export function DeckPage({
  inventory,
  initialDeckId,
  onAnalyzeInGrimorio,
}: {
  inventory: InventoryItemDetail[];
  initialDeckId?: string | null;
  onAnalyzeInGrimorio?: (deck: Deck) => void;
}) {
  const [viewing, setViewing] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<"add" | "analysis" | "options">("add");
  const [printStudioOpen, setPrintStudioOpen] = useState(false);
  const [newDeck, setNewDeck] = useState<{ name: string; format: string }>();
  const [rulesData, setRulesData] = useState<{ key: string; cards: ScryfallSearchResult[]; updated: number }>();
  const [rulesLoading, setRulesLoading] = useState(false);
  const [rulesError, setRulesError] = useState(false);
  const [rulesRetry, setRulesRetry] = useState(0);
  const [layout, setLayout] = useState<"grid" | "stack" | "list">("grid");
  const [grouping, setGrouping] = useState<DeckGrouping>("type");
  const [localQuery, setLocalQuery] = useState("");
  const [filterColor, setFilterColor] = useState("");
  const [filterType, setFilterType] = useState("");
  const [filterMana, setFilterMana] = useState("");
  const [filterOwned, setFilterOwned] = useState("");
  const [ownedImages, setOwnedImages] = useState(() => localStorage.getItem("manateca:deck-owned-images") === "1");
  const [printingIndex, setPrintingIndex] = useState<number | null>(null);
  const [addQuantity, setAddQuantity] = useState(1);
  const [inventoryPickerOpen, setInventoryPickerOpen] = useState(false);
  const [inventoryPickerQuery, setInventoryPickerQuery] = useState("");
  const [inventoryPickerPage, setInventoryPickerPage] = useState(0);
  const inventoryChoices = useMemo(() => {
    if (!inventoryPickerOpen) return [];
    const term = inventoryPickerQuery.trim().toLowerCase();
    return term ? inventory.filter((item) => [item.card_name, item.printed_name, item.set_code]
      .some((value) => value?.toLowerCase().includes(term))) : inventory;
  }, [inventory, inventoryPickerOpen, inventoryPickerQuery]);
  const inventoryChoicePage = Math.min(inventoryPickerPage, Math.max(0, Math.ceil(inventoryChoices.length / 48) - 1));
  const [metadata, setMetadata] = useState<ScryfallSearchResult[]>([]);
  const [preview, setPreview] = useState<ScryfallSearchResult | null>(null);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [commanderPicker, setCommanderPicker] = useState<"primary" | "partner" | null>(null);
  const [commanderQuery, setCommanderQuery] = useState("");
  const [stackSize, setStackSize] = useState(12);
  const [cardSize, setCardSize] = useState(184);
  const [hoverCard, setHoverCard] = useState<{ card: ScryfallSearchResult; x: number; y: number } | null>(null);
  const [columnHover, setColumnHover] = useState<{ index: number; anchor: HTMLButtonElement } | null>(null);
  const [decks, setDecks] = useState<Deck[]>([]);
  const [deck, setDeck] = useState<Deck>({ id: crypto.randomUUID(), name: "", cards: [] });
  const [deckPendingDelete, setDeckPendingDelete] = useState<Deck | null>(null);
  const [deletingDeck, setDeletingDeck] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const rulesKey = JSON.stringify([...new Set(deck.cards.map(({ name, oracle_id, scryfall_id }) =>
    JSON.stringify({ name, oracle_id, scryfall_id })))].sort());
  const rulesFresh = rulesData?.key === rulesKey && Date.now() - rulesData.updated < deckRulesMaxAge;
  const formatSupported = Boolean(deck.format && Object.prototype.hasOwnProperty.call(deckFormats, deck.format));
  useEffect(() => {
    if (!rulesData) return;
    const timer = window.setTimeout(() => setRulesData(undefined),
      Math.max(0, rulesData.updated + deckRulesMaxAge - Date.now()));
    return () => window.clearTimeout(timer);
  }, [rulesData]);
  useEffect(() => {
    if (!viewing || !formatSupported || rulesKey === "[]" || rulesFresh) return;
    let cancelled = false;
    setRulesLoading(true);
    setRulesError(false);
    const timer = window.setTimeout(() => {
      const cards = (JSON.parse(rulesKey) as string[]).map(value => ({
        ...JSON.parse(value), quantity: 1, commander: false,
      })) as DeckEntry[];
      void collectionTools.deckFormatCards(cards).then(result => {
        if (!cancelled) setRulesData({ key: rulesKey, cards: result, updated: Date.now() });
      }).catch(() => {
        if (!cancelled) setRulesError(true);
      }).finally(() => {
        if (!cancelled) setRulesLoading(false);
      });
    }, 650);
    return () => { cancelled = true; window.clearTimeout(timer); setRulesLoading(false); };
  }, [viewing, formatSupported, rulesKey, rulesFresh, rulesRetry]);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ScryfallSearchResult[]>([]);
  const [list, setList] = useState("");
  const [changers, setChangers] = useState<GameChangers>();
  const [combos, setCombos] = useState<ComboPage>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [loadingDecks, setLoadingDecks] = useState(true);
  const [deckLoadFailed, setDeckLoadFailed] = useState(false);
  const [loadingPrintings, setLoadingPrintings] = useState(false);
  const displayLanguage = deck.display_language || "en";
  const attemptedMetadata = useRef(new Set<string>());
  const saves = useRef(Promise.resolve());
  const savedDecks = useRef(new Map<string, string>());
  const comboCache = useRef(new Map<string, ComboPage>());
  const comboRevision = useRef(0);
  useEffect(() => {
    setPreviewError(""); setPreviewLoading(false);
    if (!preview || !needsPrintedRules(preview)) return;
    let cancelled = false;
    setPreviewLoading(true);
    api.scryfallCardDetails(preview.scryfall_id).then((card) => {
      if (cancelled) return;
      setPreview((current) => current?.scryfall_id === card.scryfall_id ? { ...current, ...card } : current);
      setMetadata((previous) => [card, ...previous.filter((entry) => entry.scryfall_id !== card.scryfall_id)]);
    }).catch(() => { if (!cancelled) setPreviewError("Testo della stampa non recuperabile. Puoi riprovare riaprendo la carta quando sei online."); })
      .finally(() => { if (!cancelled) setPreviewLoading(false); });
    return () => { cancelled = true; };
  }, [preview?.scryfall_id]);
  const refresh = () => collectionTools.listDecks().then(setDecks);
  const handledInitialDeck = useRef<string | null>(null);
  useEffect(() => {
    void refresh().catch((e) => { setDeckLoadFailed(true); setMessage(String(e)); }).finally(() => setLoadingDecks(false));
  }, []);
  useEffect(() => {
    if (!initialDeckId || handledInitialDeck.current === initialDeckId || loadingDecks) return;
    const target = decks.find((item) => item.id === initialDeckId);
    if (target) {
      handledInitialDeck.current = initialDeckId;
      openDeck(target);
    }
  }, [initialDeckId, decks, loadingDecks]);
  useEffect(() => { comboRevision.current++; setCombos(undefined); }, [deck.cards]);
  const entries = useMemo(() => [...decks.flatMap((d) => d.cards), ...deck.cards], [decks, deck.cards]);
  const names = useMemo(() => [...new Set(entries.map((c) => c.name))], [entries]);
  const ownedPrintings = useMemo(() => new Set(inventory.filter((item) => item.quantity > 0)
    .flatMap((item) => item.scryfall_id ? [item.scryfall_id] : [])), [inventory]);
  const ownedByName = useMemo(() => new Map(inventory.filter((item) => item.quantity > 0 && item.scryfall_id)
    .map((item) => [item.card_name.toLowerCase(), item.scryfall_id!])), [inventory]);
  const printingIds = useMemo(() => [...new Set(entries.flatMap((entry) => {
    const id = entry.scryfall_id ?? (ownedImages ? ownedByName.get(entry.name.toLowerCase()) : undefined);
    return id ? [id] : [];
  }))], [entries, ownedImages, ownedByName]);
  const priorityNames = useMemo(() => new Set(viewing ? deck.cards.map((card) => card.name) :
    decks.flatMap((item) => deckCoverEntry(item)?.name ?? [])),
  [decks, deck.cards, viewing]);
  const metadataKey = JSON.stringify([names, printingIds, [...priorityNames], displayLanguage]);
  useEffect(() => {
    let cancelled = false;
    setLoadingPrintings(names.length > 0);
    if (names.length) void (async () => {
      const pages = await Promise.all(Array.from({ length: Math.ceil(Math.max(names.length, printingIds.length) / 500) }, (_, index) =>
        collectionTools.deckCachedCards(names.slice(index * 500, (index + 1) * 500), printingIds.slice(index * 500, (index + 1) * 500), displayLanguage)));
      if (cancelled) return;
      const cached = pages.flat();
      setMetadata((previous) => [...new Map([...previous, ...cached].map((card) => [card.scryfall_id, card])).values()]);
      const withImages = new Set(cached.filter((card) => (card.image_small || card.image_url) && card.lang === displayLanguage)
        .flatMap((card) => [card.name, card.printed_name ?? ""].map((name) => name.toLowerCase())));
      for (const name of priorityNames) {
        if (cancelled || !navigator.onLine) break;
        const nameKey = name.trim().toLowerCase();
        const key = `${displayLanguage}:${nameKey}`;
        if (withImages.has(nameKey) || attemptedMetadata.current.has(key)) continue;
        attemptedMetadata.current.add(key);
        try {
          const cachedIdentity = cached.find((card) => card.name.toLowerCase() === nameKey || card.printed_name?.toLowerCase() === nameKey);
          const card = await collectionTools.deckFetchCard(cachedIdentity?.name ?? name, undefined, displayLanguage);
          if (!cancelled) setMetadata((previous) => [card, ...previous]);
        } catch (error) {
          console.warn("ManaTeca · dati carta non disponibili", name, error);
          if (isScryfallRateLimitError(error)) {
            attemptedMetadata.current.delete(key);
            if (!cancelled) setMessage(formatRateLimitNotice(error, true));
            break;
          }
          if (!/not.?found|non disponibile|404/i.test(String(error))) {
            attemptedMetadata.current.delete(key);
            break;
          }
        } finally {
          if (cancelled) attemptedMetadata.current.delete(key);
        }
      }
      for (const id of printingIds) {
        if (cancelled || !navigator.onLine) break;
        if (cached.some((card) => card.scryfall_id === id) || attemptedMetadata.current.has(id)) continue;
        const entry = entries.find((card) => card.scryfall_id === id || ownedByName.get(card.name.toLowerCase()) === id);
        if (!entry) continue;
        attemptedMetadata.current.add(id);
        try {
          const card = await collectionTools.deckFetchCard(entry.name, id);
          if (!cancelled) setMetadata((previous) => [card, ...previous]);
        } catch (error) {
          attemptedMetadata.current.delete(id);
          console.warn("ManaTeca · stampa non disponibile", error);
          if (isScryfallRateLimitError(error)) {
            if (!cancelled) setMessage(formatRateLimitNotice(error, true));
            break;
          }
        }
      }
    })().catch((e) => { if (!cancelled) setMessage(String(e)); }).finally(() => {
      if (!cancelled) setLoadingPrintings(false);
    });
    return () => { cancelled = true; };
  }, [metadataKey]);
  const knownCards = useMemo(() => [...metadata, ...results], [metadata, results]);
  const findCard = (name: string) => {
    const matches = knownCards.filter((card) => card.name.toLowerCase() === name.toLowerCase() || card.printed_name?.toLowerCase() === name.toLowerCase());
    return matches.find((card) => card.lang === "en") ?? matches[0];
  };
  const printingFor = (entry: DeckEntry) => {
    const preferred = entry.scryfall_id ?? (ownedImages ? ownedByName.get(entry.name.toLowerCase()) : undefined);
    const printing = preferred && knownCards.find((card) => card.scryfall_id === preferred);
    if (printing) return printing;
    return entry.scryfall_id ? undefined : findCard(entry.name);
  };
  const displayFor = (entry: DeckEntry) => deckDisplayPrinting(entry, knownCards, displayLanguage,
    printingFor(entry) ?? findCard(entry.name));
  const add = (card: DeckEntry) => setDeck((old) => ({ ...old, cards: addDeckEntry(old.cards, card) }));
  const ownership = deckOwnership(deck.cards, inventory);
  const search = async () => {
    setBusy(true); setMessage("");
    try { setResults(await api.scryfallSearch(query, 1, "any")); } catch (e) { setMessage(String(e)); }
    finally { setBusy(false); }
  };
  const persist = (snapshot: Deck) => {
    const content = JSON.stringify(snapshot);
    const operation = saves.current.then(async () => {
      if (savedDecks.current.get(snapshot.id) === content) return;
      const saved = await collectionTools.saveDeck(snapshot);
      savedDecks.current.set(snapshot.id, content);
      setDecks((previous) => [saved, ...previous.filter((item) => item.id !== saved.id)]);
      if (localStorage.getItem("manateca:deck-draft") === content) localStorage.removeItem("manateca:deck-draft");
    });
    saves.current = operation.catch(() => {});
    return operation;
  };
  const latestDeckRef = useRef(deck);
  const viewingRef = useRef(viewing);
  latestDeckRef.current = deck;
  viewingRef.current = viewing;
  useEffect(() => {
    if (!viewing || !deck.name.trim() || savedDecks.current.get(deck.id) === JSON.stringify(deck)) return;
    localStorage.setItem("manateca:deck-draft", JSON.stringify(deck));
    const timeout = window.setTimeout(() => void persist(deck).catch((error) => setMessage(`Salvataggio automatico: ${error}`)), 650);
    return () => window.clearTimeout(timeout);
  }, [viewing, deck]);
  useEffect(() => () => {
    if (!viewingRef.current) return;
    const snapshot = latestDeckRef.current;
    const content = JSON.stringify(snapshot);
    if (savedDecks.current.get(snapshot.id) === content) return;
    try { localStorage.setItem("manateca:deck-draft", content); } catch { /* ignore */ }
    if (snapshot.name.trim()) {
      void collectionTools.saveDeck(snapshot).then(() => {
        try {
          if (localStorage.getItem("manateca:deck-draft") === content) {
            localStorage.removeItem("manateca:deck-draft");
          }
        } catch { /* ignore */ }
      }).catch(() => { /* Keep draft in localStorage if save fails during unmount */ });
    }
  }, []);
  const save = async () => {
    setBusy(true); setMessage("");
    try { await persist(deck); setMessage("Mazzo salvato."); }
    catch (e) { setMessage(String(e)); } finally { setBusy(false); }
  };
  const runCombos = async (offset = 0) => {
    const revision = comboRevision.current;
    setBusy(true); setMessage("");
    try {
      const cards = deck.cards.filter((entry) => !entry.companion && !entry.sideboard);
      const key = JSON.stringify(cards.map(({ name, quantity, commander }) => [name, quantity, commander]).sort());
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
      const cacheKey = `${Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("")}:${offset}`;
      let page = comboCache.current.get(cacheKey);
      if (!page) {
        if (!navigator.onLine) throw new Error("Commander Spellbook richiede una connessione.");
        page = await collectionTools.combos(cards, offset);
        comboCache.current.set(cacheKey, page);
      }
      if (revision !== comboRevision.current) return;
      setCombos((old) => offset && old ? { included: [...old.included, ...page.included], almost: [...old.almost, ...page.almost], has_more: page.has_more } : page);
      for (const name of new Set([...page.included, ...page.almost].flatMap((combo) => combo.cards))) {
        if (revision !== comboRevision.current) break;
        if (findCard(name)) continue;
        try {
          const cached = await collectionTools.deckCachedCards([name]);
          const card = cached[0] ?? (navigator.onLine ? await collectionTools.deckFetchCard(name) : null);
          if (card) setMetadata((previous) => [card, ...previous]);
        } catch { /* Keep the combo readable when an image cannot be loaded. */ }
      }
    } catch (e) { setMessage(String(e)); } finally { setBusy(false); }
  };
  const estimate = changers && estimateBracket(deck.cards, changers.cards);
  const readDraft = () => {
    try {
      const draft = localStorage.getItem("manateca:deck-draft");
      return draft ? JSON.parse(draft) as Deck : null;
    } catch { return null; }
  };
  const openDeck = (item: Deck) => {
    savedDecks.current.set(item.id, JSON.stringify(item));
    const recovered = readDraft();
    setDeck(recovered?.id === item.id ? recovered : item);
    setLocalQuery(""); setFilterColor(""); setFilterType(""); setFilterMana(""); setFilterOwned("");
    setPrintingIndex(null);
    setPreview(null); setPreviewIndex(null); setHoverCard(null);
    setViewing(true);
  };
  const leaveDeck = async (next?: Deck) => {
    try {
      if (deck.name.trim()) await persist(deck);
      else if (deck.cards.length && !window.confirm("Uscire dal mazzo senza nome?")) return;
      if (next) openDeck(next);
      else setViewing(false);
    } catch (error) { setMessage(String(error)); }
  };
  const importDeckFile = async (file?: File, createNew = false) => {
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new Error("File superiore a 2 MB.");
      const content = await file.text();
      const parsed = /\.txt$/i.test(file.name) ? parseDeckList(content) : readDeckCsv(content);
      if (parsed.errors.length) throw new Error(parsed.errors.slice(0, 6).join(" · "));
      if (!createNew && deck.cards.length + parsed.cards.length > 500) throw new Error("Massimo 500 righe per un mazzo.");
      const quantity = parsed.cards.reduce((total, card) => total + card.quantity, 0);
      const name = file.name.replace(/\.[^.]+$/, "").trim().slice(0, 120) || "Mazzo importato";
      if (!window.confirm(createNew ? `Creare il mazzo «${name}» con ${quantity} carte?` : `Aggiungere ${quantity} carte al mazzo?`)) return;
      if (createNew) {
        setDeck({ id: crypto.randomUUID(), name, cards: parsed.cards,
          format: parsed.cards.some((card) => card.commander) ? "commander" : undefined });
        setViewing(true);
      } else {
        setDeck((previous) => ({ ...previous, cards: [...previous.cards, ...parsed.cards] }));
      }
      setMessage(`Importate ${quantity} carte.`);
    } catch (error) { setMessage(String(error)); }
  };
  const editEntry = (index: number, update: (entry: DeckEntry) => DeckEntry) => {
    setDeck((old) => ({ ...old, cards: old.cards.map((entry, i) => i === index ? update(entry) : entry) }));
  };
  const groups = new Map<string, number[]>();
  deck.cards.forEach((entry, index) => {
    const card = displayFor(entry) ?? findCard(entry.name);
    const query = localQuery.trim().toLowerCase();
    if (query && ![entry.name, card?.printed_name, card?.type_line, card?.oracle_text].some((field) => field?.toLowerCase().includes(query))) return;
    if (filterColor && !(filterColor === "C" ? card?.colors.length === 0 : card?.colors.includes(filterColor))) return;
    if (filterType && !card?.type_line?.includes(filterType)) return;
    if (filterMana && (card?.cmc == null || Math.min(7, Math.floor(card.cmc)) !== Number(filterMana))) return;
    if (filterOwned === "owned" && ownership[index].missing > 0) return;
    if (filterOwned === "missing" && ownership[index].missing === 0) return;
    const key = deckGroup(entry, card, grouping);
    groups.set(key, [...(groups.get(key) || []), index]);
  });
  const { total: totalPrice, unpriced } = deckPrice(deck.cards, printingFor);
  const manaCurve = Array.from({ length: 8 }, (_, mana) => deck.cards.reduce((total, entry) => {
    const value = findCard(entry.name)?.cmc;
    return total + (value != null && Math.min(7, Math.floor(value)) === mana ? entry.quantity : 0);
  }, 0));
  const colorCounts = ["W", "U", "B", "R", "G"].map((color) => ({
    color, count: deck.cards.reduce((total, entry) =>
      total + (findCard(entry.name)?.colors.includes(color) ? entry.quantity : 0), 0),
  }));
  const commander = deck.cards.find((entry) => entry.commander);
  const commanderCard = commander && printingFor(commander);
  const chooseCommander = (index: number) => {
    setDeck((previous) => ({ ...previous, format: "commander", cards: chooseDeckCommander(previous.cards, index, commanderPicker === "partner") }));
    setCommanderPicker(null); setCommanderQuery("");
  };
  const openCommanderPicker = (partner = false) => { setCommanderPicker(partner ? "partner" : "primary"); setCommanderQuery(""); };
  const previewEntry = (index: number) => {
    setColumnHover(null);
    const card = displayFor(deck.cards[index]);
    if (card) { setPreview(card); setPreviewIndex(index); setHoverCard(null); }
  };
  const entryControls = (index: number) => {
    const entry = deck.cards[index];
    if (!entry) return null;
    return <div className="flex flex-wrap items-center gap-1.5" data-deck-actions={entry.name}>
      <div className="inline-flex items-center overflow-hidden rounded-lg border border-slate-600 bg-slate-950 text-xs">
        <button aria-label={`Una copia in meno di ${entry.name}`} className="px-2 py-1.5 hover:bg-slate-700 disabled:opacity-30" disabled={entry.quantity <= 1 || entry.commander || entry.companion} onClick={() => editEntry(index, (card) => ({ ...card, quantity: card.quantity - 1 }))}>−</button>
        <span className="min-w-5 text-center tabular-nums">{entry.quantity}</span><button aria-label={`Una copia in più di ${entry.name}`} className="px-2 py-1.5 hover:bg-slate-700 disabled:opacity-30" disabled={entry.commander || entry.companion || entry.quantity >= 999} onClick={() => editEntry(index, (card) => ({ ...card, quantity: card.quantity + 1 }))}>+</button>
      </div>
      <button className="rounded-lg border border-slate-600 px-2 py-1.5 text-xs hover:bg-slate-700" onClick={() => { setPrintingIndex(index); setPreview(null); }}>Stampa</button>
      {deck.format === "commander" && <button aria-label={`Imposta ${entry.name} come comandante`} title="Imposta come comandante" className={`rounded-lg p-1.5 hover:bg-indigo-600/30 ${entry.commander ? "text-amber-300" : "text-slate-400"}`} onClick={() => { setDeck((previous) => ({ ...previous, cards: chooseDeckCommander(previous.cards, index) })); }}><Crown className="h-4 w-4" /></button>}
      {deck.format !== "commander" && (deck.format || entry.sideboard || entry.commander) &&
        <button className="rounded-lg border border-slate-600 px-2 py-1.5 text-xs hover:bg-slate-700"
          onClick={() => editEntry(index, card => ({ ...card, commander: false, companion: false, sideboard: !card.sideboard && !card.commander }))}>
          {entry.sideboard || entry.commander ? "Sposta nel mazzo" : "Sposta nel sideboard"}
        </button>}
      <button aria-label={`Rimuovi ${entry.name}`} className="rounded-lg px-2 py-1.5 text-slate-400 hover:bg-rose-950 hover:text-rose-300" onClick={() => {
        if (window.confirm(`Rimuovere ${entry.name} dal mazzo?`)) { setDeck((previous) => ({ ...previous, cards: previous.cards.filter((_, i) => i !== index) })); setPreview(null); }
      }}>×</button>
    </div>;
  };
  const creation = <Modal isOpen={Boolean(newDeck)} onClose={() => { if (!busy) setNewDeck(undefined); }} title="Nuovo mazzo">
    {newDeck && <form className="grid gap-4" onSubmit={async event => {
      event.preventDefault();
      const name = newDeck.name.trim();
      if (!name || !newDeck.format || busy) return;
      const created = { id: crypto.randomUUID(), name, format: newDeck.format, cards: [] };
      setBusy(true);
      try {
        if (viewing && deck.name.trim()) await persist(deck);
        await persist(created);
        openDeck(created);
        setMessage("");
        setNewDeck(undefined);
      } catch (error) { setMessage(String(error)); }
      finally { setBusy(false); }
    }}>
      <label className="grid gap-1">Nome del mazzo<input autoFocus required maxLength={80} className={input} value={newDeck.name}
        onChange={event => setNewDeck({ ...newDeck, name: event.target.value })} /></label>
      <label className="grid gap-1">Formato<select required className={input} value={newDeck.format}
        onChange={event => setNewDeck({ ...newDeck, format: event.target.value })}>
        <option value="">Seleziona un formato</option>
        {Object.entries(deckFormats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {newDeck.format === "commander" && <p className="text-sm text-slate-300">Puoi scegliere il comandante dopo aver aggiunto le carte al mazzo.</p>}
      {message && <p role="status" className="text-sm text-amber-300">{message}</p>}
      <div className="flex justify-end gap-2"><button type="button" className={button} disabled={busy} onClick={() => setNewDeck(undefined)}>Annulla</button>
        <button type="submit" className={primaryButton} disabled={busy || !newDeck.name.trim() || !newDeck.format}>Crea mazzo</button></div>
    </form>}
  </Modal>;

  const confirmDeleteDeck = async () => {
    if (!deckPendingDelete || deletingDeck) return;
    const target = deckPendingDelete;
    setDeletingDeck(true);
    setDeleteError(null);
    try {
      await collectionTools.deleteDeck(target.id);
      setDecks((previous) => previous.filter((item) => item.id !== target.id));
      savedDecks.current.set(target.id, JSON.stringify(target));
      try {
        const draftStr = localStorage.getItem("manateca:deck-draft");
        if (draftStr) {
          const draft = JSON.parse(draftStr) as { id?: string };
          if (draft?.id === target.id) {
            localStorage.removeItem("manateca:deck-draft");
          }
        }
      } catch {
        localStorage.removeItem("manateca:deck-draft");
      }
      if (deck.id === target.id) {
        setViewing(false);
        setDeck({ id: crypto.randomUUID(), name: "", cards: [] });
      } else if (viewing) {
        setViewing(false);
      }
      const deckDisplayName = target.name.trim() || "Senza nome";
      setMessage(`Mazzo «${deckDisplayName}» eliminato con successo.`);
      setDeckPendingDelete(null);
      setDeleteError(null);
    } catch (error) {
      setDeleteError(`Errore durante l'eliminazione del mazzo: ${error}`);
    } finally {
      setDeletingDeck(false);
    }
  };

  const deleteConfirmationModal = (
    <Modal
      isOpen={deckPendingDelete !== null}
      onClose={() => {
        if (!deletingDeck) {
          setDeckPendingDelete(null);
          setDeleteError(null);
        }
      }}
      title="Elimina mazzo"
    >
      {deckPendingDelete && (
        <div className="space-y-4">
          <p className="text-sm text-slate-200 leading-relaxed">
            Sei sicuro di voler eliminare definitivamente il mazzo «<span className="font-semibold text-amber-200">{deckPendingDelete.name.trim() || "Senza nome"}</span>»? L&apos;operazione è irreversibile.
          </p>
          <div className="rounded-xl border border-slate-700/80 bg-slate-950/60 p-3 text-xs text-slate-400">
            Le carte presenti nella tua collezione personale e nell&apos;inventario non verranno toccate né eliminate.
          </div>
          {deleteError && (
            <div role="alert" className="rounded-lg border border-rose-500/60 bg-rose-950/70 p-3 text-xs text-rose-200">
              {deleteError}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              className={button}
              disabled={deletingDeck}
              onClick={() => {
                setDeckPendingDelete(null);
                setDeleteError(null);
              }}
            >
              Annulla
            </button>
            <button
              type="button"
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-rose-700 hover:bg-rose-600 border border-rose-500/60 px-3 py-2 text-sm font-medium text-white transition-colors focus-visible:outline-2 focus-visible:outline-rose-400 disabled:opacity-40"
              disabled={deletingDeck}
              onClick={() => void confirmDeleteDeck()}
            >
              <Trash2 className="h-4 w-4" />
              {deletingDeck ? "Eliminazione..." : "Elimina definitivamente"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
  const formatCheck = checkDeckFormat(deck, rulesData?.cards ?? [], rulesFresh);
  const pickedEntry = printingIndex === null ? undefined : deck.cards[printingIndex];
  const pickedPrinting = pickedEntry && printingFor(pickedEntry);
  const totalCards = deck.cards.filter((entry) => !entry.companion && !entry.sideboard).reduce((total, entry) => total + entry.quantity, 0);
  const deckStatus = formatCheck.ready ? "Pronto per il formato"
    : formatCheck.incomplete ? "Bozza · mazzo incompleto"
    : formatCheck.issues.length ? "Bozza · problemi di legalità"
    : "Bozza · verifica in sospeso";
  const totalOwned = ownership.reduce((total, row) => total + row.owned, 0);
  const totalMissing = ownership.reduce((total, row) => total + row.missing, 0);
  const typeCounts = new Map<string, number>();
  for (const entry of deck.cards) {
    const type = deckGroup(entry, findCard(entry.name), "type");
    typeCounts.set(type, (typeCounts.get(type) ?? 0) + entry.quantity);
  }
  const draft = !viewing && readDraft();
  if (!viewing) return <div className="space-y-5">
    <WorkspaceHeading chapter="Costruttore" title="I miei mazzi" description="Organizza liste, stampe e carte mancanti." icon={<Layers />} actions={<>
        <button type="button" data-deck-action="open-print-studio" className="workspace-button" onClick={() => setPrintStudioOpen(true)}>
          <Printer className="h-4 w-4" /> Stampa mazzo
        </button>
        <label className={button + " cursor-pointer"}>Importa nuovo mazzo <input type="file" aria-label="Importa nuovo mazzo da CSV o testo" accept=".csv,.tsv,.txt" className="sr-only" onChange={(event) => { void importDeckFile(event.target.files?.[0], true); event.target.value = ""; }} /></label>
        <button className="workspace-button is-primary" onClick={() => { setMessage(""); setNewDeck({ name: "", format: "" }); }}>+ Nuovo mazzo</button>
      </>} />
    {printStudioOpen && (
      <DeckPrintStudio
        decks={decks}
        initialDeck={null}
        onClose={() => setPrintStudioOpen(false)}
      />
    )}
    {creation}
    {deleteConfirmationModal}
    {draft && (!decks.some((item) => item.id === draft.id) || JSON.stringify(decks.find((item) => item.id === draft.id)) !== JSON.stringify(draft)) && (
      <button type="button" className={button} onClick={() => {
        setDeck(draft); setViewing(true);
      }}>Riprendi modifiche non salvate · {draft.name || "Nuovo mazzo"}</button>
    )}
    {message && <p role="status" className="text-amber-300">{message}</p>}
    {loadingDecks ? <p role="status">Caricamento mazzi…</p> : deckLoadFailed ? null : !decks.length ? <div className="rounded-xl border border-slate-700 bg-slate-900 p-10 text-center text-slate-400">Nessun mazzo ancora. Crea il primo mazzo per iniziare.</div> :
      <div className="collection-index">{decks.map((item) => {
        const cover = deckCoverEntry(item);
        const art = cover && printingFor(cover);
        const owned = deckOwnership(item.cards, inventory);
        const { total: price, unpriced } = deckPrice(item.cards, printingFor);
        return <div key={item.id} role="button" tabIndex={0} data-deck-tile={item.id} className="group overflow-hidden text-left rounded-2xl border border-slate-700 bg-slate-900 shadow-lg transition hover:-translate-y-0.5 hover:border-indigo-500 hover:shadow-indigo-950/40 cursor-pointer" onClick={() => openDeck(item)} onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); openDeck(item); } }}>
          <div className="relative h-44 bg-gradient-to-br from-indigo-950 via-slate-900 to-cyan-950 overflow-hidden">{art ? <CardImage scryfallId={art.scryfall_id} remoteUrl={art.image_art_crop || art.image_url} size="art_crop" fit="cover" alt={art.name} className="w-full h-full transition-transform group-hover:scale-105" />
            : <div className="flex h-full flex-col items-center justify-center gap-3 text-slate-400"><Layers className="h-9 w-9 text-indigo-400" /><span className="text-xs">Scegli il comandante o una copertina</span></div>}
            {item.cards.some((card) => card.commander) && <span className="absolute left-3 top-3 flex items-center gap-1 rounded-full border border-amber-400/30 bg-slate-950/85 px-2 py-1 text-xs text-amber-200"><Crown className="h-3.5 w-3.5" />Commander</span>}
            <button
              type="button"
              aria-label={`Elimina mazzo ${item.name}`}
              title={`Elimina mazzo ${item.name}`}
              className="absolute right-3 top-3 z-10 rounded-lg p-1.5 border border-transparent text-slate-400 hover:text-rose-400 hover:bg-rose-950/60 hover:border-rose-800/50 transition-colors"
              onClick={(e) => {
                e.stopPropagation();
                setDeleteError(null);
                setDeckPendingDelete(item);
              }}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
          <div className="p-4 space-y-1"><h2 className="font-bold">{item.name}</h2><p className="text-xs text-slate-400">{deckFormatLabel(item.format)} · {item.cards.reduce((n, c) => n + c.quantity, 0)} carte</p>
            <p className="text-xs text-emerald-300">Possedute {owned.reduce((n, x) => n + x.owned, 0)} · Mancanti {owned.reduce((n, x) => n + x.missing, 0)}</p><p className="text-xs text-slate-300">Prezzo {unpriced.length ? "parziale " : ""}{(price / 100).toFixed(2)} €</p></div></div>;
      })}</div>}
  </div>;
  return <div className="space-y-3 deck-builder">
    {/* 1. Intestazione Compatta (1 sola riga sticky) */}
    <header className="codex-deckle-edge sticky top-0 z-30 mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2 backdrop-blur" style={{ background: "var(--codex-leather)", borderColor: "var(--codex-brass)" }}>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700 hover:text-white transition-colors"
          onClick={() => void leaveDeck()}
          title="Torna alla lista mazzi"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Mazzi</span>
        </button>

        <input
          aria-label="Titolo del mazzo"
          className="min-w-0 max-w-[200px] sm:max-w-[280px] truncate rounded border border-transparent bg-transparent px-2 py-1 font-serif text-lg font-bold hover:border-[var(--codex-border)] hover:bg-black/20 focus:border-[var(--codex-gold)] focus:bg-black/30 focus:outline-none"
          style={{ color: "var(--codex-gold)" }}
          value={deck.name}
          placeholder="Nome mazzo…"
          onChange={(e) => setDeck({ ...deck, name: e.target.value })}
        />

        <select
          aria-label="Formato del mazzo"
          className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
          value={deck.format || ""}
          onChange={(e) => setDeck({ ...deck, format: e.target.value || null })}
        >
          <option value="">Formato non impostato</option>
          {deck.format && !formatCheck.supported && <option value={deck.format}>{deck.format}</option>}
          {Object.entries(deckFormats).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>

        <div className="hidden items-center gap-1.5 md:flex">
          <span className={`mana-validity-badge py-0.5 px-2 text-[11px] ${formatCheck.ready ? "" : "is-draft"}`} title={deckStatus}>
            {deckStatus}
          </span>
          <span className="rounded-full border border-slate-700 bg-slate-950/70 px-2 py-0.5 text-[11px] font-mono text-slate-300">
            {totalCards} carte
          </span>
          <span className="rounded-full border border-slate-700/60 bg-slate-950/60 px-2 py-0.5 text-[11px] font-mono text-slate-400">
            {unpriced.length ? "~" : ""}{(totalPrice / 100).toFixed(2)} €
          </span>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <DuelsDeckCheck deck={deck} className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700" />
        <button
          type="button"
          data-deck-action="open-print-studio"
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700 transition-colors"
          onClick={() => setPrintStudioOpen(true)}
          title="Stampa mazzo o proxy"
        >
          <Printer className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Stampa</span>
        </button>
        <button
          type="button"
          data-deck-action="delete-deck"
          aria-label="Elimina mazzo"
          className="inline-flex items-center gap-1 rounded-lg border border-transparent p-1.5 text-slate-400 hover:border-rose-900/60 hover:bg-rose-950/50 hover:text-rose-300 transition-colors"
          onClick={() => {
            setDeleteError(null);
            setDeckPendingDelete(deck);
          }}
          title="Elimina mazzo"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          className="workspace-button is-primary text-xs py-1.5 px-3"
          onClick={() => void save()}
          disabled={busy || !deck.name.trim()}
        >
          Salva mazzo
        </button>
        <button
          type="button"
          aria-label={sidebarOpen ? "Chiudi pannello laterale" : "Apri pannello laterale"}
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
            sidebarOpen
              ? "border-[var(--codex-gold)] bg-[var(--codex-parchment-warm)] text-[var(--codex-gold)]"
              : "border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-700 hover:text-white"
          }`}
          onClick={() => setSidebarOpen((open) => !open)}
          title={sidebarOpen ? "Chiudi pannello laterale" : "Apri pannello laterale"}
        >
          <PanelRight className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">{sidebarOpen ? "Pannello" : "Pannello"}</span>
        </button>
      </div>
    </header>

    {printStudioOpen && (
      <DeckPrintStudio
        decks={decks}
        initialDeck={deck}
        initialCardsMetadata={metadata}
        onClose={() => setPrintStudioOpen(false)}
      />
    )}
    {creation}
    {deleteConfirmationModal}

    {/* 2. Struttura Workbench: Area Centrale (70-75%) + Sidebar Laterale (340px) */}
    <div className={`deck-builder-workbench ${sidebarOpen ? "" : "is-sidebar-closed"}`}>
      {/* Colonna Principale (70-75% con sidebar, 100% senza) */}
      <div className="min-w-0 space-y-3">
        {/* Comandante pinnato in alto (se formato commander) */}
        {deck.format === "commander" && (
          <div className="codex-deckle-edge flex items-center gap-3 p-2.5">
            <div className="h-14 w-11 shrink-0 overflow-hidden rounded-md border border-amber-400/40 bg-slate-900">
              {(commanderCard || deckCoverEntry(deck)) ? (
                <CardImage
                  scryfallId={(commanderCard ?? printingFor(deckCoverEntry(deck)!))?.scryfall_id}
                  remoteUrl={(commanderCard ?? printingFor(deckCoverEntry(deck)!))?.image_art_crop || (commanderCard ?? printingFor(deckCoverEntry(deck)!))?.image_url}
                  size="art_crop" fit="cover"
                  alt={commander?.name || deck.name}
                  className="h-full w-full"
                />
              ) : (
                <div className="grid h-full w-full place-items-center text-amber-300/60"><Crown className="h-5 w-5" /></div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                  <Crown className="h-3 w-3" /> Comandante
                </span>
                {deck.cards.some((entry) => entry.companion) && (
                  <span className="text-[11px] text-slate-400">· Compagno: {deck.cards.filter((entry) => entry.companion).map((entry) => entry.name).join(", ")}</span>
                )}
              </div>
              <p className="truncate text-sm font-semibold text-slate-100">
                {deck.cards.filter((entry) => entry.commander).map((entry) => displayFor(entry)?.printed_name || entry.name).join(" + ") || "Nessun comandante selezionato"}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <button
                type="button"
                className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
                disabled={!deck.cards.length}
                onClick={() => openCommanderPicker()}
              >
                {commander ? "Cambia" : "Seleziona"}
              </button>
              {deck.cards.filter((entry) => entry.commander).length === 1 && (
                <button
                  type="button"
                  className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-300 hover:bg-slate-700"
                  onClick={() => openCommanderPicker(true)}
                >
                  + Partner
                </button>
              )}
            </div>
          </div>
        )}

        {/* Toolbar unificata */}
        <div className="codex-paper-grain p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Carte nel mazzo · <span className="font-mono text-slate-200">{totalCards}</span>
              </h2>
              <span className="text-xs text-slate-600">|</span>
              <span className="text-xs text-emerald-400 font-mono">{totalOwned} possedute</span>
              {totalMissing > 0 && <span className="text-xs text-amber-300 font-mono">· {totalMissing} mancanti</span>}
            </div>
            <div className="flex items-center gap-2">
              {/* Layout switcher */}
              <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-xs">
                {(["grid", "stack", "list"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={`rounded px-2.5 py-1 font-medium transition-colors ${
                      layout === v ? "bg-indigo-600 text-white shadow-sm" : "text-slate-400 hover:text-slate-200"
                    }`}
                    onClick={() => setLayout(v)}
                  >
                    {v === "grid" ? "Griglia" : v === "stack" ? "Colonne" : "Lista"}
                  </button>
                ))}
              </div>
              {/* Raggruppa per */}
              <select
                aria-label="Raggruppa per"
                className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
                value={grouping}
                onChange={(e) => setGrouping(e.target.value as typeof grouping)}
              >
                <option value="type">Tipo</option>
                <option value="mana">Valore mana</option>
                <option value="color">Colore</option>
                <option value="rarity">Rarità</option>
                <option value="set">Espansione</option>
              </select>
              {/* Lingua stampe */}
              <details className="relative">
                <summary className="cursor-pointer list-none rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-mono text-slate-300 hover:border-slate-600">
                  {displayLanguage.toUpperCase()}
                </summary>
                <div className="absolute right-0 top-full z-30 mt-1 grid w-48 gap-1 rounded-xl border border-slate-700 bg-slate-950 p-1.5 shadow-xl">
                  {Object.entries(deckLanguages).map(([language, label]) => (
                    <button
                      type="button"
                      key={language}
                      className={`rounded px-2.5 py-1 text-left text-xs ${
                        displayLanguage === language ? "bg-indigo-600 text-white" : "text-slate-300 hover:bg-slate-800"
                      }`}
                      onClick={(e) => {
                        setDeck((prev) => ({ ...prev, display_language: language }));
                        e.currentTarget.closest("details")?.removeAttribute("open");
                      }}
                    >
                      {language.toUpperCase()} · {label}
                    </button>
                  ))}
                </div>
              </details>
            </div>
          </div>

          {/* Filtri compatti orizzontali */}
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-800/80">
            <div className="relative min-w-[140px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1 pl-8 pr-2 text-xs text-slate-200 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                placeholder="Cerca nome, tipo, testo…"
                value={localQuery}
                onChange={(e) => setLocalQuery(e.target.value)}
              />
              {localQuery && (
                <button
                  type="button"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                  onClick={() => setLocalQuery("")}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <select
              aria-label="Filtra per colore"
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-300"
              value={filterColor}
              onChange={(e) => setFilterColor(e.target.value)}
            >
              <option value="">Tutti i colori</option>
              {Object.entries({ W: "Bianco", U: "Blu", B: "Nero", R: "Rosso", G: "Verde", C: "Incolore" }).map(([val, lab]) => (
                <option key={val} value={val}>{lab}</option>
              ))}
            </select>

            <select
              aria-label="Filtra per tipo"
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-300"
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
            >
              <option value="">Tutti i tipi</option>
              {Object.entries(deckTypes).map(([val, lab]) => (
                <option key={val} value={val}>{lab}</option>
              ))}
            </select>

            <select
              aria-label="Filtra per mana"
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-300"
              value={filterMana}
              onChange={(e) => setFilterMana(e.target.value)}
            >
              <option value="">Qualsiasi mana</option>
              {Array.from({ length: 8 }, (_, mana) => (
                <option key={mana} value={mana}>{mana === 7 ? "7+" : mana}</option>
              ))}
            </select>

            <select
              aria-label="Filtra per disponibilità"
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-300"
              value={filterOwned}
              onChange={(e) => setFilterOwned(e.target.value)}
            >
              <option value="">Tutte le carte</option>
              <option value="owned">Disponibili</option>
              <option value="missing">Da completare</option>
            </select>

            {(localQuery || filterColor || filterType || filterMana || filterOwned) && (
              <button
                type="button"
                className="text-xs text-slate-400 hover:text-slate-200 underline"
                onClick={() => {
                  setLocalQuery("");
                  setFilterColor("");
                  setFilterType("");
                  setFilterMana("");
                  setFilterOwned("");
                }}
              >
                Azzera filtri
              </button>
            )}
          </div>
        </div>

        {/* Notifica o messaggi */}
        {message && <p className="text-xs text-amber-300">{message}</p>}
        {loadingPrintings && <p role="status" className="text-xs text-indigo-300">Caricamento stampe {displayLanguage.toUpperCase()}…</p>}

        {/* Griglia / Colonne / Lista Carte */}
        {!groups.size && (
          <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
            {deck.cards.length ? "Nessuna carta corrisponde ai filtri impostati." : "Il mazzo è attualmente vuoto. Usa la scheda «Aggiungi» nel pannello laterale per iniziare."}
          </div>
        )}

        <div
          className={layout === "stack" ? "deck-columns" : "space-y-4"}
          style={layout === "stack" ? {
            "--deck-column-min": `${Math.max(196, cardSize + 20)}px`,
            "--deck-column-max": `${Math.max(238, cardSize + 44)}px`,
          } as CSSProperties : undefined}
        >
          {deckStacks([...groups].sort(([a], [b]) => a === "Comandante" ? -1 : b === "Comandante" ? 1 : a.localeCompare(b)), layout === "stack" ? stackSize : 999).map(({ name: group, indexes, part, parts }) => {
            const copies = indexes.reduce((total, index) => total + deck.cards[index].quantity, 0);
            return (
              <section key={`${group}-${part}`} data-deck-group={group} className={layout === "stack" ? "deck-column" : "min-w-0"}>
                {layout === "stack" ? (
                  <h3 className="deck-column-heading">
                    <span>{group}</span>
                    <span className="deck-column-meta"><span>{copies} {copies === 1 ? "copia" : "copie"}</span><span>Pila {part}/{parts}</span></span>
                  </h3>
                ) : (
                  <h3 className="flex flex-wrap items-center justify-between gap-1 font-semibold text-sm mb-2 rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2">
                    <span>{group} · {copies}</span>
                  </h3>
                )}
                <div
                  className={layout === "grid" ? "grid gap-4" : layout === "stack" ? "deck-column-pile" : "space-y-2"}
                  onPointerLeave={layout === "stack" ? () => setColumnHover(null) : undefined}
                  style={layout === "grid" ? { gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${cardSize}px), ${cardSize}px))` } : undefined}
                >
                  {indexes.map((i) => {
                    const card = deck.cards[i];
                    const detail = displayFor(card);
                    const displayName = detail?.printed_name || card.name;
                    const collapsed = layout === "stack" && i !== indexes.at(-1);
                    return (
                      <div
                        key={i}
                        className={layout === "stack" ? "min-w-0" : layout === "list" ? "flex flex-wrap items-center gap-2 rounded bg-slate-800 p-2" : "group relative min-w-0 rounded-lg bg-slate-900 hover:z-20 focus-within:z-20 p-1"}
                      >
                        <button
                          aria-label={`Anteprima ${layout === "stack" ? displayName : card.name}`}
                          title={layout === "stack" ? undefined : displayName}
                          className={layout === "list" ? "w-10 shrink-0" : layout === "stack" ? `deck-column-card${collapsed ? " is-stacked" : ""}${columnHover?.index === i ? " is-exposed" : ""}` : "block w-full"}
                          onClick={() => previewEntry(i)}
                          onPointerMove={layout === "stack" ? (event) => {
                            if (event.pointerType === "mouse" && columnHover?.index !== i) {
                              setColumnHover({ index: i, anchor: event.currentTarget });
                            }
                          } : undefined}
                          onPointerEnter={(event) => {
                            if (layout !== "stack" && detail && event.pointerType !== "touch") {
                              const rect = event.currentTarget.getBoundingClientRect();
                              setHoverCard({
                                card: detail,
                                x: rect.right + 260 < window.innerWidth ? rect.right + 12 : Math.max(8, rect.left - 252),
                                y: Math.max(8, Math.min(rect.top, window.innerHeight - 365)),
                              });
                            }
                          }}
                          onPointerLeave={() => {
                            if (layout !== "stack") setHoverCard(null);
                          }}
                        >
                          <DeckImage card={detail} name={displayName} small={layout === "list"} className={layout === "list" ? "w-10 h-14" : "w-full"} />
                          {collapsed && (
                            <span className="deck-column-card-caption">
                              <span className="deck-column-quantity">{card.quantity}×</span>
                              <span className="deck-column-card-name">{displayName}</span>
                            </span>
                          )}
                        </button>
                        {!collapsed && (
                          <div className={layout === "list" ? "flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2" : "space-y-2 p-2"}>
                            <div className="min-w-0 space-y-1 text-xs">
                              <div className={`font-semibold break-words ${localQuery.trim() ? "text-indigo-200" : ""}`}>
                                {card.commander ? "★ " : ""}{displayName}
                              </div>
                              {detail && detail.lang !== displayLanguage && !loadingPrintings && (
                                <div className="text-slate-400">{displayLanguage.toUpperCase()} non disponibile · {detail.lang?.toUpperCase() || "lingua sconosciuta"}</div>
                              )}
                              <div className={ownership[i].missing ? "text-amber-300" : "text-emerald-300"}>
                                {ownership[i].owned}/{card.quantity} in inventario
                              </div>
                              {formatCheck.supported && <div className="text-slate-400">{cardFormatLabels[formatCheck.cards[i].state]}</div>}
                            </div>
                            {entryControls(i)}
                            <div className="flex flex-wrap gap-1">
                              {deck.format === "commander" && (
                                <select
                                  aria-label={`Ruolo di ${card.name}`}
                                  className={input + " max-w-full"}
                                  value={card.commander ? "commander" : card.companion ? "companion" : card.sideboard ? "sideboard" : ""}
                                  onChange={(event) => {
                                    const role = event.target.value;
                                    if (role && card.quantity > 1 && !window.confirm("Spostare questa carta nel nuovo ruolo con una sola copia?")) return;
                                    if (role === "commander") setDeck((previous) => ({ ...previous, cards: chooseDeckCommander(previous.cards, i) }));
                                    else editEntry(i, (entry) => ({ ...entry, commander: false, companion: role === "companion", sideboard: false, quantity: role ? 1 : entry.quantity }));
                                  }}
                                >
                                  <option value="">Mazzo</option>
                                  <option value="commander">Comandante</option>
                                  <option value="companion">Compagno</option>
                                  {card.sideboard && <option disabled value="sideboard">Sideboard</option>}
                                </select>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      {/* 3. Sidebar Laterale Destra Richiudibile (340px) a Schede */}
      {sidebarOpen && (
        <aside className="deck-builder-sidebar">
          {/* Header con Tabs */}
          <div className="deck-builder-sidebar-tabs codex-tabs">
            <button
              type="button"
              className={`codex-bookmark-tab ${sidebarTab === "add" ? "is-active" : ""}`}
              onClick={() => setSidebarTab("add")}
            >
              <PlusCircle className="h-3.5 w-3.5" />
              <span>Aggiungi</span>
            </button>
            <button
              type="button"
              className={`codex-bookmark-tab ${sidebarTab === "analysis" ? "is-active" : ""}`}
              onClick={() => setSidebarTab("analysis")}
            >
              <BarChart2 className="h-3.5 w-3.5" />
              <span>Analisi</span>
            </button>
            <button
              type="button"
              className={`codex-bookmark-tab ${sidebarTab === "options" ? "is-active" : ""}`}
              onClick={() => setSidebarTab("options")}
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>Opzioni</span>
            </button>
            <button
              type="button"
              className="ml-auto p-1 text-slate-400 hover:text-slate-200 transition-colors"
              onClick={() => setSidebarOpen(false)}
              title="Chiudi pannello laterale"
              aria-label="Chiudi pannello laterale"
            >
              <PanelRightClose className="h-4 w-4" />
            </button>
          </div>

          {/* Contenuto Dinamico Tab */}
          <div className="deck-builder-sidebar-content">
            {/* TAB 1: AGGIUNGI CARTE */}
            {sidebarTab === "add" && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-200">Ricerca Scryfall</span>
                    <label className="flex items-center gap-1.5 text-xs text-slate-400">
                      Copie
                      <input
                        type="number"
                        min={1}
                        max={999}
                        className={input + " w-14 py-0.5 px-1.5 text-center text-xs"}
                        value={addQuantity}
                        onChange={(e) => setAddQuantity(Math.max(1, Math.min(999, Math.floor(Number(e.target.value) || 1))))}
                      />
                    </label>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      className={input + " flex-1 py-1 text-xs"}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") void search(); }}
                      placeholder="Nome carta Scryfall…"
                    />
                    <button
                      type="button"
                      className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1 text-xs font-medium text-white transition-colors disabled:opacity-40"
                      disabled={busy || !query.trim()}
                      onClick={() => void search()}
                    >
                      Cerca
                    </button>
                  </div>
                </div>

                {/* Risultati Scryfall */}
                {results.length > 0 && (
                  <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1 border-t border-slate-800 pt-2">
                    {results.map((card) => {
                      const inInv = inventory.filter((item) => item.card_name === card.name).reduce((sum, item) => sum + item.quantity, 0);
                      return (
                        <div key={card.scryfall_id} className="flex items-center gap-2 rounded-lg border border-slate-800/80 bg-slate-950/60 p-1.5 text-xs">
                          <button
                            type="button"
                            aria-label={`Ingrandisci ${card.name}`}
                            onClick={() => { setPreviewIndex(null); setPreview(card); }}
                            className="shrink-0"
                          >
                            <DeckImage card={card} name={card.name} small className="w-8 h-11" />
                          </button>
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium text-slate-200">{card.printed_name || card.name}</p>
                            <p className="text-[11px] text-slate-400">{card.set_code.toUpperCase()} · #{card.collector_number} · <span className={inInv ? "text-emerald-400" : "text-slate-500"}>{inInv} inv.</span></p>
                          </div>
                          <div className="flex flex-col gap-1 shrink-0">
                            <button
                              type="button"
                              className="rounded bg-indigo-600/80 hover:bg-indigo-600 px-2 py-0.5 text-[11px] font-medium text-white"
                              onClick={() => add({ name: card.name, oracle_id: card.oracle_id, quantity: addQuantity, commander: false })}
                            >
                              + Mazzo
                            </button>
                            {deck.format === "commander" && (
                              <button
                                type="button"
                                className="rounded bg-amber-600/80 hover:bg-amber-600 px-2 py-0.5 text-[11px] font-medium text-white"
                                onClick={() => add({ name: card.name, oracle_id: card.oracle_id, quantity: 1, commander: true })}
                              >
                                + Cmd
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Aggiungi dall'inventario */}
                <div className="border-t border-slate-800 pt-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      className="text-xs font-semibold text-slate-300 hover:text-indigo-300 transition-colors flex items-center gap-1"
                      onClick={() => setInventoryPickerOpen(!inventoryPickerOpen)}
                    >
                      <span>Dall&apos;inventario</span>
                      <span className="text-[11px] text-slate-500">({inventoryChoices.length})</span>
                    </button>
                    {inventoryPickerOpen && (
                      <div className="flex gap-1 text-[11px]">
                        <button
                          type="button"
                          className="px-1.5 py-0.5 rounded border border-slate-700 disabled:opacity-30"
                          disabled={!inventoryChoicePage}
                          onClick={() => setInventoryPickerPage(inventoryChoicePage - 1)}
                        >
                          ‹
                        </button>
                        <span className="text-slate-400 px-1">{inventoryChoicePage + 1}/{Math.max(1, Math.ceil(inventoryChoices.length / 48))}</span>
                        <button
                          type="button"
                          className="px-1.5 py-0.5 rounded border border-slate-700 disabled:opacity-30"
                          disabled={(inventoryChoicePage + 1) * 48 >= inventoryChoices.length}
                          onClick={() => setInventoryPickerPage(inventoryChoicePage + 1)}
                        >
                          ›
                        </button>
                      </div>
                    )}
                  </div>

                  {inventoryPickerOpen && (
                    <div className="space-y-2">
                      <input
                        className={input + " w-full py-1 text-xs"}
                        aria-label="Cerca carta posseduta"
                        placeholder="Cerca nell'inventario…"
                        value={inventoryPickerQuery}
                        onChange={(event) => {
                          setInventoryPickerQuery(event.target.value);
                          setInventoryPickerPage(0);
                        }}
                      />
                      <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
                        {inventoryChoices.slice(inventoryChoicePage * 48, (inventoryChoicePage + 1) * 48).map((item) => (
                          <div key={item.id} className="flex items-center justify-between gap-1.5 rounded-lg border border-slate-800 bg-slate-950/40 p-1.5 text-xs">
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-slate-200">{item.printed_name || item.card_name}</p>
                              <span className="text-[11px] text-emerald-400">{item.quantity} possedute</span>
                            </div>
                            <div className="flex gap-1 shrink-0">
                              <button
                                type="button"
                                className="rounded bg-slate-800 hover:bg-slate-700 px-2 py-0.5 text-[11px] text-slate-200"
                                onClick={() => add({ name: item.card_name, quantity: addQuantity, commander: false, scryfall_id: item.scryfall_id || undefined })}
                              >
                                + Mazzo
                              </button>
                              {deck.format === "commander" && (
                                <button
                                  type="button"
                                  className="rounded bg-amber-700/80 hover:bg-amber-600 px-2 py-0.5 text-[11px] text-white"
                                  onClick={() => add({ name: item.card_name, quantity: 1, commander: true, scryfall_id: item.scryfall_id || undefined })}
                                >
                                  + Cmd
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: ANALISI MAZZO */}
            {sidebarTab === "analysis" && (
              <div className="space-y-4 text-xs">
                {/* Curva di Mana */}
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-slate-300 font-semibold">
                    <span>Curva di mana</span>
                    <span className="font-mono text-sky-400">{deck.cards.filter(c => !c.sideboard).reduce((n, c) => n + c.quantity, 0)} carte</span>
                  </div>
                  <div className="flex h-14 items-end gap-1 pt-1">
                    {manaCurve.map((val, idx) => (
                      <div key={idx} className="flex-1 text-center text-[10px]">
                        <div className="font-mono text-slate-400">{val}</div>
                        <div
                          className="mana-mana-bar rounded-t transition-all"
                          style={{ height: `${Math.max(2, val / Math.max(1, ...manaCurve) * 28)}px` }}
                        />
                        <div className="mt-0.5 text-slate-500">{idx === 7 ? "7+" : idx}</div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Colori e Tipi */}
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 space-y-2">
                  <div className="font-semibold text-slate-300">Distribuzione colori</div>
                  <div className="flex flex-wrap gap-1.5">
                    {colorCounts.map(({ color, count }) => (
                      <span key={color} className="rounded-md border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                        {color} {count}
                      </span>
                    ))}
                  </div>
                  <div className="font-semibold text-slate-300 pt-1">Tipi di carte</div>
                  <div className="flex flex-wrap gap-1.5 text-slate-400">
                    {[...typeCounts].map(([type, count]) => (
                      <span key={type} className="rounded-md bg-slate-900/80 px-2 py-0.5 text-[11px]">
                        {type}: {count}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Legalità Formato */}
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-300">Legalità {deckFormatLabel(deck.format)}</span>
                    <span className={`mana-validity-badge py-0.5 px-2 text-[10px] ${formatCheck.ready ? "" : "is-draft"}`}>
                      {formatCheck.ready ? "Legale" : "Bozza"}
                    </span>
                  </div>
                  {formatCheck.supported && (
                    rulesLoading ? <p className="text-slate-400">Verifica Scryfall in corso…</p> :
                    rulesError ? <p className="text-amber-300">Dati legalità non disponibili offline.</p> :
                    rulesFresh && <p className="text-slate-500 text-[10px]">Verificato alle {new Date(rulesData!.updated).toLocaleTimeString()}</p>
                  )}
                  {formatCheck.supported && deck.cards.length > 0 && !rulesLoading && (!rulesFresh || formatCheck.unknown > 0) && (
                    <button
                      type="button"
                      className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                      onClick={() => { setRulesData(undefined); setRulesRetry(r => r + 1); }}
                    >
                      Aggiorna legalità
                    </button>
                  )}
                  {[...formatCheck.issues, ...formatCheck.checks].length > 0 && (
                    <ul className="list-disc pl-4 space-y-1 text-amber-300 text-[11px]">
                      {[...formatCheck.issues, ...formatCheck.checks].map((issue, idx) => (
                        <li key={idx}>{issue}</li>
                      ))}
                    </ul>
                  )}
                  {formatCheck.supported && deck.cards.length > 0 && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-slate-400 hover:text-slate-200">Legalità per carta ({formatCheck.unknown} non verificate)</summary>
                      <ul className="mt-1 max-h-40 overflow-y-auto divide-y divide-slate-800">
                        {formatCheck.cards.map(({ entry, state }, index) => (
                          <li key={index} className="flex justify-between gap-2 py-1">
                            <span className="truncate">{entry.quantity}× {entry.name}</span>
                            <span className={state === "legal" ? "text-emerald-400 shrink-0" : "text-amber-300 shrink-0"}>
                              {cardFormatLabels[state]}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>

                {/* Analisi Avanzata / Combo / Grimorio */}
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-300">Sinergie & Combo</span>
                    <button
                      type="button"
                      className="text-[10px] text-slate-400 hover:text-slate-200 underline"
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        collectionTools.gameChangers().then(setChangers).catch((e) => setMessage(String(e))).finally(() => setBusy(false));
                      }}
                    >
                      {changers ? "Aggiorna GC" : "Carica bracket"}
                    </button>
                  </div>
                  {estimate && changers && (
                    <p className="text-[11px] text-slate-400">
                      Bracket {estimate.bracket} · {estimate.count} Game Changers ({estimate.matches.join(", ")})
                    </p>
                  )}
                  <div className="flex flex-col gap-1.5 pt-1">
                    <button
                      type="button"
                      className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 py-1.5 px-2 text-xs text-slate-200 transition-colors"
                      disabled={busy || !deck.cards.length}
                      onClick={() => void runCombos()}
                    >
                      Cerca combo su Spellbook
                    </button>
                    {onAnalyzeInGrimorio && (
                      <button
                        type="button"
                        className="rounded-lg bg-indigo-600 hover:bg-indigo-500 py-1.5 px-2 text-xs font-medium text-white transition-colors disabled:opacity-40"
                        disabled={!deck.cards.length}
                        onClick={() => onAnalyzeInGrimorio(deck)}
                      >
                        Analizza nel Grimorio
                      </button>
                    )}
                  </div>
                  {combos && (
                    <div className="mt-2 space-y-2 border-t border-slate-800 pt-2">
                      <p className="font-semibold text-indigo-300">
                        {combos.included.length} presenti · {combos.almost.length} quasi complete
                      </p>
                      {combos.included.map((combo) => (
                        <div key={combo.id} className="rounded border border-slate-800 bg-slate-900/60 p-2 text-[11px] space-y-1">
                          <p className="font-medium text-slate-200">{combo.cards.join(" + ")}</p>
                          <p className="text-emerald-300 truncate">{combo.effects.join(", ")}</p>
                          {combo.mana_needed && <p className="text-slate-400">Mana: <span className="font-mono">{combo.mana_needed}</span></p>}
                          {combo.pieces.some(comboPieceState) && (
                            <p className="text-slate-400 truncate">{combo.pieces.map(p => comboPieceState(p)).filter(Boolean).join(" · ")}</p>
                          )}
                          {comboLines(combo.description).length > 0 && (
                            <details className="text-[10px] text-slate-400">
                              <summary className="cursor-pointer text-indigo-300 hover:text-indigo-200">Passaggi ({comboLines(combo.description).length})</summary>
                              <ol className="list-decimal pl-3 space-y-0.5 mt-1">
                                {comboLines(combo.description).map((step, idx) => <li key={idx}>{step}</li>)}
                              </ol>
                            </details>
                          )}
                          <button
                            type="button"
                            className="text-[10px] text-indigo-300 underline"
                            onClick={() => void api.openExternalUrl(`https://commanderspellbook.com/combo/${encodeURIComponent(combo.id)}/`)}
                          >
                            Fonte Spellbook ↗
                          </button>
                        </div>
                      ))}
                      {combos.has_more && (
                        <button
                          type="button"
                          className="rounded border border-slate-700 px-2 py-1 text-slate-300 w-full hover:bg-slate-800"
                          disabled={busy}
                          onClick={() => void runCombos(combos.included.length + combos.almost.length)}
                        >
                          Carica altre combo
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: OPZIONI & DETTAGLI */}
            {sidebarTab === "options" && (
              <div className="space-y-4 text-xs">
                {/* Gestione Mazzo */}
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 space-y-2">
                  <div className="font-semibold text-slate-300">Cambia o duplica mazzo</div>
                  <div className="flex gap-1.5">
                    <select
                      className={input + " flex-1 py-1 text-xs"}
                      value={decks.some((d) => d.id === deck.id) ? deck.id : ""}
                      onChange={(e) => {
                        const item = decks.find((d) => d.id === e.target.value);
                        if (item && item.id !== deck.id) void leaveDeck(item);
                      }}
                    >
                      <option value="">Seleziona mazzo…</option>
                      {decks.map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-xs text-slate-200"
                      onClick={() => { setMessage(""); setNewDeck({ name: "", format: "" }); }}
                    >
                      Nuovo
                    </button>
                  </div>
                </div>

                {/* Copertina & Visualizzazione */}
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 space-y-2.5">
                  <div className="font-semibold text-slate-300">Copertina del mazzo</div>
                  <select
                    aria-label="Copertina del mazzo"
                    className={input + " w-full py-1 text-xs"}
                    value={deck.cover || ""}
                    onChange={(e) => setDeck({ ...deck, cover: e.target.value || null })}
                  >
                    <option value="">Comandante (automatico)</option>
                    {[...new Set(deck.cards.map((entry) => entry.name))].map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>

                  <div className="border-t border-slate-800/80 pt-2 space-y-2">
                    <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                      <input
                        type="checkbox"
                        checked={ownedImages}
                        onChange={(event) => {
                          setOwnedImages(event.target.checked);
                          localStorage.setItem("manateca:deck-owned-images", event.target.checked ? "1" : "0");
                        }}
                        className="rounded border-slate-700 bg-slate-950 text-indigo-600"
                      />
                      <span>Preferisci stampe possedute</span>
                    </label>

                    <div className="flex items-center justify-between text-slate-300">
                      <span>Dimensione carte</span>
                      <select
                        className={input + " py-0.5 px-1.5 text-xs"}
                        value={cardSize}
                        onChange={(event) => setCardSize(Number(event.target.value))}
                      >
                        <option value={152}>Piccola</option>
                        <option value={184}>Media</option>
                        <option value={224}>Grande</option>
                      </select>
                    </div>

                    <div className="flex items-center justify-between text-slate-300">
                      <span>Carte per pila (colonne)</span>
                      <select
                        className={input + " py-0.5 px-1.5 text-xs"}
                        value={stackSize}
                        onChange={(event) => setStackSize(Number(event.target.value))}
                      >
                        {[8, 12, 16].map((size) => (
                          <option key={size} value={size}>{size}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {/* Importa / Esporta */}
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 space-y-2">
                  <div className="font-semibold text-slate-300">Importa / Esporta</div>
                  <div className="flex flex-wrap gap-1.5">
                    <label className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-xs text-slate-200">
                      Carica file CSV/TXT
                      <input
                        type="file"
                        aria-label="Aggiungi carte da CSV o testo"
                        accept=".csv,.tsv,.txt"
                        className="sr-only"
                        onChange={(event) => {
                          void importDeckFile(event.target.files?.[0]);
                          event.target.value = "";
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-xs text-slate-200 disabled:opacity-40"
                      disabled={!deck.cards.length}
                      onClick={() => downloadCardFile(deck.name, "csv", deckCardTable(deck.cards))}
                    >
                      Esporta CSV
                    </button>
                    <button
                      type="button"
                      className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-xs text-slate-200 disabled:opacity-40"
                      disabled={!deck.cards.length}
                      onClick={() => downloadCardFile(deck.name, "txt", exportDeckList(deck.cards))}
                    >
                      Esporta TXT
                    </button>
                  </div>
                  <textarea
                    className={input + " w-full h-24 text-[11px] font-mono leading-tight"}
                    value={list}
                    onChange={(e) => setList(e.target.value)}
                    placeholder={"Commander\n1 Nome carta\n\nDeck\n4 Nome carta"}
                  />
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      className="rounded border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2 py-1 text-[11px] text-slate-200"
                      onClick={() => {
                        const parsed = parseDeckList(list);
                        if (parsed.errors.length) setMessage(parsed.errors.join(" · "));
                        else if (!deck.cards.length || window.confirm("Sostituire tutte le carte del mazzo con questa lista?")) {
                          setDeck((old) => ({ ...old, cards: parsed.cards }));
                          setMessage("Lista caricata.");
                        }
                      }}
                    >
                      Sostituisci mazzo
                    </button>
                    <button
                      type="button"
                      className="rounded border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2 py-1 text-[11px] text-slate-200"
                      onClick={() => setList(exportDeckList(deck.cards))}
                    >
                      Genera testo
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </aside>
      )}
    </div>

    {/* 4. Modali e Anteprime */}
    {pickedEntry && printingIndex !== null && (
      <ChangePrintingModal
        isOpen
        onClose={() => setPrintingIndex(null)}
        cardName={pickedEntry.name}
        oracleId={pickedEntry.oracle_id || findCard(pickedEntry.name)?.oracle_id}
        printsSearchUri={pickedPrinting?.prints_search_uri || findCard(pickedEntry.name)?.prints_search_uri || undefined}
        currentSetCode={pickedPrinting?.set_code}
        currentCollectorNumber={pickedPrinting?.collector_number}
        ownedPrintings={ownedPrintings}
        selectFinish
        onSelectPrinting={(printing, finish) => {
          setMetadata((previous) => [printing, ...previous.filter((card) => card.scryfall_id !== printing.scryfall_id)]);
          editEntry(printingIndex, (entry) => swapDeckPrinting(entry, printing, finish));
          setPrintingIndex(null);
        }}
      />
    )}
    {layout === "stack" && columnHover && columnHover.anchor.isConnected && !preview && !commanderPicker && printingIndex === null && (() => {
      const entry = deck.cards[columnHover.index];
      const card = entry && displayFor(entry);
      return card && <DeckColumnPreview anchor={columnHover.anchor} card={card} />;
    })()}
    {layout !== "stack" && hoverCard && !preview && !commanderPicker && (
      <div
        aria-hidden
        className="pointer-events-none fixed z-40 hidden w-60 overflow-hidden rounded-xl border border-indigo-400/50 bg-slate-950 p-1 shadow-2xl md:block"
        style={{ left: hoverCard.x, top: hoverCard.y }}
      >
        <DeckImage card={hoverCard.card} name={hoverCard.card.name} className="w-full" />
      </div>
    )}
    <Modal
      isOpen={Boolean(preview)}
      onClose={() => { setPreview(null); setPreviewIndex(null); }}
      title={preview?.printed_name || preview?.name || "Anteprima carta"}
      maxWidth="max-w-5xl"
    >
      {preview && (
        <div className="grid items-start gap-5 sm:grid-cols-[minmax(180px,250px)_minmax(0,1fr)]">
          <div className="mx-auto w-full max-w-[250px]">
            <DeckImage card={preview} name={preview.name} className="w-full" />
          </div>
          <div className="min-w-0 space-y-3 text-sm">
            <p className="text-xs text-slate-400">
              {preview.name} · {preview.set_name} · #{preview.collector_number} · {preview.lang?.toUpperCase()}
            </p>
            {previewLoading && <p role="status" className="text-xs text-indigo-300">Caricamento testo della stampa…</p>}
            {previewError && <p className="text-xs text-amber-300">{previewError}</p>}
            <div className="max-h-40 space-y-3 overflow-y-auto pr-1">
              {(cardFaces(preview).length ? cardFaces(preview) : [undefined]).map((face, index) => {
                const rules = cardRules(preview, face);
                return (
                  <section key={index} data-card-rules className="space-y-2">
                    {face && <b>{rules.name}</b>}
                    <p>{rules.typeLine}</p>
                    <p className="text-xs text-slate-400">
                      {rules.englishFallback ? "Testo Oracle in inglese · testo della stampa non disponibile" : rules.printed ? `Testo della stampa · ${preview.lang?.toUpperCase()}` : "Testo Oracle"}
                    </p>
                    <p className="whitespace-pre-line text-slate-300">{rules.text || "Testo non disponibile."}</p>
                  </section>
                );
              })}
            </div>
            <CardFacts key={preview.scryfall_id} card={preview} showPrices />
            {previewIndex !== null && entryControls(previewIndex)}
          </div>
        </div>
      )}
    </Modal>
    <Modal
      isOpen={commanderPicker !== null}
      onClose={() => setCommanderPicker(null)}
      title={commanderPicker === "partner" ? "Scegli il secondo comandante" : "Scegli il comandante dal mazzo"}
      maxWidth="max-w-3xl"
    >
      {(() => {
        const q = commanderQuery.trim().toLowerCase();
        const filtered = deck.cards
          .map((entry, index) => ({ entry, index, card: displayFor(entry) }))
          .filter(({ entry, card }) => !q || [entry.name, card?.printed_name, card?.type_line].some((text) => text?.toLowerCase().includes(q)));
        return (
          <div className="commander-picker-body">
            <p className="text-sm leading-relaxed text-slate-300">Scegli tra le carte già importate. Una copia assume il ruolo di comandante; le altre restano nel mazzo.</p>
            <div className="commander-picker-search">
              <Search aria-hidden="true" className="commander-picker-search-icon" />
              <input
                autoFocus
                type="text"
                aria-label="Cerca comandante nel mazzo"
                placeholder="Nome o tipo di carta…"
                value={commanderQuery}
                onChange={(event) => setCommanderQuery(event.target.value)}
              />
              {commanderQuery && (
                <button
                  type="button"
                  aria-label="Pulisci ricerca"
                  className="commander-picker-search-clear"
                  onClick={() => setCommanderQuery("")}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            {filtered.length ? (
              <div className="grid max-h-[min(56vh,460px)] gap-2.5 overflow-y-auto overflow-x-hidden pr-1 sm:grid-cols-2">
                {filtered.map(({ entry, index, card }) => (
                  <button
                    key={index}
                    type="button"
                    data-selected={entry.commander ? "true" : undefined}
                    className="commander-picker-card"
                    onClick={() => chooseCommander(index)}
                  >
                    <DeckImage card={card} name={entry.name} small className="aspect-[2.5/3.5] w-10 shrink-0 rounded-md" />
                    <span className="min-w-0 flex-1">
                      <b className="block truncate text-sm font-semibold text-slate-100">{card?.printed_name || entry.name}</b>
                      <span className="mt-0.5 block truncate text-xs text-slate-400">{card?.type_line || entry.name} · {entry.quantity}×</span>
                    </span>
                    {entry.commander && (
                      <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                        <Crown className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-slate-700/70 bg-slate-950/60 px-4 py-8 text-center text-sm text-slate-400">
                Nessuna carta nel mazzo corrisponde a &ldquo;{commanderQuery.trim()}&rdquo;.
              </div>
            )}
          </div>
        );
      })()}
    </Modal>
  </div>;
}
