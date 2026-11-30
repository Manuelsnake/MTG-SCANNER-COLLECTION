import assert from "node:assert/strict";
import test from "node:test";
import { mergeTurboQueue, scannerConfirmationCard, scannerConfirmationInput, turboCaptureRow } from "../src/pages/turboQueue.ts";

const printing = { scryfall_id: "printing-1", oracle_id: "oracle-1", name: "Example", set_code: "tst", collector_number: "3", lang: "it" };
const recognized = (id = "turbo-1", status = "high") => ({ ...turboCaptureRow(id, "thumbnail"), confidence_status: status,
  suggested_card: printing, selected_printing: null, quantity: 2, language: "it", finish: "foil", condition: "LP",
  collection_ids: ["old-collection"], location_id: "old-location" });

test("le 68 carte Turbo riconosciute sono confermabili anche senza selezione automatica della stampa", () => {
  const rows = Array.from({ length: 68 }, (_, i) => recognized(`turbo-${i}`));
  assert.equal(rows.filter(scannerConfirmationCard).length, 68);
  assert.equal(rows.map(row => scannerConfirmationInput(row)).filter(Boolean).length, 68);
});

test("le carte Turbo incerte restano da rivedere fino alla selezione esplicita", () => {
  for (const status of ["processing", "candidates", "no_match"]) {
    assert.equal(scannerConfirmationCard(recognized("turbo-1", status)), null);
    assert.equal(scannerConfirmationInput(recognized("turbo-1", status)), null);
  }
  assert.equal(scannerConfirmationCard({ ...recognized("turbo-1", "candidates"), selected_printing: printing }), printing);
  assert.equal(scannerConfirmationCard(recognized("import-1", "candidates")), printing);
  assert.equal(scannerConfirmationCard({ ...recognized(), suggested_card: null }), null);
});

test("la conferma conserva quantità e attributi e applica le destinazioni del gruppo", () => {
  const row = recognized();
  const input = scannerConfirmationInput(row);
  assert.equal(input.scryfall_id, "printing-1");
  assert.equal(input.quantity, 2);
  assert.equal(input.language, "it");
  assert.equal(input.finish, "foil");
  assert.equal(input.condition, "LP");
  assert.deepEqual(input.collection_ids, ["old-collection"]);
  assert.equal(input.location_id, "old-location");
  const batch = scannerConfirmationInput(row, { collectionId: "new-collection", locationId: "new-location" });
  assert.deepEqual(batch.collection_ids, ["new-collection"]);
  assert.equal(batch.location_id, "new-location");
  assert.equal(scannerConfirmationInput({ ...row, selected_printing: { ...printing, scryfall_id: "chosen" } }).scryfall_id, "chosen");
});

test("le acquisizioni turbo entrano nella stessa coda senza duplicare e i tentativi aggiornano il risultato", () => {
  const webcam = { id: "webcam", state: "high" };
  const first = { id: "turbo-1", state: "no_match" };
  const second = { id: "turbo-2", state: "candidates" };
  const queue = mergeTurboQueue([webcam], [first, second]);
  assert.deepEqual(queue.map((row) => row.id), ["turbo-1", "turbo-2", "webcam"]);
  const retried = mergeTurboQueue(queue, [{ id: "turbo-1", state: "high" }]);
  assert.equal(retried.length, 3);
  assert.equal(retried[0].state, "high");
  assert.deepEqual(retried[2], webcam);
});
