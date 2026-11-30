export interface CardObservation {
  at: number;
  fingerprint: number[];
  center: [number, number];
  span: [number, number];
  sharpness: number;
  textSharpness?: number;
  identity?: { oracle_id: string; name: string; score: number } | null;
  sameFrame?: boolean;
}

// Probe images are downsampled. Recognition independently checks the native crop.
const MIN_SHARPNESS = 4.5;
const TRACK_GAP_MS = 900;

function artworkDistance(a: CardObservation, b: CardObservation) {
  const n = a.fingerprint.length;
  if (n === 0 || n !== b.fingerprint.length) return Infinity;
  // Remove global brightness changes without removing colour changes.
  let shift = 0;
  for (let i = 0; i < n; i++) shift += a.fingerprint[i] - b.fingerprint[i];
  shift /= n;
  let total = 0;
  for (let i = 0; i < n; i++) total += Math.abs(a.fingerprint[i] - b.fingerprint[i] - shift);
  return total / n;
}

function centerDistance(a: CardObservation, b: CardObservation) {
  return Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1]);
}

function samePose(a: CardObservation, b: CardObservation) {
  return centerDistance(a, b) < 0.025
    && Math.abs(a.span[0] - b.span[0]) < 0.035
    && Math.abs(a.span[1] - b.span[1]) < 0.035;
}

export class TurboTracking {
  private emptySince: number | null = null;
  private emptySamples = 0;
  private lastCapture: CardObservation | null = null;
  private previous: CardObservation | null = null;
  private stableSince = 0;
  private samples = 0;
  private incomplete = false;
  interruptedCandidates = 0;

  get stableDuration() {
    return this.previous ? this.previous.at - this.stableSince : 0;
  }

  get matchedFingerprint() {
    return this.lastCapture?.fingerprint;
  }

  get capturedName() {
    return this.lastCapture?.identity?.name;
  }

  observeLive(card: CardObservation | null, slot: "empty" | "blocked" | "card", at: number, qualityWindowMs = 0) {
    this.emptySamples = slot === "empty" ? this.emptySamples + 1 : 0;
    if (this.emptySamples >= 2) this.lastCapture = null;
    if (!card || card.sharpness < MIN_SHARPNESS) {
      if (this.incomplete) this.interruptedCandidates += 1;
      this.previous = null;
      this.samples = 0;
      this.incomplete = false;
      return card ? "focus" : "searching";
    }
    const previous = this.previous;
    const last = this.lastCapture;
    const identity = card.identity?.oracle_id;
    const accepted = last && (card.sameFrame || (identity && last.identity
      ? identity === last.identity.oracle_id : artworkDistance(card, last) < 22));
    this.previous = card;
    if (accepted) {
      this.samples = 0;
      this.incomplete = false;
      return "waiting";
    }
    const agrees = previous && at - previous.at <= 420 && (identity || previous.identity
      ? identity === previous.identity?.oracle_id : artworkDistance(card, previous) < 16);
    if (!agrees || this.samples === 0) {
      this.samples = 1;
      this.stableSince = at;
      this.incomplete = true;
      return "tracking";
    }
    this.samples += 1;
    const elapsed = at - this.stableSince;
    const previousQuality = previous?.textSharpness ?? previous?.sharpness ?? 0;
    const improvingFocus = qualityWindowMs > 0 && elapsed < 650
      && (card.textSharpness ?? card.sharpness) > previousQuality * 1.12;
    return elapsed < qualityWindowMs || improvingFocus ? "tracking" : "ready";
  }

  observeSlot(card: CardObservation | null, slot: "empty" | "blocked" | "card", at: number, stabilizationMs: number, automatic = false) {
    if (slot === "empty") {
      this.emptySince ??= at;
      this.emptySamples += 1;
      if (this.emptySamples >= 2 && at - this.emptySince >= (automatic ? 350 : 130)) this.lastCapture = null;
    } else {
      this.emptySince = null;
      this.emptySamples = 0;
    }
    if (!card || card.sharpness < MIN_SHARPNESS) {
      if (this.incomplete) this.interruptedCandidates += 1;
      this.previous = null;
      this.samples = 0;
      this.incomplete = false;
      return card ? "focus" : "searching";
    }
    const previous = this.previous;
    this.previous = card;
    if (!previous || at - previous.at > TRACK_GAP_MS || !samePose(card, previous)
      || artworkDistance(card, previous) > 7) {
      this.samples = 1;
      this.stableSince = at;
      this.incomplete = true;
      return "tracking";
    }
    this.samples += 1;
    if (this.samples < 3 || at - this.stableSince < stabilizationMs) return "tracking";
    // Replacing a card without an empty sample requires a genuinely different
    // picture in the same seat. Motion and missing contours never unlock it.
    const replacement = this.lastCapture && (automatic || centerDistance(card, this.lastCapture) < 0.10)
      && artworkDistance(card, this.lastCapture) >= 23;
    if (!this.lastCapture || replacement) return "ready";
    this.incomplete = false;
    return "waiting";
  }

  captured(card: CardObservation | null) {
    if (card) this.lastCapture = card;
    this.incomplete = false;
  }
}
