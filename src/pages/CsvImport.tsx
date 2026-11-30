import { useState } from "react";
import { collectionTools } from "../services/collectionTools";
import { api } from "../services/api";
import type { CollectionSummary, InventoryItemDetail, ScryfallSearchResult } from "../types";
import { acceptsPrinting, csvFields, csvInventoryInput, downloadCardFile, inventoryCardTable, mapCsvColumns, mapCsvRow, parseCollectionCsv, parseCollectionText, type CsvField, type CsvMapping, type CsvRecord, type CsvRow } from "./collectionCsv";

type Result = { row: CsvRow; candidates: ScryfallSearchResult[]; selected: string; reason: string };
const labels: Record<CsvField, string> = { id: "ID Scryfall", set: "Set", number: "Numero", name: "Nome", quantity: "Quantità", finish: "Finitura", condition: "Condizione", language: "Lingua" };
const control = "rounded bg-slate-800 border border-slate-600 px-2 py-1 text-sm";
export function InventoryTransfer({ items, collections, target, onRefresh }: {
  items: InventoryItemDetail[];
  collections: CollectionSummary[];
  target?: CollectionSummary;
  onRefresh: () => Promise<void>;
}) {
  const name = target?.name ?? "Inventario ManaTeca";
  return <details className="mb-4 rounded-xl border border-slate-700 bg-slate-900">
    <summary className="cursor-pointer p-3 font-semibold">Importa / esporta {target ? "collezione" : "inventario"}</summary>
    <div className="space-y-3 px-3 pb-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className={control} disabled={!items.length} onClick={() => downloadCardFile(name, "csv", inventoryCardTable(items))}>Esporta CSV</button>
        <button className={control} disabled={!items.length} onClick={() => downloadCardFile(name, "txt", inventoryCardTable(items, "\t"))}>Esporta testo</button>
        <span className="text-xs text-slate-400">{items.length} voci · stampa, quantità, finitura, condizione e lingua</span>
      </div>
      <CsvImport key={target?.id ?? "inventory"} collections={collections} target={target} onRefresh={onRefresh} />
    </div>
  </details>;
}

