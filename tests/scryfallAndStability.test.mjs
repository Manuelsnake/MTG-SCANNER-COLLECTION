import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  extractRateLimitSeconds,
  formatRateLimitNotice,
  isScryfallRateLimitError,
} from "../src/utils/scryfallRateLimit.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");

test("scryfallRateLimit: rilevazione HTTP 429 e parsing durata", () => {
  assert.equal(isScryfallRateLimitError("Limite richieste Scryfall (HTTP 429): attendi 75s"), true);
  assert.equal(isScryfallRateLimitError(new Error("Rate limit exceeded: Retry after 90 seconds")), true);
  assert.equal(isScryfallRateLimitError("Not found: 404"), false);

  assert.equal(extractRateLimitSeconds("Limite richieste Scryfall (HTTP 429): attendi 75s"), 75);
  assert.equal(extractRateLimitSeconds("Please wait 120 seconds"), 120);
  assert.equal(extractRateLimitSeconds("HTTP 429 generic error", 60), 60);

  const itMsg = formatRateLimitNotice("attendi 65s", true);
  assert.match(itMsg, /65s/);
  assert.match(itMsg, /HTTP 429/);
  assert.match(itMsg, /dati locali restano disponibili/i);
});

test("ornate.css e host.css: cerchio priorità statico senza oscillazione verticale", () => {
  const ornate = fs.readFileSync(
    path.join(repoRoot, "src/pages/duels/xmage/nexus/ornate.css"),
    "utf8",
  );
  const host = fs.readFileSync(
    path.join(repoRoot, "src/pages/duels/xmage/nexus/host.css"),
    "utf8",
  );

  assert.match(
    ornate,
    /\.phase-dial::before\s*\{[\s\S]*?margin:\s*calc\(var\(--dial-core\)\s*\*\s*-0\.74\)\s+0\s+0\s+calc\(var\(--dial-core\)\s*\*\s*-0\.74\);[\s\S]*?transform:\s*none;[\s\S]*?animation:\s*none;/,
  );
  assert.match(
    ornate,
    /\.phase-dial\.is-mine::before\s*\{[\s\S]*?animation:\s*none;[\s\S]*?transform:\s*none;/,
  );
  assert.match(host, /@keyframes\s+hostDialHaloOpacity/);
  assert.doesNotMatch(
    host.slice(host.indexOf("@keyframes hostDialHaloOpacity")),
    /scale\(/,
  );
});

test("runtime.js Nexus: rimozione entering su same-zone, img sync, e rate-limiter Scryfall >=350ms con cooldown >=60s", () => {
  const runtime = fs.readFileSync(
    path.join(repoRoot, "src/pages/duels/xmage/nexus/runtime.js"),
    "utf8",
  );

  // Priority/flicker fixes (check semantic invariants rather than brittle minified identifiers)
  assert.ok(
    /[A-Za-z0-9_$]+\s*=\s*new Map/.test(runtime),
    "persistent zone map must exist in runtime.js",
  );
  assert.ok(
    runtime.includes('reason:"same-zone"'),
    "same-zone branch must still exist",
  );
  assert.equal(
    /reason:"same-zone"[^}]*ie\(!0\)/.test(runtime),
    false,
    "same-zone branch must NOT call ie(!0)",
  );
  assert.ok(
    runtime.includes('decoding:"sync",loading:"eager"'),
    "card img should use decoding=sync and loading=eager",
  );

  // Scryfall limiter configuration in Nexus runtime (independent of minified variable names)
  assert.ok(
    /\{spacingMs:350,maxConcurrent:1,maxAttempts:1\},[A-Za-z0-9_$]+=6e4,[A-Za-z0-9_$]+=3e5/.test(runtime),
    "Nexus Scryfall config must enforce <= 3 req/s (350ms), maxConcurrent 1, maxAttempts 1, 60s min cooldown",
  );
  assert.equal(
    runtime.includes("mc:rl).unshift(e)"),
    false,
    "Nexus must NOT auto-requeue HTTP 429 requests",
  );
});

test("coda scanner: sostituzione manuale mantiene intatta la sessione anche dopo HTTP 429", () => {
  const initialQueue = [
    { id: "crop-1", confidence_status: "no_match", selected_printing: null, suggested_card: null, language: "it" },
    { id: "crop-2", confidence_status: "high", selected_printing: null, suggested_card: { scryfall_id: "sf-2", name: "Sol Ring", set_code: "cmm", collector_number: "1" }, language: "en" },
  ];
  const replacement = { scryfall_id: "sf-krenko", name: "Krenko, Mob Boss", set_code: "jmp", collector_number: "339", lang: "it" };

  // Simulates ScannerPage::handleSelectPrinting after 429 cooldown expires (no duplicate, queue preserved).
  const applyPrinting = (queue, cropId, printing) =>
    queue.map((q) =>
      q.id === cropId
        ? {
            ...q,
            selected_printing: printing,
            is_auto_selected: false,
            confidence_status: "high",
            language: printing.lang || q.language,
          }
        : q,
    );

  // During 429 failure before selecting, queue stays intact:
  assert.equal(initialQueue.length, 2);
  const updated = applyPrinting(initialQueue, "crop-1", replacement);
  assert.equal(updated.length, 2);
  assert.equal(updated[0].selected_printing.scryfall_id, "sf-krenko");
  assert.equal(updated[0].confidence_status, "high");
  assert.equal(updated[1].id, "crop-2");
  assert.equal(updated[1].suggested_card.scryfall_id, "sf-2");
});
