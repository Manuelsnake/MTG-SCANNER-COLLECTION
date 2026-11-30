import assert from "node:assert/strict";
import test from "node:test";
import { duelLink, readDuelLink } from "../src/pages/duels/invitation.ts";

test("i link di Duelli precompilano soltanto codici validi", () => {
  assert.deepEqual(readDuelLink(duelLink("K7M4P2Q8XY")), {code: "K7M4P2Q8XY", routes: []});
  assert.deepEqual(readDuelLink("  MANATECA://JOIN/k7m4p2q8xy/ "), {code: "K7M4P2Q8XY", routes: []});
  const routes = ["192.168.1.96:47641", "100.64.0.1:47642"];
  assert.deepEqual(readDuelLink(duelLink("K7M4P2Q8XY", routes)), {code: "K7M4P2Q8XY", routes});
  for (const invalid of [
    "https://join/K7M4P2Q8XY", "manateca://join/K7M4P2Q8",
    "manateca://join/K7M4P2Q8XI", "manateca://join/K7M4P2Q8XY?address=1.2.3.4",
    "manateca://join@localhost/K7M4P2Q8XY",
    "manateca://join/K7M4P2Q8XY?via=192.168.1.96:70000",
  ]) assert.equal(readDuelLink(invalid), null);
});
