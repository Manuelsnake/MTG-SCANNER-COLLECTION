import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { AddScryfallCardInput, DetectedCardCrop, ScanSettingsInput, ScanningRoi } from "../types";
import { TurboTracking, type CardObservation } from "./turboTracking";
import { slotSample } from "./turboSlot";
import { traceTurbo, turboCaptureRow } from "./turboQueue";

interface ProbeCard {
  corners: [number, number][];
  confidence_score: number;
  sharpness_score: number;
  text_sharpness_score?: number;
  fingerprint: number[];
  identity?: CardObservation["identity"];
  same_frame?: boolean;
}
type ObservedFrame = { card: CardObservation; corners: [number, number][]; probeMs: number; sensorWidth: number; sensorHeight: number };

export interface TurboJob {
  id: string;
  session_id: string;
  sequence: number;
  captured_at: number;
  state: string;
  recognized: boolean;
  attempts: number;
  error: string | null;
  thumbnail: string | null;
  metrics: Record<string, unknown>;
  title: string | null;
  reason: string | null;
}

interface Snapshot {
  jobs: TurboJob[];
  acquired: number;
  recognized: number;
  review: number;
  saved: number;
  backlog: number;
  failed: number;
}

interface Defaults {
  language: string;
  finish: string;
  condition: string;
}

interface Capture {
  id: string;
  session_id: string;
  image: string;
  thumbnail: string;
  corners: [number, number][] | null;
  quality: Record<string, number>;
  settings: ScanSettingsInput;
  auto_save: Defaults | null;
  live_oracle?: string;
}

const empty: Snapshot = { jobs: [], acquired: 0, recognized: 0, review: 0, saved: 0, backlog: 0, failed: 0 };
const PROBE_INTERVAL_MS = 115;
const QUALITY_WINDOW_MS = 260;
const MAX_CAPTURE_BASE64 = Math.ceil((8 * 1024 * 1024) / 3) * 4;
const MAX_PROBE_BASE64 = Math.ceil((256 * 1024) / 3) * 4;
const textQuality = (frame: ObservedFrame) => frame.card.textSharpness ?? frame.card.sharpness;
const configured = (defaults: Defaults | null) =>
  defaults?.language && defaults.finish && defaults.condition ? defaults : null;

function encodeImage(canvas: HTMLCanvasElement, type: "image/jpeg" | "image/png", quality?: number): Promise<string> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) { reject(new Error("La fotocamera non ha prodotto un'immagine")); return; }
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(blob);
    }, type, quality);
  });
}

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function cropCanvas(frame: HTMLCanvasElement, corners: [number, number][]) {
  const xs = corners.map(([x]) => x * frame.width);
  const ys = corners.map(([, y]) => y * frame.height);
  const padding = Math.max(6, Math.round((Math.max(...xs) - Math.min(...xs)) * 0.035));
  const x = Math.max(0, Math.floor(Math.min(...xs)) - padding);
  const y = Math.max(0, Math.floor(Math.min(...ys)) - padding);
  const w = Math.min(frame.width, Math.ceil(Math.max(...xs)) + padding) - x;
  const h = Math.min(frame.height, Math.ceil(Math.max(...ys)) + padding) - y;
  if (w < 20 || h < 20) throw new Error("Riquadro carta troppo piccolo");
  const crop = document.createElement("canvas");
  crop.width = w;
  crop.height = h;
  crop.getContext("2d")!.drawImage(frame, x, y, w, h, 0, 0, w, h);
  const thumb = document.createElement("canvas");
  thumb.width = 140;
  thumb.height = Math.round(140 * h / w);
  thumb.getContext("2d")!.drawImage(crop, 0, 0, thumb.width, thumb.height);
  const mapped = corners.map(([u, v]): [number, number] => [
    Math.min(1, Math.max(0, (u * frame.width - x) / (w - 1))),
    Math.min(1, Math.max(0, (v * frame.height - y) / (h - 1))),
  ]);
  return { crop, thumb, corners: mapped };
}

export const isTurboId = (id: string) => id.startsWith("turbo-");
export const saveTurboItem = (id: string, input: AddScryfallCardInput) => invoke<void>("turbo_save", { id, input });
export const retryTurboItem = (id: string, rotation: number) => invoke<void>("turbo_retry_one", { id, rotation });

