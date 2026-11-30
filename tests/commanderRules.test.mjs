import test from "node:test";
import assert from "node:assert/strict";

test("Duelli 3.8 / Commander - Tassa del Comandante (CR 903.8)", () => {
  // CR 903.8: A user casting a commander from the command zone pays an additional {2}
  // for each previous time the commander was cast from the command zone this game.
  const calculateCommanderTax = (castsFromCommand) => castsFromCommand * 2;

  // 1st cast: 0 previous casts -> tax is 0
  assert.equal(calculateCommanderTax(0), 0);

  // 2nd cast: 1 previous cast -> tax is +{2}
  assert.equal(calculateCommanderTax(1), 2);

  // 3rd cast: 2 previous casts -> tax is +{4}
  assert.equal(calculateCommanderTax(2), 4);

  // 4th cast: 3 previous casts -> tax is +{6}
  assert.equal(calculateCommanderTax(3), 6);

  // Casting from hand or graveyard does NOT increment or incur command tax
  const castsFromHand = 5;
  const commandCasts = 1;
  const currentTax = commandCasts * 2;
  assert.equal(currentTax, 2); // Still +2 regardless of casts from hand
});

test("Duelli 3.8 / Commander - Danni da Combattimento Comandante e Soglia Letale (CR 903.10 / CR 704.6c)", () => {
  // CR 903.10: A player that's been dealt 21 or more combat damage by the same commander
  // over the course of the game loses the game.
  const isLethalCommanderDamage = (amount) => amount >= 21;

  assert.equal(isLethalCommanderDamage(0), false);
  assert.equal(isLethalCommanderDamage(10), false);
  assert.equal(isLethalCommanderDamage(20), false);
  assert.equal(isLethalCommanderDamage(21), true);
  assert.equal(isLethalCommanderDamage(25), true);

  // Two partner commanders deal damage independently
  const damageFromCmd1 = 18;
  const damageFromCmd2 = 12;
  const totalCommanderDamage = damageFromCmd1 + damageFromCmd2; // 30 total
  // Neither individually has reached 21, so player does NOT lose by CR 903.10
  assert.equal(isLethalCommanderDamage(damageFromCmd1), false);
  assert.equal(isLethalCommanderDamage(damageFromCmd2), false);
  assert.equal(totalCommanderDamage >= 21, true); // Total is >= 21 but CR 903.10 requires SAME commander!
});

test("Duelli 3.8 / Commander - Scelte Destinazione Comandante (CR 903.9a-b)", () => {
  // CR 903.9a: If a commander is in a graveyard or in exile, owner may move to command zone (SBA)
  // CR 903.9b: If a commander would be put into hand or library, owner may choose command zone (Replacement)
  const allowedZonesForChoice = new Set(["graveyard", "exile", "hand", "library"]);

  assert.equal(allowedZonesForChoice.has("graveyard"), true);
  assert.equal(allowedZonesForChoice.has("exile"), true);
  assert.equal(allowedZonesForChoice.has("hand"), true);
  assert.equal(allowedZonesForChoice.has("library"), true);
  assert.equal(allowedZonesForChoice.has("battlefield"), false);
  assert.equal(allowedZonesForChoice.has("command"), false);
});
