import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Download,
  FileText,
  Globe,
  ImagePlus,
  Layers,
  Loader2,
  Minus,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api } from "../../services/api";
import {
  collectionTools,
  type DeckPrintPdfResponse,
  type DeckPrintPdfSlot,
  type PrintCardSizePreset,
  type PrintPageFormat,
} from "../../services/collectionTools";
import { CardImage } from "../CardImage";
import { cardFaces } from "../cardFactsData";
import { deckLanguages, parseDeckList, type Deck } from "../../pages/deckList";
import type { ScryfallSearchResult } from "../../types";

type DfcPrintMode = "front" | "back" | "both";

interface PrintProjectItem {
  uid: string;
  name: string;
  oracle_id?: string | null;
  quantity: number;
  isCommander: boolean;
  isSideboard: boolean;
  isBasicLand: boolean;
  language: string;
  officialLangMissing?: boolean;
  dfcMode: DfcPrintMode;
  useTextPlaytest: boolean;
  card?: ScryfallSearchResult;
  customImageDataUrl?: string; // JPEG baseline data URL
  customImageLabel?: string;
}

interface DeckPrintStudioProps {
  decks: Deck[];
  initialDeck?: Deck | null;
  initialCardsMetadata?: ScryfallSearchResult[];
  onClose: () => void;
}

const BASIC_NAMES = new Set([
  "plains",
  "island",
  "swamp",
  "mountain",
  "forest",
  "wastes",
  "pianura",
  "isola",
  "palude",
  "montagna",
  "foresta",
  "snow-covered plains",
  "snow-covered island",
  "snow-covered swamp",
  "snow-covered mountain",
  "snow-covered forest",
]);

