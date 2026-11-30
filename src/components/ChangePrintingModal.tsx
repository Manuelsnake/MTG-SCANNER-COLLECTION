import React, { useEffect, useRef, useState } from "react";
import { Check, Loader2, Search } from "lucide-react";
import { Modal } from "./Modal";
import { CardImage } from "./CardImage";
import { api } from "../services/api";
import { useI18n } from "../i18n";
import {
  extractRateLimitSeconds,
  formatRateLimitNotice,
  isScryfallRateLimitError,
} from "../utils/scryfallRateLimit";
import type { ScryfallSearchResult } from "../types";

interface ChangePrintingModalProps {
  isOpen: boolean;
  onClose: () => void;
  cardName: string;
  oracleId?: string | null;
  printsSearchUri?: string;
  currentSetCode?: string;
  currentCollectorNumber?: string;
  currentScryfallId?: string | null;
  ownedPrintings?: ReadonlySet<string>;
  selectFinish?: boolean;
  selectionHint?: string;
  onSelectPrinting: (printing: ScryfallSearchResult, finish?: string) => void | Promise<void>;
}

export const ChangePrintingModal: React.FC<ChangePrintingModalProps> = ({
  isOpen,
  onClose,
  cardName,
  oracleId,
  printsSearchUri,
  currentSetCode,
  currentCollectorNumber,
  currentScryfallId,
  ownedPrintings,
  selectFinish = false,
  selectionHint,
  onSelectPrinting,
}) => {
  const { t, formatPrice, language } = useI18n();
  const italian = language === "it";
  const [printings, setPrintings] = useState<ScryfallSearchResult[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [filterText, setFilterText] = useState<string>("");
  const [loadError, setLoadError] = useState("");
  const [manualQuery, setManualQuery] = useState("");
  const [manualResults, setManualResults] = useState<ScryfallSearchResult[]>([]);
  const [manualError, setManualError] = useState("");
  const [searching, setSearching] = useState(false);
  const [displayName, setDisplayName] = useState(cardName);
  const [selectionError, setSelectionError] = useState("");
  const [saving, setSaving] = useState(false);
  const [cooldownSecs, setCooldownSecs] = useState(0);
  const selectionBusy = useRef(false);
  const printingRevision = useRef(0);
  const searchRevision = useRef(0);

  useEffect(() => {
    if (cooldownSecs <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSecs((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSecs]);

  const loadPrintings = async (name: string, oracle?: string | null, uri?: string) => {
    const revision = ++printingRevision.current;
    setLoading(true); setLoadError(""); setPrintings([]); setDisplayName(name); setFilterText("");
    try {
      let results: ScryfallSearchResult[] = [];
      let oracleErr: unknown = null;
      if (oracle) {
        try { results = await api.scryfallGetPrintings(oracle, uri); }
        catch (err) {
          oracleErr = err;
          if (isScryfallRateLimitError(err)) throw err;
        }
      }
      if (!results.length && name.trim()) results = await api.scryfallGetPrintingsByName(name);
      if (!results.length && oracleErr) throw oracleErr;
      if (revision === printingRevision.current) setPrintings(results);
    } catch (error) {
      if (revision === printingRevision.current) {
        if (isScryfallRateLimitError(error)) {
          setCooldownSecs(extractRateLimitSeconds(error, 60));
          setLoadError(formatRateLimitNotice(error, italian));
        } else {
          setLoadError(String(error));
        }
      }
    } finally {
      if (revision === printingRevision.current) setLoading(false);
    }
  };

  const searchManually = async () => {
    if (!manualQuery.trim() || searching || cooldownSecs > 0) return;
    const revision = ++searchRevision.current;
    setSearching(true); setManualError("");
    try {
      const results = await api.scryfallSearch(manualQuery.trim(), 1, "any");
      if (revision === searchRevision.current) {
        setManualResults(results);
        if (!results.length) setManualError("Nessuna carta trovata. Prova un altro nome, anche in italiano o inglese.");
      }
    } catch (error) {
      if (revision === searchRevision.current) {
        if (isScryfallRateLimitError(error)) {
          setCooldownSecs(extractRateLimitSeconds(error, 60));
          setManualError(formatRateLimitNotice(error, italian));
        } else {
          setManualError(`Ricerca non riuscita: ${String(error)}`);
        }
      }
    } finally {
      if (revision === searchRevision.current) setSearching(false);
    }
  };

  const select = async (printing: ScryfallSearchResult, finish?: string) => {
    if (selectionBusy.current) return;
    selectionBusy.current = true;
    setSaving(true);
    setSelectionError("");
    try {
      await onSelectPrinting(printing, finish);
      onClose();
    } catch (error) {
      setSelectionError(String(error));
    } finally {
      selectionBusy.current = false;
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setSelectionError("");
    setManualQuery(""); setManualResults([]); setManualError(""); setSearching(false);
    void api.getScryfallRateLimitStatus?.().then((status) => {
      if (status?.blocked && status.retry_after_secs > 0) {
        setCooldownSecs(status.retry_after_secs);
      }
    }).catch(() => {});
    void loadPrintings(cardName, oracleId, printsSearchUri);
    return () => {
      printingRevision.current++;
      searchRevision.current++;
    };
  }, [isOpen, cardName, oracleId, printsSearchUri]);

  if (!isOpen) return null;

  const filteredPrintings = printings.filter((p) => {
    if (!filterText.trim()) return true;
    const q = filterText.toLowerCase();
    return (
      p.set_name.toLowerCase().includes(q) ||
      p.set_code.toLowerCase().includes(q) ||
      p.collector_number.toLowerCase().includes(q) ||
      p.lang?.toLowerCase() === q ||
      (p.released_at && p.released_at.includes(q))
    );
  }).sort((a, b) => Number(ownedPrintings?.has(b.scryfall_id) ?? false) - Number(ownedPrintings?.has(a.scryfall_id) ?? false));

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => { if (!selectionBusy.current) onClose(); }}
      title={`${t("inventory.changePrintingTitle")} — ${displayName || "Ricerca manuale"}`}
      maxWidth="max-w-4xl"
    >
      <div className="space-y-4">
        {selectionHint && <p className="text-sm text-slate-300">{selectionHint}</p>}
        {saving && <p role="status" className="text-xs text-indigo-300">{italian ? "Salvataggio stampa…" : "Saving printing…"}</p>}
        {selectionError && <p role="alert" className="rounded-lg bg-rose-950 p-2 text-sm text-rose-200">{selectionError}</p>}
        <form className="rounded-xl border border-indigo-500/40 bg-indigo-950/20 p-3 space-y-2" onSubmit={(event) => { event.preventDefault(); void searchManually(); }}>
          <label htmlFor="manual-printing-search" className="block text-sm font-semibold text-indigo-100">Cerca la carta manualmente</label>
          <div className="flex gap-2"><input id="manual-printing-search" value={manualQuery} onChange={(event) => setManualQuery(event.target.value)}
            placeholder="Nome italiano, inglese o ricerca Scryfall…" className="min-w-0 flex-1 rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm" />
            <button type="submit" disabled={searching || cooldownSecs > 0 || !manualQuery.trim()} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold disabled:opacity-40">{searching ? "Ricerca…" : cooldownSecs > 0 ? `Attendi ${cooldownSecs}s` : "Cerca carta"}</button></div>
          {cooldownSecs > 0 && (
            <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-950/50 px-3 py-1.5 text-xs text-amber-200">
              {italian ? `Limite richieste Scryfall attivo: pausa di sicurezza per ${cooldownSecs}s. La coda di scansione rimane intatta.` : `Scryfall cooldown active (${cooldownSecs}s). Your scan queue remains intact.`}
            </p>
          )}
          <p className="text-xs text-slate-400">Puoi correggere un titolo letto male o scegliere una carta diversa. La ricerca non aggiunge carte alla collezione.</p>
          {manualError && <p role="alert" className="text-xs text-amber-300">{manualError}</p>}
          {!!manualResults.length && <div className="max-h-64 overflow-auto space-y-2">{manualResults.map((card) => <div key={card.scryfall_id} className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-900 p-2">
            <div className="h-20 w-14 shrink-0 overflow-hidden rounded"><CardImage scryfallId={card.scryfall_id} remoteUrl={card.image_small || card.image_url} alt={card.name} size="small" className="h-full w-full" /></div>
            <div className="min-w-0 flex-1 text-sm"><b>{card.printed_name || card.name}</b><p className="text-xs text-slate-400">{card.name} · {card.set_code.toUpperCase()} #{card.collector_number} · {card.lang?.toUpperCase()}</p></div>
            <button type="button" className="rounded-lg border border-slate-600 px-3 py-2 text-xs" onClick={() => void loadPrintings(card.name, card.oracle_id, card.prints_search_uri || undefined)}>Vedi edizioni</button>
            <button type="button" disabled={saving} className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold disabled:opacity-50" onClick={() => void select(card)}>Usa questa stampa</button>
          </div>)}</div>}
        </form>
        <p className="text-sm text-slate-400">
          {t("inventory.changePrintingDesc")}
        </p>

        {/* Search filter for sets */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filtra per nome espansione, codice (es. LTR), anno..."
            className="w-full pl-9 pr-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        {/* Printings List */}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3 text-slate-400">
            <Loader2 className="w-8 h-8 animate-spin text-indigo-400" />
            <p className="text-sm font-medium">Caricamento edizioni Scryfall...</p>
          </div>
        ) : loadError ? (
          <div role="alert" className="text-sm text-amber-300"><p>Edizioni non disponibili per il titolo rilevato. Cerca la carta manualmente con il campo qui sopra.</p>
            <button type="button" className="mt-2 underline" onClick={() => void loadPrintings(displayName, displayName === cardName ? oracleId : undefined, displayName === cardName ? printsSearchUri : undefined)}>Riprova edizioni</button>
            <details className="mt-2 text-xs text-slate-400"><summary>Dettaglio errore</summary>{loadError}</details></div>
        ) : filteredPrintings.length === 0 ? (
          <div className="text-center py-12 text-slate-400 text-sm">
            Nessuna stampa trovata per i criteri specificati.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 max-h-[60vh] overflow-y-auto pr-1">
            {filteredPrintings.map((p) => {
              const isCurrent = currentScryfallId ? p.scryfall_id === currentScryfallId :
                p.set_code.toLowerCase() === currentSetCode?.toLowerCase() &&
                p.collector_number.toLowerCase() === currentCollectorNumber?.toLowerCase();

              return (
                <div
                  key={p.scryfall_id}
                  role="button"
                  tabIndex={saving ? -1 : 0}
                  aria-disabled={saving}
                  onClick={() => void select(p)}
                  onKeyDown={(event) => {
                    if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                      event.preventDefault();
                      void select(p);
                    }
                  }}
                  className={`flex gap-3 p-2.5 rounded-xl border transition-all cursor-pointer ${
                    isCurrent
                      ? "bg-indigo-950/60 border-indigo-500 ring-1 ring-indigo-500 shadow-md"
                      : "bg-slate-900/80 hover:bg-slate-800/80 border-slate-800 hover:border-slate-700"
                  }`}
                >
                  <div className="w-14 h-20 bg-slate-950 rounded-md overflow-hidden shrink-0 border border-slate-800">
                    <CardImage
                      scryfallId={p.scryfall_id}
                      remoteUrl={p.image_small || p.image_url}
                      alt={p.name}
                      size="small"
                      className="w-full h-full object-cover"
                    />
                  </div>

                  <div className="min-w-0 flex-1 flex flex-col justify-between text-xs">
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-slate-100 uppercase bg-slate-800 px-1.5 py-0.5 rounded text-[10px] border border-slate-700">
                          {p.set_code}
                        </span>
                        <span className="text-slate-400">#{p.collector_number}</span>
                        {p.lang && (
                          <span className="text-[10px] uppercase text-cyan-400 font-mono">
                            {p.lang}
                          </span>
                        )}
                        {ownedPrintings?.has(p.scryfall_id) && <span className="text-emerald-300">In inventario</span>}
                        {isCurrent && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-400 bg-emerald-950/60 px-1 rounded border border-emerald-800">
                            <Check className="w-2.5 h-2.5" /> Attuale
                          </span>
                        )}
                      </div>
                      <p className="font-medium text-slate-200 mt-1 truncate" title={p.set_name}>
                        {p.printed_name || p.name}
                      </p>
                      <p className="text-slate-400 truncate" title={p.set_name}>
                        {p.set_name}
                      </p>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1 border-t border-slate-800/80 pt-1">
                      <span>{p.released_at ? p.released_at.substring(0, 4) : "—"}</span>
                      <span className="font-mono text-emerald-400 font-medium">
                        {formatPrice(p.price_eur)}
                      </span>
                    </div>
                    {selectFinish && <div className="flex flex-wrap gap-1 mt-2">
                      {(p.finishes?.length ? p.finishes : ["nonfoil"]).map((finish) => (
                        <button key={finish} type="button" disabled={saving} className="rounded border border-slate-600 px-1.5 py-1"
                          onClick={(event) => {
                            event.stopPropagation();
                            void select(p, finish);
                          }}>
                          {finish === "nonfoil" ? "Normale" : finish === "foil" ? "Foil" : finish} · {formatPrice(finish === "foil" ? p.price_eur_foil : finish === "etched" ? null : p.price_eur)}
                        </button>
                      ))}
                    </div>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
};
