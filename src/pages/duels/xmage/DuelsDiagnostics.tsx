import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getService, stopService, type ServiceStatus } from "./nexusService";
import { duelErrorText } from "./userCopy";

export function DuelsDiagnostics({ italian }: { italian: boolean }) {
  const tr = (it: string, en: string) => italian ? it : en;
  const active = useRef<string>(undefined);
  const [phase, setPhase] = useState<ServiceStatus["phase"]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => {
    const id = active.current;
    active.current = undefined;
    if (id) void stopService(id).catch(() => {});
  }, []);

  async function check(repair: boolean) {
    if (active.current) return;
    if (repair && !window.confirm(tr("Ricrea i componenti di Duelli dal pacchetto incluso e conserva una copia del runtime precedente?", "Restore Duels components from the bundled package and retain the previous runtime?"))) return;
    const sessionId = crypto.randomUUID();
    active.current = sessionId;
    setBusy(true);
    setError("");
    setPhase("preparing");
    try {
      let status = await invoke<ServiceStatus>("xmage_start", { sessionId, repair });
      while (active.current === sessionId) {
        setPhase(status.phase);
        if (status.phase === "ready") break;
        if (["failed", "stopped", "stopping"].includes(status.phase)) {
          throw new Error(status.error ?? tr("Verifica interrotta.", "Check interrupted."));
        }
        await new Promise(resolve => setTimeout(resolve, 350));
        if (active.current === sessionId) status = await getService(sessionId);
      }
    } catch (failure) {
      if (active.current === sessionId) setError(duelErrorText(String(failure), italian));
    } finally {
      await stopService(sessionId).catch(() => {});
      if (active.current === sessionId) {
        active.current = undefined;
        setBusy(false);
      }
    }
  }

  const status = phase === "extracting" ? tr("Verifica ed estrazione del pacchetto locale…", "Checking and extracting the bundled runtime…")
    : phase === "server_catalog" ? tr("Preparazione del catalogo del server…", "Preparing the server catalog…")
    : phase === "proxy_catalog" ? tr("Preparazione del catalogo del proxy…", "Preparing the proxy catalog…")
    : phase === "parallel_catalog" ? tr("Avvio del server e del proxy…", "Starting the server and proxy…")
    : phase === "ready" ? tr("Catalogo disponibile.", "Card catalog ready.")
    : tr("Verifica delle dipendenze…", "Checking dependencies…");
  return <section id="settings-duels" className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3">
    <h3 className="font-semibold">{tr("Diagnostica Duelli", "Duels diagnostics")}</h3>
    <p className="text-sm text-slate-300">{tr("Verifica Java, server, proxy e catalogo usando i componenti di ManaTeca.", "Check Java, server, proxy and catalog with ManaTeca’s bundled components.")}</p>
    <div className="flex flex-wrap gap-2">
      <button className="workspace-button" disabled={busy} onClick={() => void check(false)}>{error ? tr("Riprova", "Retry") : tr("Verifica", "Check")}</button>
      <button className="workspace-button" disabled={busy} onClick={() => void check(true)}>{tr("Ripara runtime", "Repair runtime")}</button>
    </div>
    {error ? <p role="alert">{error}</p> : (busy || phase === "ready") && <p role="status">{status}</p>}
  </section>;
}
