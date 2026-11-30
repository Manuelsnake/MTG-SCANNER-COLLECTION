import assert from "node:assert/strict";
import test from "node:test";
import { preferNativeCameraResolution } from "../src/pages/cameraResolution.ts";

function camera(accept) {
  const calls = [];
  const track = {
    getCapabilities: () => ({ width: { max: 4096 }, height: { max: 4096 } }),
    getSettings: () => ({ width: 640, height: 480 }),
    getConstraints: () => ({ deviceId: { exact: "ivcam" }, frameRate: { ideal: 30 } }),
    applyConstraints: async options => {
      calls.push(options);
      if (!accept(options.width.exact, options.height.exact)) throw Error("Unsupported mode");
    },
  };
  return { track, calls };
}

test("la risoluzione massima richiede una coppia 4K valida conservando dispositivo e vincoli", async () => {
  const { track, calls } = camera(() => true);
  await preferNativeCameraResolution(track);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { deviceId: { exact: "ivcam" }, frameRate: { ideal: 30 }, width: { exact: 3840 }, height: { exact: 2160 }, resizeMode: "none" });
});

test("un driver che rifiuta 4K e 1440p ripiega su 1080p senza bloccare l'avvio", async () => {
  const { track, calls } = camera((w, h) => w === 1920 && h === 1080);
  await preferNativeCameraResolution(track);
  assert.deepEqual(calls.map(c => [c.width.exact, c.height.exact]), [[3840, 2160], [2560, 1440], [1920, 1080]]);
});

test("la negoziazione non abbassa una risoluzione già più alta e tollera driver senza capacità", async () => {
  const { track, calls } = camera(() => false);
  track.getSettings = () => ({ width: 4096, height: 2160 });
  await preferNativeCameraResolution(track);
  assert.equal(calls.length, 0);
  await preferNativeCameraResolution({ getCapabilities: () => ({}) });
});