function CsvImport({ collections, target, onRefresh }: { collections: CollectionSummary[]; target?: CollectionSummary; onRefresh: () => Promise<void> }) {
  const [headers, setHeaders] = useState<string[]>([]);
  const [records, setRecords] = useState<CsvRecord[]>([]);
  const [mapping, setMapping] = useState<CsvMapping>();
  const [format, setFormat] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [collection, setCollection] = useState(target?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState(() => crypto.randomUUID());
  const [saved, setSaved] = useState(0);
  const [pastedText, setPastedText] = useState("");
  const [reviewQuery, setReviewQuery] = useState<Record<number, string>>({});
  const prepare = (text: string, plainText: boolean) => {
    const parsed = plainText ? parseCollectionText(text) : parseCollectionCsv(text);
    const detected = mapCsvColumns(parsed.headers);
    setHeaders(parsed.headers); setRecords(parsed.rows); setMapping(detected.mapping);
    setFormat(plainText ? "Testo" : detected.format);
    setResults([]); setSaved(0); setProgress(""); setReviewQuery({});
    setReceipt(crypto.randomUUID()); setError("");
  };
  const load = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > 12_000_000) throw new Error("File superiore a 12 MB");
      prepare(await file.text(), /\.txt$/i.test(file.name));
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };
  const resolve = async () => {
    if (!mapping) return;
    setBusy(true); setError(""); setReceipt(crypto.randomUUID());
    const next: Result[] = [];
    for (const [i, record] of records.entries()) {
      const row = mapCsvRow(record, mapping, headers.length);
      let candidates: ScryfallSearchResult[] = [];
      let selected = "";
      let reason = row.errors.join(", ");
      if (!reason) {
        try {
          const [source, found] = await collectionTools.resolve(row);
          candidates = found.filter((card) => acceptsPrinting(row, card));
          if ((source === "id" || source === "printing") && candidates.length === 1) selected = candidates[0].scryfall_id;
          else reason = candidates.length ? "Seleziona la stampa" : "Nessuna stampa corrispondente";
        } catch (e) { reason = String(e); }
      }
      next.push({ row, candidates, selected, reason });
      setProgress(`Analizzate ${i + 1} / ${records.length}`);
    }
    setResults(next); setBusy(false); setProgress("");
  };
  const selected = results.filter((item) => item.selected && !item.row.errors.length);
  const searchReview = async (index: number) => {
    const item = results[index];
    const query = reviewQuery[item.row.line] ?? item.row.name;
    if (!query.trim()) return;
    setBusy(true); setError("");
    try {
      const found = await api.scryfallSearch(query, 1, item.row.language || "any", null, null, "prints");
      setReceipt(crypto.randomUUID());
      setResults((old) => old.map((value, i) => i === index
        ? { ...value, candidates: found.filter((card) => acceptsPrinting(value.row, card)), selected: "", reason: "Seleziona la stampa" }
        : value));
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };
  const save = async () => {
    if (!selected.length) return;
    setBusy(true); setError("");
    try {
      const inputs = selected.map((item) => csvInventoryInput(item.row, item.candidates.find((c) => c.scryfall_id === item.selected)!, collection));
      const count = await collectionTools.importCards(receipt, inputs);
      setSaved((previous) => previous + count);
      setResults((old) => old.filter((item) => !selected.includes(item)));
      setReceipt(crypto.randomUUID());
      await onRefresh();
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };
  return <section className="space-y-4 rounded-xl border border-slate-700 bg-slate-900 p-4">
    <h2 className="text-lg font-bold">Importa da CSV o testo</h2>
    <input aria-label="File CSV o testo" type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain" disabled={busy} onChange={(event) => { void load(event.target.files?.[0]); event.target.value = ""; }} />
    <details><summary className="cursor-pointer text-sm text-indigo-200">Incolla una lista di carte</summary>
      <textarea aria-label="Lista da importare" className={control + " mt-2 w-full min-h-24"} value={pastedText} disabled={busy} onChange={(event) => setPastedText(event.target.value)} placeholder={"2 Sol Ring\n1 Colosso di Akros"} />
      <button className={control} disabled={busy || !pastedText.trim()} onClick={() => {
        try { prepare(pastedText, true); } catch (error) { setError(String(error)); }
      }}>Carica lista</button>
    </details>
    {error && <p className="text-rose-300">{error}</p>}
    {mapping && <><p>Formato rilevato {format} · {records.length} righe. Controlla le colonne e l’anteprima.</p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">{csvFields.map((field) => <label key={field} className="text-xs">{labels[field]}
        <select className={control + " w-full"} disabled={busy || saved > 0} value={mapping[field]} onChange={(e) => { setMapping({ ...mapping, [field]: Number(e.target.value) }); setResults([]); }}>
          <option value={-1}>Non presente</option>{headers.map((h, i) => <option value={i} key={i}>{h}</option>)}
        </select></label>)}</div>
      <div className="overflow-auto max-h-36 text-xs"><table><thead><tr>{headers.map((h, i) => <th className="p-1" key={i}>{h}</th>)}</tr></thead><tbody>{records.slice(0, 4).map((r) => <tr key={r.line}>{r.cells.map((v, i) => <td className="p-1" key={i}>{v}</td>)}</tr>)}</tbody></table></div>
      <button className={control} disabled={busy || saved > 0} onClick={() => void resolve()}>Cerca corrispondenze</button>
    </>}
    {progress && <p>{progress}</p>}
    {saved > 0 && <p role="status" className="text-emerald-300">Importate {saved} righe · ancora da elaborare {results.length}</p>}
    {results.length > 0 && <><p>Pronte {selected.length} · da revisionare {results.length - selected.length}</p>
      <div className="max-h-96 overflow-auto space-y-2">{results.map((item, i) => <div key={item.row.line} className="rounded border border-slate-700 p-2 text-sm">
        <div>Riga {item.row.line} · {item.row.quantity}× {item.row.name || item.row.id || item.row.set} · {item.row.finish || "finitura predefinita"} · {item.row.condition} · {item.row.language || "lingua stampa"}</div>
        {item.reason && <div className="text-amber-300">{item.reason}</div>}
        {!item.selected && !item.row.errors.length && <div className="flex gap-2">
          <input className={control} placeholder="Nome carta" value={reviewQuery[item.row.line] ?? item.row.name} onChange={(e) => setReviewQuery((old) => ({ ...old, [item.row.line]: e.target.value }))} />
          <button className={control} disabled={busy} onClick={() => void searchReview(i)}>Cerca altra stampa</button>
        </div>}
        {item.candidates.length > 0 && <select className={control + " max-w-full"} disabled={busy} value={item.selected} onChange={(e) => {
          setReceipt(crypto.randomUUID()); setResults((old) => old.map((value, index) => index === i ? { ...value, selected: e.target.value } : value));
        }}><option value="">Da revisionare</option>{item.candidates.map((card) => <option key={card.scryfall_id} value={card.scryfall_id}>{card.printed_name || card.name} · {card.set_code} #{card.collector_number} · {card.lang}</option>)}</select>}
      </div>)}</div>
      {target ? <p>Destinazione · {target.name}</p> : <label>Collezione <select className={control} disabled={busy || saved > 0} value={collection} onChange={(e) => { setCollection(e.target.value); setReceipt(crypto.randomUUID()); }}><option value="">Solo inventario</option>{collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      <p className="text-xs text-slate-400">La conferma aggiunge le quantità all’inventario. Se scegli una collezione, la voce viene anche assegnata alla destinazione.</p>
      <button className={control + " bg-indigo-600"} disabled={busy || !selected.length} onClick={() => void save()}>Conferma importazione di {selected.length} righe</button>
    </>}
  </section>;
}
