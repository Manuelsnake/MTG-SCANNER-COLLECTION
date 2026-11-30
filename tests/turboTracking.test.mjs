import assert from "node:assert/strict";
import test from "node:test";
import { TurboTracking } from "../src/pages/turboTracking.ts";
import { centeredTurboRoi, slotOnSensor, slotSample } from "../src/pages/turboSlot.ts";

test("il riquadro iniziale Turbo è centrato e valido per anteprime orizzontali e verticali", () => {
  for (const [width, height, rotation] of [[960, 540, 0], [540, 960, 90]]) {
    const roi = centeredTurboRoi(width, height);
    assert.ok(roi.width < 1 && roi.height < 1);
    assert.ok(Math.abs(roi.x + roi.width / 2 - 0.5) < 1e-10);
    assert.ok(Math.abs(roi.y + roi.height / 2 - 0.5) < 1e-10);
    assert.ok(slotOnSensor(roi, 1920, 1080, width, height, rotation, false, false, 1));
  }
});

const a = [30, 45, 70, 45, 80, 40, 70, 90, 30];
const b = [210, 25, 150, 170, 20, 120, 110, 190, 90];
const sample = (at, fingerprint = a, x = 0.5, sharpness = 20) =>
  ({ at, fingerprint, center: [x, 0.5], span: [0.8, 0.8], sharpness });
const card = (track, at, fingerprint, x, sharpness) =>
  track.observeSlot(sample(at, fingerprint, x, sharpness), "card", at, 220);

test("Turbo automatico attende il vuoto persistente e ammette la carta successiva fuori centro", () => {
  const track = new TurboTracking();
  const observe = (at, fingerprint = a, x = 0.5) =>
    track.observeSlot(sample(at, fingerprint, x), "card", at, 220, true);
  assert.equal(observe(0), "tracking");
  assert.equal(observe(160), "tracking");
  assert.equal(observe(320), "ready");
  track.captured(sample(320));
  track.observeSlot(null, "empty", 480, 220, true);
  track.observeSlot(null, "empty", 660, 220, true);
  assert.equal(observe(800), "tracking");
  assert.equal(observe(960), "tracking");
  assert.equal(observe(1120), "waiting");
  assert.equal(observe(1280, b, 0.72), "tracking");
  assert.equal(observe(1440, b, 0.72), "tracking");
  assert.equal(observe(1600, b, 0.72), "ready");
});

test("Turbo live vota due identità concordi mentre la carta si muove, senza aspettare il vano vuoto", () => {
  const track = new TurboTracking();
  const view = (at, id, fingerprint, center) => ({
    ...sample(at, fingerprint, center), identity: { oracle_id: id, name: id, score: 0.8 },
  });
  const first = view(10, "A", a, 0.27);
  const second = view(115, "A", a, 0.61);
  assert.equal(track.observeLive(first, "card", 10), "tracking");
  assert.equal(track.observeLive(second, "card", 115), "ready");
  track.captured(second);
  assert.equal(track.observeLive({ ...view(230, "A", a, 0.77), sameFrame: true }, "card", 230), "waiting");
  assert.equal(track.observeLive(view(330, "B", b, 0.64), "card", 330), "tracking");
  assert.equal(track.observeLive(view(425, "C", a, 0.25), "card", 425), "tracking");
  assert.equal(track.observeLive(view(515, "B", b, 0.23), "card", 515), "tracking");
  const replacement = view(620, "B", b, 0.51);
  assert.equal(track.observeLive(replacement, "card", 620), "ready");
  track.captured(replacement);
  track.observeLive(null, "blocked", 710);
  assert.equal(track.observeLive(view(790, "B", b, 0.5), "card", 790), "waiting");
  track.observeLive(null, "empty", 875);
  track.observeLive(null, "empty", 980);
  assert.equal(track.observeLive(view(1090, "B", b, 0.50), "card", 1090), "tracking");
  assert.equal(track.observeLive(view(1185, "B", b, 0.45), "card", 1185), "ready");
});

test("una carta leggibile senza identità entra una sola volta per la revisione", () => {
  const track = new TurboTracking();
  assert.equal(track.observeLive(sample(10), "card", 10), "tracking");
  assert.equal(track.observeLive(sample(120, a, 0.7), "card", 120), "ready");
  track.captured(sample(120, a, 0.7));
  assert.equal(track.observeLive(sample(210, a, 0.3), "card", 210), "waiting");
});