function makeUid(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

async function normalizeDataUrlToJpegBase64(dataUrl: string, quality = 0.94): Promise<string | null> {
  if (!dataUrl) return null;
  if (dataUrl.startsWith("data:image/jpeg;base64,")) {
    return dataUrl.slice("data:image/jpeg;base64,".length);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || 488;
        const h = img.naturalHeight || 680;
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = "#0b0f19";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const outUrl = canvas.toDataURL("image/jpeg", quality);
        const idx = outUrl.indexOf("base64,");
        resolve(idx >= 0 ? outUrl.slice(idx + 7) : null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function buildItemsFromDeck(deck: Deck, metadata: ScryfallSearchResult[]): PrintProjectItem[] {
  const byName = new Map<string, ScryfallSearchResult>();
  const byOid = new Map<string, ScryfallSearchResult>();
  for (const m of metadata) {
    byName.set(m.name.trim().toLowerCase(), m);
    if (m.printed_name) byName.set(m.printed_name.trim().toLowerCase(), m);
    if (m.oracle_id) byOid.set(m.oracle_id.toLowerCase(), m);
  }
  const prefLang = deck.display_language || "it";
  return deck.cards.map((entry) => {
    const matched =
      (entry.oracle_id && byOid.get(entry.oracle_id.toLowerCase())) ||
      byName.get(entry.name.trim().toLowerCase());
    return {
      uid: makeUid(),
      name: entry.name,
      oracle_id: entry.oracle_id ?? matched?.oracle_id ?? null,
      quantity: Math.max(1, entry.quantity),
      isCommander: Boolean(entry.commander),
      isSideboard: Boolean(entry.sideboard),
      isBasicLand: BASIC_NAMES.has(entry.name.trim().toLowerCase()),
      language: matched?.lang || prefLang,
      officialLangMissing: false,
      dfcMode: "front",
      useTextPlaytest: false,
      card: matched,
    };
  });
}

export function DeckPrintStudio({
  decks,
  initialDeck,
  initialCardsMetadata = [],
  onClose,
}: DeckPrintStudioProps) {
  const [projectTitle, setProjectTitle] = useState<string>(
    initialDeck?.name ? `${initialDeck.name} (Playtest)` : "Nuova stampa mazzo",
  );
  const [items, setItems] = useState<PrintProjectItem[]>(() =>
    initialDeck ? buildItemsFromDeck(initialDeck, initialCardsMetadata) : [],
  );
  const [selectedDeckId, setSelectedDeckId] = useState<string>(initialDeck?.id || "");
  const [defaultLang, setDefaultLang] = useState<string>(initialDeck?.display_language || "it");

  // Input panels
  const [pasteText, setPasteText] = useState<string>("");
  const [pasteWarnings, setPasteWarnings] = useState<string[]>([]);
  const [manualQuery, setManualQuery] = useState<string>("");
  const [manualResults, setManualResults] = useState<ScryfallSearchResult[]>([]);
  const [searchingManual, setSearchingManual] = useState<boolean>(false);

  // Filters
  const [includeCommander, setIncludeCommander] = useState<boolean>(true);
  const [includeBasics, setIncludeBasics] = useState<boolean>(true);
  const [includeSideboard, setIncludeSideboard] = useState<boolean>(true);
  const [globalTextPlaytest, setGlobalTextPlaytest] = useState<boolean>(false);

  // Language & Printing picker
  const [langBusy, setLangBusy] = useState<boolean>(false);
  const langCancelRef = useRef<boolean>(false);
  const [langStatus, setLangStatus] = useState<string | null>(null);
  const [printingPickerUid, setPrintingPickerUid] = useState<string | null>(null);
  const [printingChoices, setPrintingChoices] = useState<ScryfallSearchResult[]>([]);
  const [loadingPrintings, setLoadingPrintings] = useState<boolean>(false);

  // Page & Physical Geometry Settings
  const [pageFormat, setPageFormat] = useState<PrintPageFormat>("a4");
  const [cardSize, setCardSize] = useState<PrintCardSizePreset>("standard63x88");
  const [marginMm, setMarginMm] = useState<number>(6);
  const [gapMm, setGapMm] = useState<number>(2);
  const [bleedMm, setBleedMm] = useState<number>(0);
  const [cropMarks, setCropMarks] = useState<boolean>(true);
  const [showPageNumbers, setShowPageNumbers] = useState<boolean>(true);
  const [playtestFooter, setPlaytestFooter] = useState<string>("MANATECA PLAYTEST — NON PER TORNEO");

  // Preview pagination & Export
  const [previewPageIdx, setPreviewPageIdx] = useState<number>(0);
  const [exporting, setExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<DeckPrintPdfResponse | null>(null);

  // Pre-resolve metadata locally when loaded from a deck missing card details
  useEffect(() => {
    const unresolved = items.filter((it) => !it.card).map((it) => it.name);
    if (unresolved.length === 0) return;
    let active = true;
    void collectionTools
      .deckCachedCards(Array.from(new Set(unresolved)), [], defaultLang)
      .then((found) => {
        if (!active || found.length === 0) return;
        const map = new Map<string, ScryfallSearchResult>();
        for (const c of found) {
          map.set(c.name.trim().toLowerCase(), c);
          if (c.printed_name) map.set(c.printed_name.trim().toLowerCase(), c);
        }
        setItems((prev) =>
          prev.map((it) => {
            if (it.card) return it;
            const hit = map.get(it.name.trim().toLowerCase());
            return hit
              ? { ...it, card: hit, oracle_id: it.oracle_id ?? hit.oracle_id ?? null }
              : it;
          }),
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [items.length, defaultLang]);

  const loadSavedDeck = useCallback(
    async (deckId: string) => {
      const target = decks.find((d) => d.id === deckId);
      if (!target) return;
      setSelectedDeckId(target.id);
      setProjectTitle(`${target.name} (Playtest)`);
      const lang = target.display_language || defaultLang;
      setDefaultLang(lang);
      const cached = await collectionTools
        .deckCachedCards(
          target.cards.map((c) => c.name),
          target.cards.map((c) => c.scryfall_id).filter((x): x is string => Boolean(x)),
          lang,
        )
        .catch(() => []);
      setItems(buildItemsFromDeck(target, cached));
      setPreviewPageIdx(0);
      setExportResult(null);
    },
    [decks, defaultLang],
  );

  const importTextList = useCallback(
    async (raw: string, sourceTitle?: string) => {
      const { cards: parsed, errors } = parseDeckList(raw);
      if (parsed.length === 0) {
        setPasteWarnings(errors.length > 0 ? errors : ["Nessuna riga valida riconosciuta nella lista fornita."]);
        return;
      }
      setPasteWarnings(errors);

      const cached = await collectionTools
        .deckCachedCards(
          parsed.map((p) => p.name),
          [],
          defaultLang,
        )
        .catch(() => []);
      const map = new Map<string, ScryfallSearchResult>();
      for (const c of cached) {
        map.set(c.name.trim().toLowerCase(), c);
        if (c.printed_name) map.set(c.printed_name.trim().toLowerCase(), c);
      }

      const nextItems: PrintProjectItem[] = parsed.map((entry) => {
        const hit = map.get(entry.name.trim().toLowerCase());
        return {
          uid: makeUid(),
          name: entry.name,
          oracle_id: entry.oracle_id ?? hit?.oracle_id ?? null,
          quantity: entry.quantity,
          isCommander: Boolean(entry.commander),
          isSideboard: Boolean(entry.sideboard),
          isBasicLand: BASIC_NAMES.has(entry.name.trim().toLowerCase()),
          language: hit?.lang || defaultLang,
          officialLangMissing: false,
          dfcMode: "front",
          useTextPlaytest: false,
          card: hit,
        };
      });
      setItems(nextItems);
      if (sourceTitle) setProjectTitle(sourceTitle);
      setPreviewPageIdx(0);
      setExportResult(null);
    },
    [defaultLang],
  );

  const handleImportTxtFile = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      const text = await file.text();
      await importTextList(text, file.name.replace(/\.[^.]+$/, "") + " (Playtest)");
    },
    [importTextList],
  );

  const handleSearchManual = useCallback(async () => {
    if (!manualQuery.trim()) return;
    setSearchingManual(true);
    try {
      const found = await api.scryfallSearch(manualQuery.trim(), 1, defaultLang);
      setManualResults(found.slice(0, 12));
    } catch {
      try {
        const one = await collectionTools.deckFetchCard(manualQuery.trim(), undefined, defaultLang);
        setManualResults([one]);
      } catch {
        setManualResults([]);
      }
    } finally {
      setSearchingManual(false);
    }
  }, [manualQuery, defaultLang]);

  const handleApplyLanguageBatch = useCallback(
    async (targetLang: string) => {
      setDefaultLang(targetLang);
      if (items.length === 0) return;
      setLangBusy(true);
      langCancelRef.current = false;
      setLangStatus(`Ricerca stampe ufficiali in ${targetLang.toUpperCase()} nel rispetto dei limiti Scryfall...`);
      try {
        const uniqueReq = Array.from(
          new Map(
            items.map((it) => [
              it.name.trim().toLowerCase(),
              { name: it.name, oracle_id: it.oracle_id ?? it.card?.oracle_id ?? null },
            ]),
          ).values(),
        );
        const outcomes = await collectionTools.resolvePrintLangBatch(uniqueReq, targetLang);
        if (langCancelRef.current) {
          setLangStatus("Risoluzione lingua annullata dall'utente.");
          return;
        }
        const byName = new Map(outcomes.map((o) => [o.name.trim().toLowerCase(), o]));
        let foundCount = 0;
        let missingCount = 0;
        setItems((prev) =>
          prev.map((it) => {
            const out = byName.get(it.name.trim().toLowerCase());
            if (!out) return it;
            if (out.found && out.card) {
              foundCount += 1;
              return {
                ...it,
                language: targetLang,
                officialLangMissing: false,
                card: out.card,
                oracle_id: out.card.oracle_id ?? it.oracle_id,
              };
            }
            missingCount += 1;
            return {
              ...it,
              language: targetLang,
              officialLangMissing: true,
            };
          }),
        );
        setLangStatus(
          missingCount > 0
            ? `Aggiornate ${foundCount} carte in ${targetLang.toUpperCase()}; ${missingCount} carte non hanno stampa ufficiale in ${targetLang.toUpperCase()} (mantenuta alternativa o modalità playtest testuale).`
            : `Tutte le ${foundCount} carte uniche risolte ufficialmente in ${targetLang.toUpperCase()}.`,
        );
      } catch (err) {
        setLangStatus(`Avviso risoluzione lingua: ${String(err)}`);
      } finally {
        setLangBusy(false);
      }
    },
    [items],
  );

  const handleOpenPrintingPicker = useCallback(async (item: PrintProjectItem) => {
    setPrintingPickerUid(item.uid);
    setLoadingPrintings(true);
    try {
      const list = await api.scryfallGetPrintingsByName(item.name);
      setPrintingChoices(list);
    } catch {
      setPrintingChoices([]);
    } finally {
      setLoadingPrintings(false);
    }
  }, []);

  const handleUploadCustomImage = useCallback(async (uid: string, file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const rawUrl = typeof reader.result === "string" ? reader.result : "";
      const jpegB64 = await normalizeDataUrlToJpegBase64(rawUrl, 0.94);
      if (!jpegB64) return;
      setItems((prev) =>
        prev.map((it) =>
          it.uid === uid
            ? {
                ...it,
                customImageDataUrl: `data:image/jpeg;base64,${jpegB64}`,
                customImageLabel: file.name,
                useTextPlaytest: false,
              }
            : it,
        ),
      );
    };
    reader.readAsDataURL(file);
  }, []);

  // Build printable slots (expanding DFC "both" faces cleanly and applying filters)
  const printableSlots = useMemo(() => {
    const out: {
      slot: DeckPrintPdfSlot;
      uid: string;
      previewCard?: ScryfallSearchResult;
      customDataUrl?: string;
      faceIdx: number;
    }[] = [];

    for (const item of items) {
      if (item.quantity <= 0) continue;
      if (!includeCommander && item.isCommander) continue;
      if (!includeSideboard && item.isSideboard) continue;
      if (!includeBasics && item.isBasicLand) continue;

      const faces = item.card ? cardFaces(item.card) : [];
      const isDfc =
        faces.length >= 2 &&
        faces.some((f) => Boolean(f.image_uris?.normal || f.image_uris?.small));
      const useText = globalTextPlaytest || item.useTextPlaytest;

      const pushFace = (faceIdx: number, faceTitleSuffix?: string) => {
        const face = faces[faceIdx];
        const title =
          (face?.printed_name || face?.name || item.card?.printed_name || item.name) +
          (faceTitleSuffix ? ` (${faceTitleSuffix})` : "");
        const pt =
          item.card?.power && item.card?.toughness
            ? `${item.card.power}/${item.card.toughness}`
            : null;
        out.push({
          uid: `${item.uid}-f${faceIdx}`,
          previewCard: item.card,
          customDataUrl: item.customImageDataUrl,
          faceIdx,
          slot: {
            title,
            subtitle: item.card?.name !== title ? item.card?.name : null,
            mana_cost: face?.mana_cost ?? item.card?.mana_cost ?? null,
            type_line: face?.type_line ?? item.card?.type_line ?? null,
            oracle_text: face?.printed_text ?? face?.oracle_text ?? item.card?.printed_text ?? item.card?.oracle_text ?? null,
            power_toughness: pt,
            face_label: faceTitleSuffix ?? null,
            quantity: item.quantity,
            scryfall_id: item.card?.scryfall_id ?? null,
            image_url:
              face?.image_uris?.normal ??
              face?.image_uris?.small ??
              item.card?.image_url ??
              item.card?.image_small ??
              null,
            jpeg_base64: null,
            render_mode: useText ? "text_playtest" : "card_image",
          },
        });
      };

      if (isDfc && item.dfcMode === "both" && !item.customImageDataUrl) {
        pushFace(0, "Fronte");
        pushFace(1, "Retro");
      } else if (isDfc && item.dfcMode === "back" && !item.customImageDataUrl) {
        pushFace(1, "Retro");
      } else {
        pushFace(0);
      }
    }
    return out;
  }, [items, includeCommander, includeSideboard, includeBasics, globalTextPlaytest]);

  // Expand into individual pages for accurate physical grid preview
  const expandedCards = useMemo(() => {
    const flat: (typeof printableSlots)[number][] = [];
    for (const s of printableSlots) {
      for (let q = 0; q < s.slot.quantity; q += 1) {
        flat.push(s);
      }
    }
    return flat;
  }, [printableSlots]);

  const gridMetrics = useMemo(() => {
    const pageW = pageFormat === "a4" ? 210 : 215.9;
    const pageH = pageFormat === "a4" ? 297 : 279.4;
    const cardW = cardSize === "standard63x88" ? 63 : 62;
    const cardH = cardSize === "standard63x88" ? 88 : 87;
    const m = Math.max(2, Math.min(35, marginMm));
    const g = Math.max(0, Math.min(20, gapMm));
    const b = Math.max(0, Math.min(5, bleedMm));
    const cols = Math.max(1, Math.min(3, Math.floor((pageW - 2 * m + g) / (cardW + 2 * b + g))));
    const rows = Math.max(1, Math.min(3, Math.floor((pageH - 2 * m + g) / (cardH + 2 * b + g))));
    const perPage = cols * rows;
    const pages = Math.max(1, Math.ceil(expandedCards.length / perPage));
    return { pageW, pageH, cardW, cardH, cols, rows, perPage, pages };
  }, [pageFormat, cardSize, marginMm, gapMm, bleedMm, expandedCards.length]);

  const safePreviewPage = Math.min(previewPageIdx, gridMetrics.pages - 1);
  const currentPageCards = useMemo(() => {
    const start = safePreviewPage * gridMetrics.perPage;
    return expandedCards.slice(start, start + gridMetrics.perPage);
  }, [expandedCards, safePreviewPage, gridMetrics.perPage]);

  const handleExportPdf = useCallback(async () => {
    if (printableSlots.length === 0) {
      setExportError("Aggiungi almeno una carta al progetto di stampa prima di esportare il PDF.");
      return;
    }
    setExporting(true);
    setExportError(null);
    setExportResult(null);
    setExportProgress("Preparazione e normalizzazione immagini carte...");

    try {
      const preparedSlots: DeckPrintPdfSlot[] = [];
      const jpegCache = new Map<string, string | null>();

      for (let idx = 0; idx < printableSlots.length; idx += 1) {
        const entry = printableSlots[idx];
        let jpegB64: string | null = null;

        if (entry.slot.render_mode === "card_image") {
          if (entry.customDataUrl) {
            const commaIdx = entry.customDataUrl.indexOf("base64,");
            jpegB64 = commaIdx >= 0 ? entry.customDataUrl.slice(commaIdx + 7) : null;
          } else {
            const cacheKey = `${entry.slot.scryfall_id || ""}::${entry.slot.image_url || ""}`;
            if (jpegCache.has(cacheKey)) {
              jpegB64 = jpegCache.get(cacheKey) ?? null;
            } else {
              setExportProgress(
                `Acquisizione immagine ${idx + 1}/${printableSlots.length}: ${entry.slot.title}...`,
              );
              let rawDataUrl: string | null = null;
              if (entry.slot.scryfall_id && entry.faceIdx === 0) {
                rawDataUrl = await api
                  .getCardImage(entry.slot.scryfall_id, entry.slot.image_url ?? undefined, "normal")
                  .catch(() => null);
              }
              if (rawDataUrl) {
                jpegB64 = await normalizeDataUrlToJpegBase64(rawDataUrl, 0.94);
              }
              jpegCache.set(cacheKey, jpegB64);
            }
          }
        }

        preparedSlots.push({
          ...entry.slot,
          jpeg_base64: jpegB64,
        });
      }

      setExportProgress("Generazione PDF multipagina a scala fisica 1:1...");
      const res = await collectionTools.exportDeckPrintPdf({
        project_title: projectTitle.trim() || "ManaTeca Playtest",
        page_format: pageFormat,
        card_size: cardSize,
        margin_mm: marginMm,
        gap_mm: gapMm,
        bleed_mm: bleedMm,
        crop_marks: cropMarks,
        show_page_numbers: showPageNumbers,
        playtest_footer_text: playtestFooter,
        output_filename: projectTitle.trim() || "ManaTeca_Playtest",
        return_base64: true,
        slots: preparedSlots,
      });

      setExportResult(res);
      setExportProgress(null);
    } catch (err) {
      setExportError(String(err));
      setExportProgress(null);
    } finally {
      setExporting(false);
    }
  }, [
    printableSlots,
    projectTitle,
    pageFormat,
    cardSize,
    marginMm,
    gapMm,
    bleedMm,
    cropMarks,
    showPageNumbers,
    playtestFooter,
  ]);

  const pdfDownloadUrl = useMemo(() => {
    if (!exportResult?.pdf_base64) return null;
    try {
      const binStr = atob(exportResult.pdf_base64);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i += 1) {
        bytes[i] = binStr.charCodeAt(i);
      }
      return URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    } catch {
      return null;
    }
  }, [exportResult]);

  useEffect(() => {
    return () => {
      if (pdfDownloadUrl) URL.revokeObjectURL(pdfDownloadUrl);
    };
  }, [pdfDownloadUrl]);

  const pickerItem = useMemo(
    () => items.find((i) => i.uid === printingPickerUid) ?? null,
    [items, printingPickerUid],
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-3 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Stampa mazzo ed esportazione PDF"
    >
      <div className="flex h-full max-h-[94vh] w-full max-w-7xl flex-col overflow-hidden rounded-2xl border border-amber-500/45 bg-slate-950 shadow-2xl">
        {/* Studio Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/90 px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-base font-bold text-amber-100">
              <Printer className="h-5 w-5 text-amber-300 shrink-0" />
              Stampa mazzo · Studio Playtest PDF (Scala Reale 1:1)
            </h2>
            <p className="text-xs text-slate-400">
              Progetto isolato dal mazzo salvato: nessuna modifica qui altera i tuoi mazzi o la collezione.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-print-action="export-pdf"
              disabled={exporting || expandedCards.length === 0}
              onClick={() => void handleExportPdf()}
              className="inline-flex items-center gap-2 rounded-lg border border-amber-400 bg-gradient-to-r from-amber-600/40 to-amber-500/25 px-4 py-2 text-xs font-semibold text-amber-100 hover:from-amber-500/50 disabled:opacity-45"
            >
              {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
              Esporta PDF ({gridMetrics.pages} pag · {expandedCards.length} carte)
            </button>
            <button
              type="button"
              aria-label="Chiudi Stampa mazzo"
              onClick={onClose}
              className="rounded-lg border border-slate-700 p-2 text-slate-300 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Export Status Banner */}
        {(exportProgress || exportError || exportResult) && (
          <div className="border-b border-slate-800 bg-slate-900/70 px-5 py-2.5 text-xs">
            {exportProgress && (
              <div className="flex items-center gap-2 text-sky-200">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {exportProgress}
              </div>
            )}
            {exportError && (
              <div className="flex items-center gap-2 text-rose-200">
                <AlertTriangle className="h-4 w-4 text-rose-300 shrink-0" />
                {exportError}
              </div>
            )}
            {exportResult && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-emerald-200">
                <span className="inline-flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0" />
                  PDF esportato in <strong>{exportResult.file_path}</strong> ({exportResult.grid.total_pages}{" "}
                  pagine · {exportResult.grid.total_cards} carte ·{" "}
                  {(exportResult.bytes_len / 1024).toFixed(0)} KB ·{" "}
                  {exportResult.unique_images_embedded} immagini uniche ·{" "}
                  {exportResult.text_fallback_slots} schede testuali playtest)
                </span>
                {pdfDownloadUrl && (
                  <a
                    href={pdfDownloadUrl}
                    download={`${projectTitle.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/60 bg-emerald-500/20 px-3 py-1 font-semibold text-emerald-100 hover:bg-emerald-500/30"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Scarica copia PDF
                  </a>
                )}
              </div>
            )}
          </div>
        )}

        {/* Two-column Workspace */}
        <div className="grid flex-1 min-h-0 lg:grid-cols-[minmax(420px,1.15fr)_minmax(340px,1fr)]">
          {/* LEFT: Inputs, List Management, Language & Printings */}
          <div className="overflow-y-auto border-r border-slate-800 p-4 space-y-4">
            {/* Project name & Input Modes */}
            <section className="rounded-xl border border-slate-800 bg-slate-900/55 p-3.5 space-y-3">
              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="text-xs text-slate-300 space-y-1">
                  <span>Titolo progetto stampa</span>
                  <input
                    type="text"
                    value={projectTitle}
                    onChange={(e) => setProjectTitle(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                </label>
                <label className="text-xs text-slate-300 space-y-1">
                  <span>Carica mazzo salvato</span>
                  <select
                    value={selectedDeckId}
                    onChange={(e) => {
                      if (e.target.value) void loadSavedDeck(e.target.value);
                    }}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  >
                    <option value="">Seleziona mazzo ManaTeca...</option>
                    {decks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.cards.reduce((s, c) => s + c.quantity, 0)} carte)
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Paste & File TXT import */}
              <details className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-xs">
                <summary className="cursor-pointer font-semibold text-amber-200 inline-flex items-center gap-1.5">
                  <Upload className="h-3.5 w-3.5" />
                  Importa file .TXT o incolla lista testuale
                </summary>
                <div className="mt-2.5 space-y-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-200 hover:border-amber-400/50">
                    <Upload className="h-3.5 w-3.5" />
                    Carica file .TXT / decklist
                    <input
                      type="file"
                      accept=".txt,text/plain"
                      className="sr-only"
                      onChange={(e) => {
                        void handleImportTxtFile(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <textarea
                    rows={4}
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    placeholder={"Incolla una lista (es.\n1 Sol Ring\n4 Lightning Bolt\nSideboard\n2 Negate)"}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-xs font-mono text-slate-100"
                  />
                  {pasteWarnings.length > 0 && (
                    <div className="rounded border border-amber-500/45 bg-amber-950/30 p-2 text-[11px] text-amber-200">
                      Righe ignorate: {pasteWarnings.join(" · ")}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={!pasteText.trim()}
                    onClick={() => void importTextList(pasteText, "Lista importata (Playtest)")}
                    className="rounded-lg border border-amber-400/55 bg-amber-500/20 px-3 py-1.5 font-semibold text-amber-100 disabled:opacity-40"
                  >
                    Carica lista in Stampa mazzo
                  </button>
                </div>
              </details>

              {/* Manual card search & add */}
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={manualQuery}
                  onChange={(e) => setManualQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleSearchManual();
                  }}
                  placeholder="Cerca e aggiungi una carta al progetto di stampa..."
                  className="flex-1 min-w-[200px] rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                />
                <button
                  type="button"
                  disabled={searchingManual}
                  onClick={() => void handleSearchManual()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-100 hover:border-amber-400/50"
                >
                  {searchingManual ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                  Cerca
                </button>
              </div>
              {manualResults.length > 0 && (
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                  {manualResults.map((c) => (
                    <button
                      key={c.scryfall_id}
                      type="button"
                      onClick={() => {
                        setItems((prev) => [
                          ...prev,
                          {
                            uid: makeUid(),
                            name: c.name,
                            oracle_id: c.oracle_id ?? null,
                            quantity: 1,
                            isCommander: false,
                            isSideboard: false,
                            isBasicLand: BASIC_NAMES.has(c.name.trim().toLowerCase()),
                            language: c.lang || defaultLang,
                            officialLangMissing: false,
                            dfcMode: "front",
                            useTextPlaytest: false,
                            card: c,
                          },
                        ]);
                      }}
                      className="rounded border border-sky-400/45 bg-sky-500/15 px-2 py-1 text-[11px] text-sky-100 hover:bg-sky-500/25"
                    >
                      + {c.printed_name || c.name} ({c.set_code.toUpperCase()} · {(c.lang || defaultLang).toUpperCase()})
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Batch Language Resolution & Global Filters */}
            <section className="rounded-xl border border-slate-800 bg-slate-900/55 p-3.5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-slate-300 font-semibold">
                    <Globe className="h-3.5 w-3.5 text-sky-300" />
                    Lingua stampa:
                  </span>
                  <select
                    value={defaultLang}
                    onChange={(e) => setDefaultLang(e.target.value)}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
                  >
                    {Object.entries(deckLanguages).map(([code, label]) => (
                      <option key={code} value={code}>
                        {code.toUpperCase()} · {label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={langBusy || items.length === 0}
                    onClick={() => void handleApplyLanguageBatch(defaultLang)}
                    className="rounded-lg border border-sky-400/55 bg-sky-500/20 px-2.5 py-1 font-medium text-sky-100 hover:bg-sky-500/30 disabled:opacity-40"
                  >
                    {langBusy ? "Risoluzione Scryfall..." : "Applica lingua a tutto il mazzo"}
                  </button>
                  {langBusy && (
                    <button
                      type="button"
                      onClick={() => {
                        langCancelRef.current = true;
                      }}
                      className="rounded border border-rose-400/60 px-2 py-1 text-rose-200"
                    >
                      Annulla
                    </button>
                  )}
                </div>
              </div>
              {langStatus && <p className="text-[11px] text-sky-200">{langStatus}</p>}

              <div className="flex flex-wrap gap-3 pt-1 text-[11px] text-slate-300">
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={includeCommander} onChange={(e) => setIncludeCommander(e.target.checked)} />
                  Includi Comandante
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={includeBasics} onChange={(e) => setIncludeBasics(e.target.checked)} />
                  Includi Terre Base
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={includeSideboard} onChange={(e) => setIncludeSideboard(e.target.checked)} />
                  Includi Sideboard
                </label>
                <label className="inline-flex items-center gap-1.5 text-amber-200">
                  <input type="checkbox" checked={globalTextPlaytest} onChange={(e) => setGlobalTextPlaytest(e.target.checked)} />
                  Modalità playtest testuale originale
                </label>
              </div>
            </section>

            {/* Card List */}
            <section className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Carte nel progetto ({items.length} voci · {expandedCards.length} copie da stampare)</span>
                {items.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setItems([])}
                    className="text-rose-300 hover:underline"
                  >
                    Svuota lista
                  </button>
                )}
              </div>
              <div className="max-h-[420px] overflow-y-auto rounded-xl border border-slate-800 divide-y divide-slate-800/70">
                {items.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    Carica un mazzo salvato, importa un file .TXT oppure cerca e aggiungi singole carte.
                  </div>
                ) : (
                  items.map((item) => {
                    const faces = item.card ? cardFaces(item.card) : [];
                    const isDfc =
                      faces.length >= 2 &&
                      faces.some((f) => Boolean(f.image_uris?.normal || f.image_uris?.small));
                    return (
                      <div key={item.uid} className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/75 p-2.5 text-xs">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <div className="h-12 w-9 shrink-0 overflow-hidden rounded border border-slate-700 bg-slate-900">
                            {item.customImageDataUrl ? (
                              <img src={item.customImageDataUrl} alt={item.name} className="h-full w-full object-cover" />
                            ) : (
                              <CardImage
                                scryfallId={item.card?.scryfall_id}
                                remoteUrl={item.card?.image_small || item.card?.image_url}
                                size="small"
                                alt={item.name}
                                className="h-full w-full"
                              />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-100 truncate">
                              {item.card?.printed_name || item.name}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                              <span>{item.card?.set_code ? `${item.card.set_code.toUpperCase()} (${(item.card.lang || item.language).toUpperCase()})` : `Lingua target: ${item.language.toUpperCase()}`}</span>
                              {item.officialLangMissing && (
                                <span className="rounded border border-amber-400/50 bg-amber-500/15 px-1 text-amber-200">
                                  Stampa ufficiale in {item.language.toUpperCase()} non esistente
                                </span>
                              )}
                              {item.customImageLabel && (
                                <span className="rounded border border-emerald-400/50 bg-emerald-500/15 px-1 text-emerald-200">
                                  Img personale
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          {isDfc && (
                            <select
                              aria-label={`Facce carta bifronte ${item.name}`}
                              value={item.dfcMode}
                              onChange={(e) =>
                                setItems((prev) =>
                                  prev.map((x) => (x.uid === item.uid ? { ...x, dfcMode: e.target.value as DfcPrintMode } : x)),
                                )
                              }
                              className="rounded border border-indigo-400/50 bg-indigo-950/60 px-1.5 py-1 text-[10px] text-indigo-100"
                            >
                              <option value="front">DFC: Fronte</option>
                              <option value="back">DFC: Retro</option>
                              <option value="both">DFC: Entrambi</option>
                            </select>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleOpenPrintingPicker(item)}
                            className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] text-slate-200 hover:border-amber-400/60 inline-flex items-center gap-1"
                            title="Scegli stampa/lingua o ristampa"
                          >
                            <ArrowLeftRight className="h-3 w-3" />
                            Stampa
                          </button>
                          <label
                            className="cursor-pointer rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] text-slate-200 hover:border-sky-400/60 inline-flex items-center gap-1"
                            title="Usa immagine personale autorizzata (PNG/JPG/WebP)"
                          >
                            <ImagePlus className="h-3 w-3" />
                            Img
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              className="sr-only"
                              onChange={(e) => {
                                void handleUploadCustomImage(item.uid, e.target.files?.[0]);
                                e.target.value = "";
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setItems((prev) =>
                                prev.map((x) => (x.uid === item.uid ? { ...x, useTextPlaytest: !x.useTextPlaytest } : x)),
                              )
                            }
                            className={`rounded border px-1.5 py-1 text-[10px] ${
                              item.useTextPlaytest
                                ? "border-amber-400 bg-amber-500/20 text-amber-100"
                                : "border-slate-700 bg-slate-900 text-slate-400"
                            }`}
                            title="Alterna scheda grafica testuale playtest"
                          >
                            Testo
                          </button>
                          <button
                            type="button"
                            aria-label={`Diminuisci ${item.name}`}
                            onClick={() =>
                              setItems((prev) =>
                                prev.map((x) => (x.uid === item.uid ? { ...x, quantity: Math.max(1, x.quantity - 1) } : x)),
                              )
                            }
                            className="rounded border border-slate-700 bg-slate-900 p-1 text-slate-300"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="w-5 text-center font-mono text-amber-200">{item.quantity}</span>
                          <button
                            type="button"
                            aria-label={`Aumenta ${item.name}`}
                            onClick={() =>
                              setItems((prev) =>
                                prev.map((x) => (x.uid === item.uid ? { ...x, quantity: Math.min(99, x.quantity + 1) } : x)),
                              )
                            }
                            className="rounded border border-slate-700 bg-slate-900 p-1 text-slate-300"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Rimuovi ${item.name}`}
                            onClick={() => setItems((prev) => prev.filter((x) => x.uid !== item.uid))}
                            className="rounded border border-slate-700 bg-slate-900 p-1 text-rose-300"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>

          {/* RIGHT: Layout Options & Accurate Visual Page Preview */}
          <div className="overflow-y-auto bg-slate-950/70 p-4 space-y-4">
            <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-3 text-xs">
              <h3 className="font-semibold text-amber-100 inline-flex items-center gap-1.5">
                <Layers className="h-4 w-4 text-amber-300" />
                Impaginazione Fisica (Scala esatta 1:1)
              </h3>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="text-slate-300 space-y-1">
                  <span>Formato foglio</span>
                  <select
                    value={pageFormat}
                    onChange={(e) => setPageFormat(e.target.value as PrintPageFormat)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                  >
                    <option value="a4">A4 (210 × 297 mm)</option>
                    <option value="letter">US Letter (215,9 × 279,4 mm)</option>
                  </select>
                </label>
                <label className="text-slate-300 space-y-1">
                  <span>Dimensioni carta</span>
                  <select
                    value={cardSize}
                    onChange={(e) => setCardSize(e.target.value as PrintCardSizePreset)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                  >
                    <option value="standard63x88">Standard Magic (63 × 88 mm)</option>
                    <option value="snug62x87">Interno bustina (62 × 87 mm)</option>
                  </select>
                </label>
                <label className="text-slate-300 space-y-1">
                  <span>Margine foglio (mm)</span>
                  <input
                    type="number"
                    min={2}
                    max={30}
                    step={0.5}
                    value={marginMm}
                    onChange={(e) => setMarginMm(Number(e.target.value) || 6)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                  />
                </label>
                <label className="text-slate-300 space-y-1">
                  <span>Spaziatura carte (mm)</span>
                  <input
                    type="number"
                    min={0}
                    max={15}
                    step={0.5}
                    value={gapMm}
                    onChange={(e) => setGapMm(Number(e.target.value) || 0)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                  />
                </label>
                <label className="text-slate-300 space-y-1">
                  <span>Abbondanza / Bleed (mm)</span>
                  <input
                    type="number"
                    min={0}
                    max={3}
                    step={0.5}
                    value={bleedMm}
                    onChange={(e) => setBleedMm(Number(e.target.value) || 0)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                  />
                </label>
                <label className="text-slate-300 space-y-1">
                  <span>Dicitura playtest obbligatoria</span>
                  <input
                    type="text"
                    value={playtestFooter}
                    onChange={(e) => setPlaytestFooter(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-3 text-[11px] text-slate-300">
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={cropMarks} onChange={(e) => setCropMarks(e.target.checked)} />
                  Segni di taglio
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={showPageNumbers} onChange={(e) => setShowPageNumbers(e.target.checked)} />
                  Intestazione &amp; numeri pagina
                </label>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/75 px-3 py-1.5 text-[11px] text-sky-200">
                Griglia calcolata automaticamente a scala reale: <strong>{gridMetrics.cols}×{gridMetrics.rows}</strong>{" "}
                ({gridMetrics.perPage} carte/pagina) · Totale <strong>{gridMetrics.pages}</strong> pagine.
              </div>
            </section>

            {/* Visual Page Preview */}
            <section className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span className="font-semibold">
                  Anteprima pagina {safePreviewPage + 1} / {gridMetrics.pages}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePreviewPage === 0}
                    onClick={() => setPreviewPageIdx((p) => Math.max(0, p - 1))}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 disabled:opacity-40"
                  >
                    Prec.
                  </button>
                  <button
                    type="button"
                    disabled={safePreviewPage + 1 >= gridMetrics.pages}
                    onClick={() => setPreviewPageIdx((p) => Math.min(gridMetrics.pages - 1, p + 1))}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 disabled:opacity-40"
                  >
                    Succ.
                  </button>
                </div>
              </div>

              <div
                className="mx-auto w-full max-w-[440px] rounded-xl border border-slate-700 bg-white p-3 shadow-2xl"
                style={{ aspectRatio: `${gridMetrics.pageW} / ${gridMetrics.pageH}` }}
              >
                <div
                  className="grid h-full w-full place-items-center"
                  style={{
                    gridTemplateColumns: `repeat(${gridMetrics.cols}, minmax(0, 1fr))`,
                    gridTemplateRows: `repeat(${gridMetrics.rows}, minmax(0, 1fr))`,
                    gap: `${Math.max(2, gapMm * 1.5)}px`,
                  }}
                >
                  {currentPageCards.map((entry, idx) => (
                    <div
                      key={`${entry.uid}-${idx}`}
                      className="relative flex flex-col justify-between overflow-hidden rounded-[4px] border border-slate-400 bg-slate-100 text-slate-900 shadow-sm"
                      style={{
                        width: "100%",
                        maxHeight: "100%",
                        aspectRatio: `${gridMetrics.cardW} / ${gridMetrics.cardH}`,
                      }}
                    >
                      {entry.slot.render_mode === "card_image" && (entry.customDataUrl || entry.slot.image_url) ? (
                        entry.customDataUrl ? (
                          <img src={entry.customDataUrl} alt={entry.slot.title} className="h-full w-full object-cover" />
                        ) : (
                          <CardImage
                            scryfallId={entry.slot.scryfall_id}
                            remoteUrl={entry.slot.image_url}
                            size="normal"
                            alt={entry.slot.title}
                            className="h-full w-full"
                          />
                        )
                      ) : (
                        <div className="flex h-full flex-col justify-between p-1.5 text-[7px] leading-tight">
                          <div className="rounded bg-slate-800 px-1 py-0.5 font-bold text-white truncate">
                            {entry.slot.title}
                          </div>
                          <div className="font-semibold text-slate-700 truncate">
                            {entry.slot.type_line || "Playtest Originale"}
                          </div>
                          <div className="flex-1 overflow-hidden text-[6px] text-slate-600">
                            {entry.slot.oracle_text || "Scheda testuale playtest generata da ManaTeca."}
                          </div>
                        </div>
                      )}
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-slate-950/90 px-1 py-0.5 text-center text-[5px] font-bold tracking-tight text-white">
                        {playtestFooter || "MANATECA PLAYTEST"}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>

      {/* Printing & Language Picker Modal per Carta */}
      {pickerItem && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/85 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl rounded-2xl border border-amber-400/50 bg-slate-950 p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-amber-100">
                Scegli stampa o lingua per: {pickerItem.name}
              </h4>
              <button
                type="button"
                onClick={() => setPrintingPickerUid(null)}
                className="rounded border border-slate-700 p-1 text-slate-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {loadingPrintings ? (
              <div className="flex items-center gap-2 py-8 justify-center text-xs text-slate-300">
                <Loader2 className="h-4 w-4 animate-spin" />
                Caricamento ristampe ufficiali...
              </div>
            ) : printingChoices.length === 0 ? (
              <p className="text-xs text-slate-400 py-4">
                Nessuna ristampa trovata al momento per questa carta.
              </p>
            ) : (
              <div className="grid max-h-[60vh] gap-2 overflow-y-auto sm:grid-cols-3">
                {printingChoices.map((choice) => (
                  <button
                    key={choice.scryfall_id}
                    type="button"
                    onClick={() => {
                      setItems((prev) =>
                        prev.map((x) =>
                          x.uid === pickerItem.uid
                            ? {
                                ...x,
                                card: choice,
                                oracle_id: choice.oracle_id ?? x.oracle_id,
                                language: choice.lang || defaultLang,
                                officialLangMissing: false,
                                customImageDataUrl: undefined,
                                customImageLabel: undefined,
                              }
                            : x,
                        ),
                      );
                      setPrintingPickerUid(null);
                    }}
                    className="rounded-lg border border-slate-800 bg-slate-900/75 p-2 text-left text-xs hover:border-amber-400"
                  >
                    <div className="mb-1.5 h-36 w-full overflow-hidden rounded bg-slate-950">
                      <CardImage
                        scryfallId={choice.scryfall_id}
                        remoteUrl={choice.image_small || choice.image_url}
                        size="small"
                        alt={choice.printed_name || choice.name}
                        className="h-full w-full"
                      />
                    </div>
                    <div className="font-semibold text-slate-100 truncate">
                      {choice.printed_name || choice.name}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {choice.set_code.toUpperCase()} #{choice.collector_number} · {(choice.lang || defaultLang).toUpperCase()}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
