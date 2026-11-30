import { invoke } from "@tauri-apps/api/core";
import { Bot, Send, Sparkles } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CardDetailModal } from "../components/CardDetailModal";
import { CardImage } from "../components/CardImage";
import { WorkspaceHeading } from "../components/WorkspaceHeading";
import { useI18n } from "../i18n";
import { api } from "../services/api";
import type { ActiveTab, AiHardwareInfo, ScryfallSearchResult } from "../types";
import { findAssistantHelp, type HelpAnswer } from "./assistantHelp";

interface Device {
  hardware: AiHardwareInfo;
  vulkan?: { name: string; total_mb: number; free_mb: number };
  recommended?: string;
  runtime_available: boolean;
}
interface Model {
  id: string;
  name: string;
  bytes: number;
  ram_mb: number;
  vram_mb: number;
  license: string;
  source: string;
  installed: boolean;
  active: boolean;
}
interface Download { id: string; downloaded: number; total: number }
interface Status { models: Model[]; catalog: { count: number; updated?: string }; downloads: Download[] }
interface Match { card: ScryfallSearchResult; owned: number; matched: string[]; evidence?: string; complete: boolean }
interface Answer {
  plan: { name: string; kind: string; colors: string; mana_max?: number; terms: string[] };
  matches: Match[];
  backend: string;
  source: string;
  warning?: string;
}
interface Turn { question: string; answer?: Answer; help?: HelpAnswer; error?: string }

