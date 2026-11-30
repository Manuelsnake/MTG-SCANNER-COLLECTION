import { useState } from "react";
import type { TurboJob, useWebcamTurbo } from "./useWebcamTurbo";

const states: Record<string, string> = {
  queued: "In coda", processing: "Riconoscimento", review: "Da verificare", no_match: "Nessuna corrispondenza",
  queued_save: "Da salvare", saving: "Salvataggio", saved: "Salvata", failed: "Elaborazione fallita",
  save_failed: "Salvataggio fallito",
};
const button = "min-h-9 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-800 disabled:opacity-40";

export function WebcamTurboPanel({ turbo, enabled, streaming, calibrating, setCalibrating, auto, diagnostic, setAuto, fixedSlot, setFixedSlot, openReview, compact }: {
  turbo: ReturnType<typeof useWebcamTurbo>;
  enabled: boolean;
  streaming: boolean;
  calibrating: boolean;
  setCalibrating: (enabled: boolean) => void;
  auto: boolean;
  diagnostic: boolean;
  fixedSlot: boolean;
  setFixedSlot: (enabled: boolean) => void;
  setAuto: (enabled: boolean) => void;
  openReview: (jobs: TurboJob[]) => Promise<void>;
  compact: boolean;
}) {
  const [page, setPage] = useState(0);
  const [loadingReview, setLoadingReview] = useState(false);
  const { snapshot } = turbo;
  const count = Math.max(1, Math.ceil(snapshot.jobs.length / 8));
  const currentPage = Math.min(page, count - 1);
  const review = snapshot.jobs.filter((job) => ["review", "no_match", "save_failed"].includes(job.state));
  const load = async (jobs: TurboJob[]) => {
    setLoadingReview(true);
    try { await openReview(jobs); }
    finally { setLoadingReview(false); }
  };
  const times = snapshot.jobs.flatMap((job) => {
    const ms = job.metrics?.capture_to_result_ms;
    return typeof ms === "number" ? [ms] : [];
  }).sort((a, b) => a - b);

  return (
    <section className="space-y-2 border-t border-slate-800 px-4 py-3 text-xs text-slate-300" aria-label="Comandi Webcam Turbo">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-slate-200" role="status">{enabled ? (streaming ? turbo.status : "Avvia la webcam per usare Turbo") : "Coda Turbo"}</span>
        {enabled && <div className="flex flex-wrap items-center gap-2">
          <button className={button} disabled={!streaming || calibrating || (fixedSlot && !turbo.referenceReady)} onClick={() => setAuto(!auto)}>{auto ? "Pausa auto-scatto" : "Riprendi auto-scatto"}</button>
          <button className={button} disabled={!streaming || !turbo.canCapture || turbo.busy || turbo.blocked} onClick={turbo.manual}>Cattura</button>
          <button className={button} disabled={(fixedSlot && !turbo.referenceReady) || !turbo.canCopy || turbo.busy || turbo.blocked} onClick={turbo.copy}>+1 copia</button>
        </div>}
      </div>
      {turbo.blocked && <button className={button} disabled={turbo.busy} onClick={turbo.retryWrite}>Riprova a scrivere</button>}
      {turbo.error && <p role="alert" className="text-amber-300">{turbo.error}</p>}
      <details className="space-y-3" open={!compact}>
        <summary className="cursor-pointer py-1 text-slate-400 hover:text-slate-100">Opzioni e storico Turbo</summary>
      {enabled && <div className="space-y-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={fixedSlot} disabled={turbo.busy} onChange={(event) => setFixedSlot(event.target.checked)} />
          Usa un vano calibrato
        </label>
        {fixedSlot && <div className="flex flex-wrap gap-2">
          <button className={button} disabled={!streaming || turbo.busy || (calibrating && !turbo.hasSlot)}
            onClick={() => setCalibrating(!calibrating)}>{calibrating ? "Fissa riquadro" : "Delimita vano"}</button>
          <button className={button} disabled={!streaming || calibrating || !turbo.hasSlot || turbo.busy || turbo.blocked}
            onClick={turbo.rememberEmpty}>Memorizza vano vuoto</button>
        </div>}
      </div>}
      {enabled && streaming && <p>Acquisite in questa sessione <b>{turbo.sessionAcquired}</b></p>}
      <div className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Totali storici">
        <span className="text-slate-400">Totali storici</span>
        <span>Acquisite <b>{snapshot.acquired}</b></span><span>Riconosciute <b>{snapshot.recognized}</b></span>
        <span>Da verificare <b>{snapshot.review}</b></span><span>Salvate <b>{snapshot.saved}</b></span>
        <span>In lavorazione <b>{snapshot.backlog}</b></span><span>Errori <b>{snapshot.failed}</b></span>
      </div>
      <p className="text-slate-400">Le foto vengono eliminate automaticamente dopo l’aggiunta alla collezione. Le acquisizioni da confermare restano disponibili.</p>
      {snapshot.jobs.length > 0 && <ul className="grid gap-1 sm:grid-cols-2">
        {snapshot.jobs.slice(currentPage * 8, currentPage * 8 + 8).map((job) => (
          <li key={job.id} className="flex items-center gap-2 rounded-md border border-slate-800 p-1">
            {job.thumbnail && <img alt="" src={job.thumbnail} className="h-10 w-8 object-contain" />}
            <div className="min-w-0 flex-1">
              <div>#{job.sequence} · {states[job.state] ?? job.state}</div>
              {job.title && <div className="truncate text-cyan-200">{job.title}</div>}
              {job.reason && <div className="text-slate-400">{job.reason}</div>}
              {job.error && <div className="break-words text-amber-300">{job.error}</div>}
            </div>
            {review.includes(job) && <button className={button} disabled={loadingReview} onClick={() => void load([job])}>Rivedi</button>}
          </li>
        ))}
      </ul>}
      <div className="flex flex-wrap items-center gap-2">
        {count > 1 && <>
          <button className={button} disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Più recenti</button>
          <span>{currentPage + 1}/{count}</span>
          <button className={button} disabled={currentPage + 1 === count} onClick={() => setPage(currentPage + 1)}>Più vecchie</button>
        </>}
        <button className={button} disabled={!review.length || loadingReview} onClick={() => void load(review.slice(0, 20))}>Rivedi in gruppo</button>
        <button className={button} disabled={!snapshot.failed} onClick={() => void turbo.action("turbo_retry")}>Riprova falliti</button>
        {snapshot.jobs.some((job) => job.state === "saved" && job.error) &&
          <button className={button} onClick={() => void turbo.action("turbo_release_saved_images")}>Riprova pulizia foto</button>}
      </div>
      {diagnostic && <details>
        <summary>Prestazioni · {turbo.preview.fps} FPS · {turbo.preview.missed} frame persi · rilevamento {turbo.preview.probeMs} ms · {turbo.preview.rejected} sagome scartate · {turbo.preview.interrupted} inquadrature interrotte</summary>
        {!!times.length && <p>Ultimi {times.length} risultati visibili · media {Math.round(times.reduce((a, b) => a + b, 0) / times.length)} ms · mediana {times[Math.floor((times.length - 1) / 2)]} ms · p95 {times[Math.ceil(times.length * 0.95) - 1]} ms</p>}
        <pre className="max-h-32 overflow-auto">{JSON.stringify(snapshot.jobs.find((job) => job.metrics?.recognition_ms)?.metrics ?? {}, null, 2)}</pre>
      </details>}
      </details>
    </section>
  );
}