test("la finestra qualità raccoglie i fotogrammi dopo il primo rilevamento senza riarmare la carta", () => {
  const track = new TurboTracking();
  const observe = (at, sharpness) => track.observeLive(sample(at, a, 0.5, sharpness), "card", at, 260);
  assert.equal(observe(0, 12), "tracking");
  assert.equal(observe(120, 20), "tracking");
  assert.equal(observe(240, 45), "tracking");
  assert.equal(observe(360, 39), "ready");
  track.captured(sample(240, a, 0.5, 45));
  assert.equal(observe(480, 50), "waiting");
  assert.equal(track.observeLive(sample(600, b), "card", 600, 260), "tracking");
  assert.equal(track.observeLive(sample(720, b), "card", 720, 260), "tracking");
  assert.equal(track.observeLive(sample(840, b), "card", 840, 260), "tracking");
  assert.equal(track.observeLive(sample(960, b), "card", 960, 260), "ready");
});

test("la messa a fuoco ancora in miglioramento estende brevemente la selezione con un limite", () => {
  const track = new TurboTracking();
  for (const [at, detail] of [[0, 5], [120, 8], [240, 16], [360, 24], [480, 36], [600, 54]]) {
    const frame = { ...sample(at), textSharpness: detail };
    assert.equal(track.observeLive(frame, "card", at, 260), "tracking");
  }
  assert.equal(track.observeLive({ ...sample(720), textSharpness: 80 }, "card", 720, 260), "ready");
});

function start() {
  const track = new TurboTracking();
  assert.equal(card(track, 0), "tracking");
  assert.equal(card(track, 160), "tracking");
  assert.equal(card(track, 320), "ready");
  track.captured(sample(320));
  return track;
}

test("carta ferma e variazione di luce non creano ulteriori scatti", () => {
  const track = start();
  for (let at = 480; at < 5500; at += 160) {
    assert.equal(card(track, at, a.map((value) => value + 16), 0.51), "waiting");
  }
});

test("una carta diversa stabile può seguire A direttamente", () => {
  const track = start();
  assert.equal(card(track, 480, b), "tracking");
  assert.equal(card(track, 640, b), "tracking");
  assert.equal(card(track, 800, b), "ready");
});

test("una carta diversa stabile leggermente decentrata può seguire A", () => {
  const track = start();
  assert.equal(card(track, 480, b, 0.56), "tracking");
  assert.equal(card(track, 640, b, 0.56), "tracking");
  assert.equal(card(track, 800, b, 0.56), "ready");
});

test("una sola lettura vuota e un'occlusione non riarmano il vano", () => {
  const track = start();
  track.observeSlot(null, "blocked", 480, 220);
  track.observeSlot(null, "empty", 640, 220);
  track.observeSlot(null, "blocked", 800, 220);
  card(track, 960);
  card(track, 1120);
  assert.equal(card(track, 1280), "waiting");
});

test("due campioni del vano vuoto permettono un'altra copia identica", () => {
  const track = start();
  track.observeSlot(null, "empty", 480, 220);
  track.observeSlot(null, "empty", 640, 220);
  card(track, 800);
  card(track, 960);
  assert.equal(card(track, 1120), "ready");
});

test("fotogrammi sfocati, brevi e riquadri spostati non riarmano", () => {
  const track = start();
  assert.equal(card(track, 480, b, 0.5, 1), "focus");
  assert.equal(card(track, 640, b, 0.68), "tracking");
  assert.equal(card(track, 800, b, 0.68), "tracking");
  assert.equal(card(track, 960, b, 0.68), "waiting");
});

test("l'intero fotogramma non può diventare il vano", () => {
  assert.equal(slotOnSensor({ x: 0, y: 0, width: 1, height: 1 }, 1920, 1080, 960, 540, 0, false, false, 1), null);
});

test("il riquadro è rimappato sul sensore anche con rotazione, specchio e zoom", () => {
  const roi = { x: 0.31, y: 0.25, width: 0.24, height: 0.55 };
  const raw = slotOnSensor(roi, 1920, 1080, 960, 540, 0, false, false, 1);
  assert.ok(raw);
  assert.ok(Math.abs(raw.x - roi.x) < 1e-10);
  const rotated = slotOnSensor({ x: 0.2, y: 0.31, width: 0.55, height: 0.24 },
    1920, 1080, 540, 960, 90, true, false, 2);
  assert.ok(rotated);
  assert.ok(Math.abs(rotated.x - 0.475) < 1e-10);
  assert.ok(Math.abs(rotated.width - 0.12) < 1e-10);
});

test("il campione lascia spazio ai bordi di una carta delimitata a filo", () => {
  const roi = { x: 0.31, y: 0.25, width: 0.24, height: 0.55 };
  const sample = slotSample(roi);
  assert.ok(sample.x < roi.x && sample.y < roi.y);
  assert.ok(sample.x + sample.width > roi.x + roi.width);
  assert.ok(sample.y + sample.height > roi.y + roi.height);
  assert.ok(roi.width * roi.height / (sample.width * sample.height) > 0.47);
  assert.equal(slotSample({ ...roi, x: 0 }).x, 0);
});
