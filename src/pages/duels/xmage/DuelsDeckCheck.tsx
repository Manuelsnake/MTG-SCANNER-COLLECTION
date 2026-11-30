import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Modal } from "../../../components/Modal";
import { useI18n } from "../../../i18n";
import type { Deck } from "../../deckList";
import { readNexusDeck } from "./deckExport";
import { getService, loadNexus, stopService, type ServiceStatus } from "./nexusService";
import type { DeckReport } from "./nexus/runtime";
import { duelErrorText } from "./userCopy";

export function DuelsDeckCheck({ deck, className }: { deck: Deck; className: string }) {
  const { language } = useI18n();
  const italian = language === "it";
  const title = italian ? "Verifica per Duelli" : "Verify for Duels";
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<ServiceStatus["phase"]>();
  const [report, setReport] = useState<DeckReport>();
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const active = useRef<{ id: string; cancelled: boolean; started: boolean }>(undefined);

  function cancel() {
    const attempt = active.current;
    if (!attempt) return;
    attempt.cancelled = true;
    if (attempt.started) void stopService(attempt.id).catch(() => {});
  }

  useEffect(() => () => cancel(), []);

  async function check() {
    if (active.current) return;
    const attempt = { id: crypto.randomUUID(), cancelled: false, started: false };
    active.current = attempt;
    setOpen(true);
    setRunning(true);
    setPhase("preparing");
    setReport(undefined);
    setError("");
    let nexus: Awaited<ReturnType<typeof loadNexus>> | undefined;
    let connected = false;
    try {
      if (!deck.cards.some(card => card.commander)) {
        setReport({ valid: false, issues: [{ name: deck.name, reason: italian ? "Comandante mancante" : "Commander missing" }] });
        return;
      }
      const list = await readNexusDeck(deck);
      if (attempt.cancelled) return;
      nexus = await loadNexus();
      if (attempt.cancelled) return;
      let service = await invoke<ServiceStatus>("xmage_start", { sessionId: attempt.id });
      attempt.started = true;
      while (service.phase !== "ready") {
        if (attempt.cancelled) return;
        if (["failed", "stopping", "stopped"].includes(service.phase)) throw Error(service.error || "XMage");
        setPhase(service.phase);
        await new Promise(resolve => setTimeout(resolve, 250));
        service = await getService(attempt.id);
      }
      if (attempt.cancelled) return;
      setPhase("ready");
      if (!service.token) throw Error("XMage");
      connected = true;
      await nexus.connectDeckCheck(service.token, service.ports.socket, service.ports.server);
      if (attempt.cancelled) return;
      const result = await nexus.checkDuelsDeck(list, italian);
      if (!attempt.cancelled) setReport(result);
    } catch (failure) {
      if (!attempt.cancelled) setError(String(failure instanceof Error ? failure.message : failure));
    } finally {
      if (connected) await nexus?.closeCommander().catch(() => {});
      if (attempt.started) await stopService(attempt.id).catch(() => {});
      if (active.current === attempt) {
        active.current = undefined;
        setRunning(false);
      }
    }
  }

  return <>
    <button type="button" className={className} disabled={running} onClick={() => void check()}>{title}</button>
    <Modal isOpen={open} title={title} onClose={() => { cancel(); setOpen(false); }}>
      {running && !report && !error && <p role="status">{phase === "ready"
        ? (italian ? "Verifica compatibilità delle carte..." : "Checking card compatibility…")
        : (italian ? "Preparazione del catalogo delle carte..." : "Preparing the card catalog…")}</p>}
      {report?.valid && <p role="status">{italian ? "Mazzo compatibile con Duelli Commander." : "Deck is compatible with Commander Duels."}</p>}
      {(report?.unavailable || error) && <p role="alert">{italian ? "Verifica non disponibile. Riprova." : "Deck check unavailable. Try again."} {duelErrorText(error, italian)}</p>}
      {!!report?.issues.length && <ul className="space-y-2">{report.issues.map((issue, index) =>
        <li key={index}><b>{issue.name}</b>{issue.quantity === undefined ? "" : " · ×" + issue.quantity}<p>{duelErrorText(issue.reason, italian)}</p></li>)}</ul>}
    </Modal>
  </>;
}
