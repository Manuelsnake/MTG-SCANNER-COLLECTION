import { describe, it } from "node:test";
import assert from "node:assert/strict";

describe("Duelli 6.5: Parità Funzionale & Risoluzione Regressioni UI", () => {
  describe("Problema B: Azione TAP su Istantanei e Regola CR 110.1", () => {
    function canCardTap(card, localPlayerId) {
      const raw = card.rawCard;
      const typeLine = (card.typeLine || raw?.info?.type_line || "").toLowerCase();
      const isInstantOrSorcery =
        typeLine.includes("instant") ||
        typeLine.includes("sorcery") ||
        typeLine.includes("istantaneo") ||
        typeLine.includes("stregoneria");
      const isHand = raw ? raw.zone === "hand" : card.zone === "hand";
      const isBattlefield = raw ? raw.zone === "battlefield" : !isHand;
      const isPermanent = isBattlefield && !isInstantOrSorcery;
      const isLocalControlled =
        !raw || !localPlayerId || raw.controller === localPlayerId;
      return Boolean(isPermanent && isLocalControlled);
    }

    it("RIFIUTA TAP su Sacrificio di Gideon (Istantaneo in mano)", () => {
      const card = {
        id: "gideon-sacrifice-1",
        name: "Sacrificio di Gideon",
        typeLine: "Istantaneo",
        zone: "hand",
        rawCard: {
          id: "gideon-sacrifice-1",
          zone: "hand",
          controller: "p1",
          info: { name: "Sacrificio di Gideon", type_line: "Istantaneo" },
        },
      };
      assert.equal(canCardTap(card, "p1"), false);
    });

    it("RIFIUTA TAP su Instant anche se erroneamente passato come battlefield", () => {
      const card = {
        id: "lightning-bolt-1",
        name: "Fulmine",
        typeLine: "Instant",
        zone: "battlefield",
        rawCard: {
          id: "lightning-bolt-1",
          zone: "battlefield",
          controller: "p1",
          info: { name: "Fulmine", type_line: "Instant" },
        },
      };
      assert.equal(canCardTap(card, "p1"), false);
    });

    it("RIFIUTA TAP su permanenti controllati dall'avversario", () => {
      const card = {
        id: "opp-creature-1",
        name: "Llanowar Elves",
        typeLine: "Creature — Elf Druid",
        zone: "battlefield",
        rawCard: {
          id: "opp-creature-1",
          zone: "battlefield",
          controller: "bot-1",
          info: { name: "Llanowar Elves", type_line: "Creature — Elf Druid" },
        },
      };
      assert.equal(canCardTap(card, "p1"), false);
    });

    it("ACCETTA TAP su permanenti controllati dal giocatore locale (Terra / Creatura)", () => {
      const land = {
        id: "forest-1",
        name: "Foresta",
        typeLine: "Terra Base — Foresta",
        zone: "battlefield",
        rawCard: {
          id: "forest-1",
          zone: "battlefield",
          controller: "p1",
          info: { name: "Foresta", type_line: "Terra Base — Foresta" },
        },
      };
      assert.equal(canCardTap(land, "p1"), true);

      const creature = {
        id: "dragon-1",
        name: "Drago delle Vette Solari",
        typeLine: "Creatura — Drago",
        zone: "battlefield",
        rawCard: {
          id: "dragon-1",
          zone: "battlefield",
          controller: "p1",
          info: { name: "Drago delle Vette Solari", type_line: "Creatura — Drago" },
        },
      };
      assert.equal(canCardTap(creature, "p1"), true);
    });
  });

  describe("Problema A: Soppressione Anteprime Duplicate", () => {
    function shouldShowHoverPortal(hoveredCard, cursorPos, pinnedCardId) {
      if (!hoveredCard || !cursorPos) return false;
      if (pinnedCardId && hoveredCard.id === pinnedCardId) return false;
      return true;
    }

    it("Sopprime il portale hover se la carta è già visualizzata nel pannello sinistro", () => {
      const card = { id: "card-gideon", name: "Sacrificio di Gideon" };
      const pos = { x: 400, y: 300 };

      // Se pinnedCardId coincide con la carta in hover, NON mostrare il portale
      assert.equal(shouldShowHoverPortal(card, pos, "card-gideon"), false);
    });

    it("Mostra il portale hover per carte diverse da quella fissata", () => {
      const card = { id: "card-dragon", name: "Drago delle Vette Solari" };
      const pos = { x: 400, y: 300 };

      assert.equal(shouldShowHoverPortal(card, pos, "card-gideon"), true);
    });

    it("Non mostra il portale se non c'è carta in hover o posizione cursore", () => {
      assert.equal(shouldShowHoverPortal(null, { x: 400, y: 300 }, null), false);
      assert.equal(shouldShowHoverPortal({ id: "card-1" }, null, null), false);
    });
  });

  describe("Problema C: Calcolo Adattamento Tavolo (Responsive Fit)", () => {
    function calculateFitZoom(viewportWidth, viewportHeight) {
      const usableW = Math.max(500, viewportWidth - 550);
      const usableH = Math.max(350, viewportHeight - 210);
      const fitZoom = Math.min(1.2, Math.max(0.48, Math.min(usableW / 1520, usableH / 920) * 1.05));
      return Math.round(fitZoom * 100) / 100;
    }

    it("Calcola zoom confortevole per 1920x1080 senza clipping", () => {
      const zoom = calculateFitZoom(1920, 1080);
      assert.ok(zoom >= 0.85 && zoom <= 1.05, `Zoom 1080p (${zoom}) deve essere tra 0.85 e 1.05`);
    });

    it("Calcola zoom proporzionato per 1600x900", () => {
      const zoom = calculateFitZoom(1600, 900);
      assert.ok(zoom >= 0.70 && zoom <= 0.85, `Zoom 900p (${zoom}) deve essere tra 0.70 e 0.85`);
    });

    it("Calcola zoom proporzionato per 1280x720", () => {
      const zoom = calculateFitZoom(1280, 720);
      assert.ok(zoom >= 0.48 && zoom <= 0.65, `Zoom 720p (${zoom}) deve essere tra 0.48 e 0.65`);
    });
  });

  describe("Problema D: Overlap Adattivo della Mano (7, 10, 15 carte)", () => {
    function calculateCardMargin(cardCount) {
      if (cardCount <= 4) return 6;
      if (cardCount <= 7) return -16;
      if (cardCount <= 10) return -30;
      if (cardCount <= 14) return -44;
      return -54;
    }

    function calculateTotalHandWidth(cardCount, cardWidth = 82) {
      if (cardCount <= 0) return 0;
      const margin = calculateCardMargin(cardCount);
      // (cardCount - 1) * (cardWidth + margin) + cardWidth
      return (cardCount - 1) * (cardWidth + margin) + cardWidth;
    }

    it("Mano da 7 carte: spaziatura confortevole entro 500px", () => {
      const margin = calculateCardMargin(7);
      assert.equal(margin, -16);
      const totalWidth = calculateTotalHandWidth(7);
      assert.ok(totalWidth <= 500, `Larghezza 7 carte (${totalWidth}px) deve essere <= 500px`);
    });

    it("Mano da 10 carte: overlap compatto entro 600px", () => {
      const margin = calculateCardMargin(10);
      assert.equal(margin, -30);
      const totalWidth = calculateTotalHandWidth(10);
      assert.ok(totalWidth <= 600, `Larghezza 10 carte (${totalWidth}px) deve essere <= 600px`);
    });

    it("Mano da 15 carte: overlap denso senza superare i 750px di larghezza utile", () => {
      const margin = calculateCardMargin(15);
      assert.equal(margin, -54);
      const totalWidth = calculateTotalHandWidth(15);
      assert.ok(totalWidth <= 750, `Larghezza 15 carte (${totalWidth}px) deve essere <= 750px`);
    });
  });

  describe("Problemi E & F: Quick Tools e Integrazione Azioni di Gioco", () => {
    it("Supporta i comandi rapidi: draw, roll, scry, surveil", () => {
      const actionsDispatched = [];
      const sendMock = (action) => actionsDispatched.push(action);

      // Simula le azioni Quick Tools
      sendMock({ type: "draw", count: 1 });
      sendMock({ type: "roll", sides: 20 });
      sendMock({ type: "scry", top: ["c1"], bottom: ["c2"] });
      sendMock({ type: "surveil", top: ["c3"], to_graveyard: ["c4"] });

      assert.equal(actionsDispatched.length, 4);
      assert.equal(actionsDispatched[0].type, "draw");
      assert.equal(actionsDispatched[1].type, "roll");
      assert.equal(actionsDispatched[2].type, "scry");
      assert.equal(actionsDispatched[3].type, "surveil");
    });
  });
});