export function useWebcamTurbo(
  video: RefObject<HTMLVideoElement | null>, active: boolean, auto: boolean,
  getSettings: () => ScanSettingsInput, stabilizationMs: number, onSaved: () => void, slot: ScanningRoi | null,
  onCaptureRow: (row: DetectedCardCrop) => void, fixedSlot: boolean,
) {
  const [snapshot, setSnapshot] = useState(empty);
  const [overlay, setOverlay] = useState<(ProbeCard & { width: number; height: number; ready: boolean }) | null>(null);
  const [status, setStatus] = useState("In attesa della fotocamera");
  const [error, setError] = useState<string | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [defaults, setDefaults] = useState<Defaults | null>(null);
  const [preview, setPreview] = useState({ fps: 0, missed: 0, probeMs: 0, interrupted: 0, rejected: 0 });
  const [canCopy, setCanCopy] = useState(false);
  const [sessionAcquired, setSessionAcquired] = useState(0);
  const [referenceReady, setReferenceReady] = useState(false);
  const [canCapture, setCanCapture] = useState(false);
  const options = useRef({ auto, getSettings, stabilizationMs, onSaved, defaults });
  options.current = { auto, getSettings, stabilizationMs, onSaved, defaults };
  const savedCount = useRef<number | null>(null);
  const session = useRef("");
  const track = useRef(new TurboTracking());
  const reference = useRef<string | null>(null);
  const referenceRequested = useRef(false);
  const latest = useRef<{ observation: ObservedFrame; crop: ReturnType<typeof cropCanvas> } | null>(null);
  const pending = useRef<Capture | null>(null);
  const last = useRef<Capture | null>(null);
  const inFlight = useRef(false);
  const refreshInFlight = useRef(false);
  const refreshAgain = useRef(false);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    if (refreshInFlight.current) { refreshAgain.current = true; return; }
    refreshInFlight.current = true;
    try {
      do {
        refreshAgain.current = false;
        const result = await invoke<Snapshot>("turbo_snapshot");
        if (!mounted.current) return;
        if (savedCount.current !== null && result.saved > savedCount.current) options.current.onSaved();
        savedCount.current = result.saved;
        setSnapshot(result);
      } while (refreshAgain.current);
    } catch (error) {
      if (mounted.current) setError(String(error));
    } finally {
      refreshInFlight.current = false;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen("turbo:changed", () => { void refresh(); }).then((stop) => {
      if (cancelled) { stop(); return; }
      unlisten = stop;
      void refresh();
    }).catch((error) => { if (!cancelled) setError(String(error)); });
    return () => { cancelled = true; mounted.current = false; unlisten?.(); };
  }, [refresh]);

  const enqueue = useCallback(async (capture: Capture) => {
    pending.current = capture;
    traceTurbo("capture → invoke turbo_capture", capture.id);
    onCaptureRow(turboCaptureRow(capture.id, capture.thumbnail));
    try {
      await invoke("turbo_capture", { capture });
      traceTurbo("turbo_capture accepted", capture.id);
      pending.current = null;
      if (session.current === capture.session_id) {
        last.current = capture;
        setCanCopy(true);
        setSessionAcquired((count) => count + 1);
      }
      setBlocked(false);
      setError(null);
      setStatus(track.current.capturedName ? `Rilevata · ${track.current.capturedName}` : "Acquisita · verifica in coda");
      void refresh();
    } catch (error) {
      traceTurbo("turbo_capture rejected", { id: capture.id, error: String(error) });
      onCaptureRow(turboCaptureRow(capture.id, capture.thumbnail, String(error)));
      setBlocked(true);
      setError(`${String(error)}. Acquisizione in memoria: riprova la scrittura prima di chiudere.`);
    }
  }, [onCaptureRow, refresh]);

  const submitFrame = useCallback(async ({ observation, crop: image }: NonNullable<typeof latest.current>) => {
    if (inFlight.current || pending.current) return;
    inFlight.current = true;
    setBusy(true);
    const started = performance.now();
    const sessionId = session.current;
    try {
      let [full, thumbnail] = await Promise.all([
        encodeImage(image.crop, "image/png"), encodeImage(image.thumb, "image/jpeg", 0.85),
      ]);
      for (const quality of [0.98, 0.95, 0.92]) {
        if (full.length <= MAX_CAPTURE_BASE64) break;
        full = await encodeImage(image.crop, "image/jpeg", quality);
      }
      if (full.length > MAX_CAPTURE_BASE64) throw new Error("Fotogramma troppo grande. Riduci la risoluzione e riprova.");
      if (session.current !== sessionId || (fixedSlot && !reference.current)) return;
      latest.current = null;
      setCanCapture(false);
      track.current.captured(observation.card);
      await enqueue({
        id: "turbo-" + uuid(), session_id: sessionId, image: full, thumbnail, corners: image.corners,
        quality: { sharpness: observation.card.sharpness, encoding_ms: performance.now() - started,
          text_sharpness: textQuality(observation), lossless: Number(full.startsWith("data:image/png;")),
          probe_ms: observation.probeMs, stabilization_ms: track.current.stableDuration,
          width: image.crop.width, height: image.crop.height,
          sensor_width: observation.sensorWidth, sensor_height: observation.sensorHeight },
        settings: options.current.getSettings(), auto_save: configured(options.current.defaults),
        live_oracle: fixedSlot ? undefined : observation.card.identity?.oracle_id,
      });
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }, [enqueue, fixedSlot]);

  useEffect(() => {
    setOverlay(null);
    setProbeError(null);
    setReferenceReady(false);
    setCanCapture(false);
    if (!active || (fixedSlot && !slot)) {
      setStatus(active ? "Delimita il vano intorno alla carta" : "Avvia la fotocamera");
      return;
    }
    const sample = fixedSlot && slot ? slotSample(slot) : { x: 0, y: 0, width: 1, height: 1 };
    let cancelled = false;
    let timer = 0;
    let tracker = new TurboTracking();
    track.current = tracker;
    session.current = uuid();
    latest.current = null;
    last.current = null;
    setCanCopy(false);
    setSessionAcquired(0);
    const frame = document.createElement("canvas");
    const probe = document.createElement("canvas");
    let best: { observation: ObservedFrame; crop: ReturnType<typeof cropCanvas> } | null = null;
    setStatus(fixedSlot ? "Togli la carta e memorizza il vano vuoto" : "In cerca di una carta");
    let rejected = 0;
    let nextStats = performance.now();
    let frames = video.current?.getVideoPlaybackQuality?.();
    const check = async () => {
      const start = performance.now();
      const source = video.current;
      if (source && source.readyState >= 2 && source.videoWidth && !pending.current && !inFlight.current
        && (!fixedSlot || reference.current || referenceRequested.current)) {
        try {
          const sensorWidth = source.videoWidth;
          const sensorHeight = source.videoHeight;
          const x = Math.round(sample.x * source.videoWidth);
          const y = Math.round(sample.y * source.videoHeight);
          const sw = Math.min(source.videoWidth - x, Math.round(sample.width * source.videoWidth));
          const sh = Math.min(source.videoHeight - y, Math.round(sample.height * source.videoHeight));
          if (frame.width !== sw || frame.height !== sh) { frame.width = sw; frame.height = sh; }
          frame.getContext("2d")!.drawImage(source, x, y, sw, sh, 0, 0, sw, sh);
          const width = Math.min(frame.width, Math.round((fixedSlot ? 560 : 720) * frame.width / Math.max(frame.width, frame.height)));
          const height = Math.max(1, Math.round(frame.height * width / frame.width));
          if (probe.width !== width || probe.height !== height) { probe.width = width; probe.height = height; }
          probe.getContext("2d")!.drawImage(frame, 0, 0, width, height);
          let probeImage = await encodeImage(probe, "image/jpeg", 0.90);
          if (probeImage.length > MAX_PROBE_BASE64) probeImage = await encodeImage(probe, "image/jpeg", 0.82);
          if (cancelled) return;
          if (referenceRequested.current) {
            reference.current = probeImage;
            referenceRequested.current = false;
            tracker = new TurboTracking();
            track.current = tracker;
            best = null;
            setReferenceReady(true);
          }
          const usedReference = reference.current;
          const settings = options.current.getSettings();
          traceTurbo("frame → turbo_probe", { width, height, frameMs: performance.now() - start });
          const result = await invoke<{ cards: ProbeCard[]; metrics: {
            slot_state: "empty" | "blocked" | "card"; rejection_reason?: string; layout_score?: number;
          } }>("turbo_probe", { image: probeImage, emptyReference: usedReference,
            diagnostic: settings.diagnostic_mode, confidenceThreshold: fixedSlot ? undefined : settings.confidence_threshold ?? 0.70,
            knownFingerprint: fixedSlot ? undefined : tracker.matchedFingerprint });
          traceTurbo("turbo_probe result", { ...result.metrics, probeMs: performance.now() - start,
            cards: result.cards.map(({ corners, sharpness_score, text_sharpness_score, identity }) =>
              ({ corners, sharpness_score, text_sharpness_score, identity })) });
          if (cancelled) return;
          if (usedReference !== reference.current) {
            timer = window.setTimeout(check, 0);
            return;
          }
          setProbeError(null);
          const card = result.cards.find((item) => item.confidence_score >= 0.60 && item.corners.length === 4
            && item.fingerprint.length > 0);
          let observation: ObservedFrame | null = null;
          if (card) {
            const corners: [number, number][] = card.corners.map(([x, y]) => [x / width, y / height]);
            const xs = corners.map(([x]) => x);
            const ys = corners.map(([, y]) => y);
            const span: [number, number] = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
            const center: [number, number] = [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2];
            const centerX = (x + center[0] * sw) / source.videoWidth;
            const centerY = (y + center[1] * sh) / source.videoHeight;
            const inFrame = corners.every(([u, v]) => u > 0 && u < 1 && v > 0 && v < 1);
            const inSlot = !fixedSlot || (slot && span[0] > 0.6 && span[1] > 0.6
              && Math.abs(centerX - slot.x - slot.width / 2) <= slot.width * 0.15
              && Math.abs(centerY - slot.y - slot.height / 2) <= slot.height * 0.15
              && span[0] * sw <= slot.width * source.videoWidth * 1.12
              && span[1] * sh <= slot.height * source.videoHeight * 1.12);
            if (inFrame && inSlot) {
              observation = { corners, probeMs: performance.now() - start, sensorWidth, sensorHeight, card: { at: start, fingerprint: card.fingerprint, span,
                center,
                sharpness: card.sharpness_score, textSharpness: card.text_sharpness_score,
                identity: card.identity, sameFrame: card.same_frame } };
            }
          }
          const slotState = result.metrics.slot_state;
          if (slotState === "blocked" || (card && !observation)) rejected++;
          const state = fixedSlot
            ? tracker.observeSlot(observation?.card ?? null, slotState, start, Math.max(220, Math.min(600, options.current.stabilizationMs)))
            : tracker.observeLive(observation?.card ?? null, slotState, start, QUALITY_WINDOW_MS);
          if (state === "tracking" && observation) {
            if (tracker.stableDuration === 0 || !best || textQuality(observation) > textQuality(best.observation)) {
              best = { observation, crop: cropCanvas(frame, observation.corners) };
            }
          } else if (state !== "ready") {
            best = null;
          }
          setOverlay(card && observation ? { ...card, width: source.videoWidth, height: source.videoHeight,
            corners: observation.corners.map(([u, v]) => [x + u * sw, y + v * sh]),
            ready: state === "ready" || state === "waiting" } : null);
          const searching = fixedSlot ? (slotState === "empty" ? "Vano vuoto · inserisci una carta" : "Bordi incompleti · centra la carta")
            : result.metrics.rejection_reason === "face" ? "Volto scartato · inquadra solo la carta"
            : result.metrics.rejection_reason === "hand" ? "Mano davanti alla carta · libera l’inquadratura"
            : slotState === "blocked" && result.metrics.rejection_reason === "layout" ? "Sagoma scartata · stampa della carta non visibile"
            : "In cerca di una carta intera";
          const labels = { searching,
            focus: "Carta rilevata · attendo la messa a fuoco",
            tracking: fixedSlot ? "Carta rilevata · attendo stabilità" : "Carta rilevata · scelgo l’immagine più nitida",
            waiting: tracker.capturedName ? `Rilevata · ${tracker.capturedName}` : "Carta acquisita · passa alla prossima",
            ready: observation?.card.identity ? `Rilevata · ${observation.card.identity.name}` : "Carta pronta per la revisione" };
          setStatus(options.current.auto ? labels[state] : "Auto-scatto in pausa");
          latest.current = null;
          if (state === "ready" && observation) {
            const useBest = best && textQuality(best.observation) > textQuality(observation);
            latest.current = useBest && best ? best : { observation, crop: cropCanvas(frame, observation.corners) };
            if (options.current.auto) void submitFrame(latest.current);
            best = null;
          }
          setCanCapture(latest.current !== null);
          if (performance.now() - nextStats >= 1000) {
            const current = source.getVideoPlaybackQuality?.();
            if (current && frames) setPreview({ fps: Math.round((current.totalVideoFrames - frames.totalVideoFrames) * 1000 / (performance.now() - nextStats)),
              missed: current.droppedVideoFrames, probeMs: Math.round(performance.now() - start),
              interrupted: tracker.interruptedCandidates, rejected });
            frames = current;
            nextStats = performance.now();
          }
        } catch (error) {
          if (!cancelled) {
            setOverlay(null); setProbeError(String(error)); latest.current = null; setCanCapture(false);
            if (fixedSlot) tracker.observeSlot(null, "blocked", start, 0);
            else tracker.observeLive(null, "blocked", start);
          }
        }
      }
      if (!cancelled) timer = window.setTimeout(check, Math.max(30, PROBE_INTERVAL_MS - (performance.now() - start)));
    };
    void check();
    return () => {
      cancelled = true;
      session.current = "";
      window.clearTimeout(timer);
      reference.current = null;
      referenceRequested.current = false;
      latest.current = null;
    };
  }, [active, fixedSlot, slot, submitFrame, video]);

  const manual = () => {
    const item = latest.current;
    if (active && item && performance.now() - item.observation.card.at < 750) void submitFrame(item);
  };

  const copy = () => {
    if ((fixedSlot && !reference.current) || !last.current || inFlight.current || pending.current) return;
    const capture = { ...last.current, id: "turbo-" + uuid(), session_id: session.current || last.current.session_id,
      auto_save: configured(options.current.defaults) };
    inFlight.current = true;
    setBusy(true);
    void enqueue(capture).finally(() => { inFlight.current = false; setBusy(false); });
  };

  const action = async (command: string) => {
    try { await invoke(command); setError(null); await refresh(); }
    catch (error) { setError(String(error)); }
  };

  const discard = async (ids: string[]) => {
    if (inFlight.current && pending.current && ids.includes(pending.current.id)) {
      throw new Error("Attendi il completamento della scrittura prima di scartare questa acquisizione.");
    }
    const discarded = await invoke<string[]>("turbo_discard", { ids });
    if (pending.current && discarded.includes(pending.current.id)) {
      pending.current = null;
      latest.current = null;
      setBlocked(false);
      setError(null);
      setCanCapture(false);
      setStatus("Acquisizione scartata · passa alla prossima carta");
    }
    if (last.current && discarded.includes(last.current.id)) {
      last.current = null;
      setCanCopy(false);
    }
    void refresh();
    return discarded;
  };

  return { snapshot, status, overlay, preview, error: error ?? probeError, setError, defaults, setDefaults, blocked, busy, canCopy,
    hasSlot: slot !== null, referenceReady, canCapture, sessionAcquired,
    rememberEmpty: () => {
      if (!active || !slot || inFlight.current || pending.current) return;
      reference.current = null;
      referenceRequested.current = true;
      latest.current = null;
      setReferenceReady(false);
      setCanCapture(false);
    },
    manual, copy, action, refresh,
    discard,
    retryWrite: () => {
      if (!pending.current || inFlight.current) return;
      inFlight.current = true;
      setBusy(true);
      void enqueue(pending.current).finally(() => { inFlight.current = false; setBusy(false); });
    },
    review: (id: string, fullImage: boolean) => invoke<DetectedCardCrop | null>("turbo_review", { id, fullImage }),
  };
}
