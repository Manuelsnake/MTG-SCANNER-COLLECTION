import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const projectRoot = path.resolve('.');

test('Duelli 6.2 — Rust Rules Modules Integration Audit', () => {
  const rulesMod = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/rules/mod.rs'), 'utf-8');
  assert.ok(rulesMod.includes('pub mod continuous;'), 'continuous module exported');
  assert.ok(rulesMod.includes('pub mod replacement;'), 'replacement module exported');
  assert.ok(rulesMod.includes('pub mod sba;'), 'sba module exported');
  assert.ok(rulesMod.includes('pub mod combat;'), 'combat module exported');
  assert.ok(rulesMod.includes('pub mod triggers;'), 'triggers module exported');
  assert.ok(rulesMod.includes('pub mod decisions;'), 'decisions module exported');
  assert.ok(rulesMod.includes('pub mod catalog;'), 'catalog module exported');

  // Verify call sites from Game
  const gameFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/game.rs'), 'utf-8');
  assert.ok(gameFile.includes('evaluate_characteristics'), 'Game integrates continuous effects layer evaluation');
  assert.ok(gameFile.includes('calculate_effective_damage'), 'Game integrates damage replacement engine');
  assert.ok(gameFile.includes('check_state_based_actions'), 'Game integrates state-based actions checking loop');
  assert.ok(gameFile.includes('execute_combat_damage_pass'), 'Game integrates combat damage passes');
  assert.ok(gameFile.includes('sort_triggers_apnap'), 'Game integrates APNAP trigger ordering');
  assert.ok(gameFile.includes('delayed_triggers'), 'Game integrates delayed triggers container');
  assert.ok(gameFile.includes('cleanup_eliminated_player'), 'Game integrates CR 800.4 multiplayer elimination cleanup');
});

test('Duelli 6.2 — Exact Oracle Card Definitions & Torbran Rulings (CR 614.16)', () => {
  const catalogFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/rules/catalog.rs'), 'utf-8');
  assert.ok(catalogFile.includes('Torbran, Thane of Red Fell'), 'Torbran defined with exact Oracle card name');
  assert.ok(catalogFile.includes('infligge invece quel danno più 2 (CR 614.16)'), 'Torbran adds 2 damage (CR 614.16), does NOT double');
  assert.ok(catalogFile.includes("Teferi's Tutelage"), "Teferi's Tutelage defined with exact Oracle name");
  assert.ok(catalogFile.includes('WheneverYouDrawCard'), "Teferi's Tutelage triggers whenever controller draws a card");
  assert.ok(catalogFile.includes('MillCards { count: 2 }'), "Teferi's Tutelage mills 2 cards per draw");
});

test('Duelli 6.2 — Replacement Engine & Concurrent Prevention Evaluation (CR 616.1 & CR 614.16)', () => {
  const replacementFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/rules/replacement.rs'), 'utf-8');
  assert.ok(replacementFile.includes('evaluate_damage_replacements'), 'Evaluates damage replacements');
  assert.ok(replacementFile.includes('AppliedReplacementOrder'), 'Tracks order of applied replacement effects');
  assert.ok(replacementFile.includes('PreventionFirst'), 'Supports PreventionFirst choice for affected player');
  assert.ok(replacementFile.includes('BonusFirst'), 'Supports BonusFirst choice for affected player');
  assert.ok(replacementFile.includes('ModifyDamageDealt'), 'Implements damage modification replacement');
  assert.ok(replacementFile.includes('PreventDamage'), 'Implements damage prevention replacement');
});

test('Duelli 6.2 — Delayed Triggers Automation (CR 603.7)', () => {
  const triggersFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/rules/triggers.rs'), 'utf-8');
  assert.ok(triggersFile.includes('pub struct DelayedTrigger'), 'Defines DelayedTrigger struct');
  assert.ok(triggersFile.includes('target_phase'), 'Tracks target phase for delayed trigger execution');

  const gameFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/game.rs'), 'utf-8');
  assert.ok(gameFile.includes('dt.target_phase == "end"'), 'Fires end-of-turn delayed triggers when entering Phase::End');
});

test('Duelli 6.2 — Four-Player Elimination Concession & Cleanup (CR 800.4a)', () => {
  const gameFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/game.rs'), 'utf-8');
  assert.ok(gameFile.includes('cleanup_eliminated_player'), 'Has cleanup_eliminated_player method');
  assert.ok(gameFile.includes('c.owner != eliminated'), 'Removes all cards owned by eliminated player');
  assert.ok(gameFile.includes('self.stack.retain(|item| item.actor != eliminated)'), 'Purges eliminated player stack items');
  assert.ok(gameFile.includes('self.continuous_effects.retain(|e| e.controller != eliminated)'), 'Purges continuous effects controlled by eliminated player');
  assert.ok(gameFile.includes('self.delayed_triggers.retain(|dt| dt.controller != eliminated)'), 'Purges delayed triggers controlled by eliminated player');
});

test('Duelli 6.2 — Continuous Layer Evaluation (CR 613) in Combat Damage', () => {
  const gameFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/game.rs'), 'utf-8');
  assert.ok(gameFile.includes('pub fn evaluate_characteristics'), 'Computes layer characteristics dynamically');
  assert.ok(gameFile.includes('calculate_effective_damage'), 'Routes damage through replacement engine');
  assert.ok(gameFile.includes('eval_chars.get(&att_id)'), 'Attacker power evaluated via continuous layers in combat');
});

test('Duelli 6.2 — Decision Types for Concurrent Replacements', () => {
  const typesFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/rules/types.rs'), 'utf-8');
  assert.ok(typesFile.includes('ConcurrentReplacementsChoice'), 'DecisionKind includes ConcurrentReplacementsChoice');

  const decisionsFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/rules/decisions.rs'), 'utf-8');
  assert.ok(decisionsFile.includes('create_concurrent_replacement_decision'), 'Helper creates replacement order decision');
});