const button = "rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-indigo-950 disabled:opacity-50";
const size = (bytes: number) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GiB` : `${Math.round(bytes / 1024 ** 2)} MiB`;

export default function AssistantPage({ onNavigate }: { onNavigate: (tab: ActiveTab) => void }) {
  const { language, formatNumber } = useI18n();
  const tr = (it: string, en: string) => language === "it" ? it : en;
  const [hardware, setHardware] = useState<Device>();
  const [status, setStatus] = useState<Status>();
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"auto" | "help" | "cards">("auto");
  const [online, setOnline] = useState(false);
  const [gpu, setGpu] = useState(true);
  const [ownedOnly, setOwnedOnly] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [selected, setSelected] = useState<ScryfallSearchResult | null>(null);
  const [thinking, setThinking] = useState(false);
  const [pending, setPending] = useState<string[]>([]);
  const [error, setError] = useState("");
  const inProgress = useRef(false);
  const jobs = useRef(new Set<string>());
  const refresh = useCallback(async () => setStatus(await invoke<Status>("assistant_status")), []);
  const detect = useCallback(async () => setHardware(await invoke<Device>("assistant_hardware")), []);

  useEffect(() => {
    void Promise.all([refresh(), detect()]).catch((failure) => setError(String(failure)));
  }, [refresh, detect]);
  const polling = Boolean(pending.length || status?.downloads.length);
  useEffect(() => {
    if (!polling) return;
    const interval = window.setInterval(() => void refresh().catch(() => {}), 750);
    return () => window.clearInterval(interval);
  }, [polling, refresh]);

  const action = async (id: string, command: string, args: Record<string, unknown> = {}, redetect = false) => {
    if (jobs.current.has(id)) return;
    jobs.current.add(id);
    setPending([...jobs.current]);
    setError("");
    try { await invoke(command, args); }
    catch (failure) {
      if (!String(failure).includes("Download annullato")) setError(String(failure));
    } finally {
      jobs.current.delete(id);
      setPending([...jobs.current]);
      try { await Promise.all([refresh(), redetect ? detect() : undefined]); }
      catch (failure) { setError(String(failure)); }
    }
  };

  const search = async (event: FormEvent) => {
    event.preventDefault();
    const question = query.trim();
    if (!question || inProgress.current) return;
    const help = findAssistantHelp(question, language, mode);
    if (help) {
      setTurns((previous) => [...previous.slice(-7), { question, help }]);
      setQuery("");
      return;
    }
    inProgress.current = true;
    setThinking(true);
    setQuery("");
    let turn: Turn;
    try {
      const answer = await invoke<Answer>("assistant_search", { question, useOnline: online, allowGpu: gpu });
      turn = { question, answer };
    } catch (failure) { turn = { question, error: String(failure) }; }
    setTurns((previous) => [...previous.slice(-7), turn]);
    inProgress.current = false;
    setThinking(false);
  };

  const progress = (download: Download | undefined) => download && <div className="space-y-1">
    <progress aria-label={tr("Avanzamento download", "Download progress")} max={download.total || undefined}
      value={download.total ? Math.min(download.downloaded, download.total) : undefined} className="h-2 w-full accent-cyan-400" />
    <p className="text-xs text-slate-400">{size(download.downloaded)}{download.total > 0 && ` / ${size(download.total)}`}</p>
  </div>;
  const catalogJob = status?.downloads.find((job) => job.id === "catalog");
  const system = hardware?.hardware;
  return <section className="space-y-5">
    <WorkspaceHeading chapter={tr("Guida e ricerca", "Help & discovery")} icon={<Sparkles />}
      title={tr("Assistente locale", "Local assistant")}
      description={tr("Chiedi come usare ManaTeca oppure descrivi una carta. Puoi scrivere in italiano o in inglese.", "Ask how to use ManaTeca or describe a card. Ask in Italian or English.")} />
    {error && <p role="alert" className="rounded-lg bg-rose-950 p-3 text-sm text-rose-200">{error}</p>}
    <div className="assistant-workbench">
      <div className="workspace-panel space-y-4 p-4">
        <form onSubmit={search} className="space-y-3">
          <label className="block text-sm font-semibold" htmlFor="assistant-question">{tr("Come posso aiutarti?", "How can I help?")}</label>
          <textarea id="assistant-question" maxLength={800} rows={3} value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder={tr("Come faccio a scansionare più carte? Oppure descrivi una carta che ricordi.", "How do I scan multiple cards? Or describe a card you remember.")}
            className="w-full resize-y rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm" />
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={thinking || !query.trim()} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold hover:bg-indigo-500 disabled:opacity-50">
              <Send className="h-4 w-4" /> {thinking ? tr("Ricerca in corso…", "Searching…") : tr("Invia domanda", "Send question")}
            </button>
            <label className="flex items-center gap-1.5 text-xs">
              <span className="sr-only">{tr("Tipo di domanda", "Question type")}</span>
              <select className={button} value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}>
                <option value="auto">{tr("Rileva richiesta", "Auto-detect request")}</option>
                <option value="help">{tr("Guida ManaTeca", "ManaTeca help")}</option>
                <option value="cards">{tr("Cerca carte", "Find cards")}</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={online} onChange={(event) => setOnline(event.target.checked)} />{tr("Consenti ricerche e immagini da Scryfall", "Allow Scryfall search and images")}</label>
            <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={ownedOnly} onChange={(event) => setOwnedOnly(event.target.checked)} />{tr("Solo carte possedute nei risultati", "Owned cards only in results")}</label>
            {!!turns.length && <button className={button} type="button" disabled={thinking} onClick={() => setTurns([])}>{tr("Svuota chat", "Clear chat")}</button>}
          </div>
        </form>
        {turns.slice().reverse().map(({ question, answer, help, error: failure }, index) => <article key={`${turns.length - index}:${question}`} className="space-y-3 border-t border-slate-800 pt-4">
          <p className="ml-auto w-fit max-w-full rounded-lg bg-violet-950 px-3 py-2 text-sm">{question}</p>
          {failure && <p role="alert" className="text-sm text-rose-300">{failure}</p>}
          {help && <section className="space-y-3 rounded-xl border border-cyan-900/70 bg-slate-950/75 p-4">
            <p className="text-xs font-semibold text-cyan-300">{tr("Guida ManaTeca · Offline", "ManaTeca help · Offline")}</p>
            <h2 className="font-semibold">{help.title}</h2>
            <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-slate-200">
              {help.steps.map((step) => <li key={step}>{step}</li>)}
            </ol>
            {help.tab && help.tab !== "assistant" && <button className={button} type="button" onClick={() => onNavigate(help.tab!)}>
              {help.action}
            </button>}
          </section>}
          {answer && <>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400"><Bot className="h-4 w-4 text-cyan-300" />
              {answer.backend === "local-filters" ? tr("Filtri locali", "Local filters") : answer.backend} · {answer.source === "scryfall" ? "Scryfall" : tr("Dati locali", "Local data")}
              {!!answer.plan.terms.length && <span>· {answer.plan.terms.join(", ")}</span>}
            </div>
            {answer.warning && <p className="text-xs text-amber-300">{answer.warning}</p>}
            {!answer.matches.some((match) => !ownedOnly || match.owned > 0) && <p className="text-sm text-slate-300">
              {tr("Nessuna carta corrispondente nei dati consultati. Prova un altro effetto o aggiungi il catalogo offline.", "No matching card in the searched data. Try another effect or install the offline catalog.")}
            </p>}
            <div className="grid gap-2 sm:grid-cols-2">
              {answer.matches.filter((match) => !ownedOnly || match.owned > 0).map(({ card, owned, matched, evidence, complete }) =>
                <button key={card.scryfall_id} type="button" onClick={() => setSelected(card)}
                  className="flex min-w-0 items-center gap-3 rounded-lg border border-slate-800 bg-slate-950 p-2 text-left hover:border-cyan-700">
                  <CardImage scryfallId={card.scryfall_id} remoteUrl={card.image_small || card.image_url} size="small"
                    cacheOnly={!online} alt={card.printed_name || card.name} className="h-20 w-14 shrink-0" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{card.printed_name || card.name}</span>
                    <span className={`block text-xs ${complete ? "text-emerald-300" : "text-amber-300"}`}>
                      {complete ? tr("Criteri verificati", "Criteria verified") : tr("Corrispondenza parziale", "Partial match")}
                    </span>
                    <span className="block text-[11px] text-slate-400">{card.type_line} · {formatNumber(owned)} {tr("in inventario", "owned")}</span>
                    {!!matched.length && <span className="block text-[11px] text-cyan-200">{tr("Testo Oracle", "Oracle text")} · {matched.join(", ")}</span>}
                    {evidence && <span className="mt-1 block text-[11px] text-slate-300 line-clamp-2">{evidence}</span>}
                  </span>
                </button>)}
            </div>
          </>}
        </article>)}
      </div>
      <aside className="workspace-panel space-y-4 p-4 text-sm">
        <div>
          <h2 className="font-semibold">{tr("Computer e modelli locali", "Computer and local models")}</h2>
          {system ? <dl className="mt-2 space-y-1 text-xs text-slate-300">
            <div>{system.os}</div><div>CPU · {system.cpu_name} · {system.cpu_cores} {tr("core", "cores")}</div>
            <div>RAM · {size(system.free_ram_mb * 1024 ** 2)} / {size(system.total_ram_mb * 1024 ** 2)} {tr("liberi", "free")}</div>
            <div>GPU · {hardware?.vulkan?.name || system.gpu_name}</div>
            <div>VRAM · {size((hardware?.vulkan?.total_mb ?? system.gpu_vram_mb) * 1024 ** 2)} {hardware?.vulkan && "· Vulkan"}</div>
            <div>{tr("Disco libero", "Free disk")} · {size(system.models_disk_free_mb * 1024 ** 2)}</div>
          </dl> : <p className="text-xs text-slate-400">{tr("Rilevamento hardware…", "Detecting hardware…")}</p>}
          <label className="mt-2 flex items-center gap-1.5 text-xs"><input type="checkbox" checked={gpu} onChange={(event) => setGpu(event.target.checked)} />
            {tr("Usa Vulkan quando verificato", "Use Vulkan when verified")}</label>
        </div>
        <div className="space-y-2 rounded-lg border border-cyan-900/80 bg-cyan-950/30 p-3">
          <h3 className="font-semibold">{tr("Catalogo Oracle offline", "Offline Oracle catalog")}</h3>
          <p className="text-xs text-slate-300">{status?.catalog.count
            ? `${formatNumber(status.catalog.count)} ${tr("carte indicizzate", "indexed cards")}`
            : tr("Senza catalogo la ricerca usa le carte già in cache.", "Without the catalog, search uses cards already cached.")}</p>
          {progress(catalogJob)}
          {catalogJob ? <button className={button} type="button" onClick={() => void action("cancel-catalog", "assistant_cancel", { id: "catalog" })}>{tr("Annulla", "Cancel")}</button>
            : <button type="button" className={button} disabled={pending.includes("catalog")}
              onClick={() => void action("catalog", "assistant_sync_catalog", {}, true)}>{status?.catalog.count ? tr("Aggiorna catalogo", "Update catalog") : tr("Scarica catalogo", "Download catalog")}</button>}
        </div>
        {status?.models.map((model) => {
          const job = status.downloads.find((entry) => entry.id === model.id);
          const compatible = Boolean(system && (system.free_ram_mb >= model.ram_mb || (hardware?.vulkan?.free_mb ?? 0) >= model.vram_mb && system.free_ram_mb >= 2048));
          const fitsDisk = Boolean(system && system.models_disk_free_mb >= model.bytes / 1024 ** 2 + 128);
          const tier = model.id === "light" ? tr("Leggero", "Light") : model.id === "balanced" ? tr("Bilanciato", "Balanced") : tr("Avanzato", "Advanced");
          return <div key={model.id} className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-1"><h3 className="font-semibold">{model.name} <span className="text-xs text-slate-400">· {tier}</span></h3>
              {hardware?.recommended === model.id && <span className="rounded bg-emerald-950 px-1.5 py-0.5 text-[10px] text-emerald-300">{tr("Consigliato", "Recommended")}</span>}
            </div>
            <p className="text-xs text-slate-400">{size(model.bytes)} · RAM {size(model.ram_mb * 1024 ** 2)} · VRAM {size(model.vram_mb * 1024 ** 2)}</p>
            {progress(job)}
            <div className="flex flex-wrap items-center gap-1.5">
              {job ? <button className={button} type="button" onClick={() => void action(`cancel-${model.id}`, "assistant_cancel", { id: model.id })}>{tr("Annulla", "Cancel")}</button>
                : model.installed ? <>
                  <button className={button} disabled={thinking || (!model.active && !compatible)} type="button"
                    onClick={() => void action(model.id, "assistant_set_model", { id: model.active ? null : model.id })}>
                    {model.active ? tr("Disattiva", "Disable") : tr("Attiva", "Activate")}
                  </button>
                  <button className={button} type="button" disabled={thinking} onClick={() => {
                    if (window.confirm(tr(`Rimuovere ${model.name} dal disco?`, `Remove ${model.name} from disk?`))) void action(model.id, "assistant_remove_model", { id: model.id }, true);
                  }}>{tr("Rimuovi", "Remove")}</button>
                </> : <button className={button} disabled={!compatible || !fitsDisk || !hardware?.runtime_available || pending.includes(model.id)}
                  type="button" onClick={() => void action(model.id, "assistant_download", { id: model.id }, true)}>{tr("Scarica", "Download")}</button>}
              <button className="ml-auto text-xs text-cyan-300 underline" type="button" onClick={() => void api.openExternalUrl(model.source)}>{model.license}</button>
            </div>
          </div>;
        })}
        <p className="text-xs text-slate-400">{tr("Il modello interpreta i filtri. Le schede provengono dal catalogo e la chat resta sul computer.", "The model interprets filters. Card records come from the catalog and chat stays on this computer.")}</p>
      </aside>
    </div>
    {selected && <CardDetailModal isOpen card={selected} cacheOnly={!online} onClose={() => setSelected(null)} />}
  </section>;
}
