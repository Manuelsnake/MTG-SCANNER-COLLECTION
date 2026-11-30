import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { findAssistantHelp } from "../src/pages/assistantHelp.ts";

const guideText = {
  it: findAssistantHelp("Duelli Commander", "it", "help").steps.join("\n"),
  en: findAssistantHelp("Commander Duels", "en", "help").steps.join("\n"),
};

// Track public labels, so changes to styling and internal logic do not trigger warnings.
const references = [
  ["src/components/Navbar.tsx", [["Duelli", "Duels"]]],
  ["src/pages/duels/xmage/CommanderScreens.tsx", [
    ["Avvia Commander", "Start Commander"],
    ["Crea partita", "Create match"],
    ["Apri stanza privata", "Open private room"],
    ["Unisciti a partita", "Join match"],
    ["Entra nella stanza", "Join room"],
    ["VPN privata già connessa", "Connected private VPN"],
  ]],
  ["src/pages/duels/xmage/nexus/entry.tsx.txt", [
    ["Mazzo e sleeve", "Deck and sleeve"],
    ["Cambia avatar", "Change avatar"],
    ["Cambia campo", "Change battlefield"],
    ["Pronto", "Ready"],
    ["Inizia partita", "Start match"],
    ["Copia codice LAN", "Copy LAN code"],
    ["Copia invito privato", "Copy private invitation"],
  ]],
  ["src/pages/duels/xmage/DuelsDeckCheck.tsx", [["Verifica per Duelli", "Verify for Duels"]]],
  ["src/pages/duels/xmage/TablePreferences.tsx", [["Dorso del grimorio", "Library sleeve"]]],
];

test("i riferimenti della guida Duelli corrispondono alle etichette dell’interfaccia", () => {
  const warnings = [];
  for (const [path, labels] of references) {
    const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    for (const [italian, english] of labels) {
      for (const [language, label] of [["it", italian], ["en", english]]) {
        if (!source.includes(`"${label}"`) && !source.includes(`'${label}'`)) {
          warnings.push(`${path}: ricontrollare «${label}» (${language}) nell’interfaccia e nella guida.`);
        } else if (!guideText[language].includes(label)) {
          warnings.push(`src/pages/assistantHelp.ts: ricontrollare il riferimento a «${label}» (${language}).`);
        }
      }
    }
  }
  assert.deepEqual(warnings, []);
});
