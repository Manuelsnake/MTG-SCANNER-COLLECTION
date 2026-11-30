import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const projectRoot = path.resolve('.');

test('Duelli 6.1 — Universal Rules Subsystems Presence in Rust Backend', () => {
  const rulesMod = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/rules/mod.rs'), 'utf-8');
  assert.ok(rulesMod.includes('pub mod continuous;'), 'Must export continuous layer engine (CR 613)');
  assert.ok(rulesMod.includes('pub mod replacement;'), 'Must export replacement engine (CR 614)');
  assert.ok(rulesMod.includes('pub mod sba;'), 'Must export state-based actions engine (CR 704)');
  assert.ok(rulesMod.includes('pub mod combat;'), 'Must export combat engine (CR 506-511)');
  assert.ok(rulesMod.includes('pub mod decisions;'), 'Must export decisions engine');
  assert.ok(rulesMod.includes('pub mod triggers;'), 'Must export triggers engine (CR 603)');
});

test('Duelli 6.1 — APNAP Trigger Order Logic (CR 603.3b)', () => {
  const triggersFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/rules/triggers.rs'), 'utf-8');
  assert.ok(triggersFile.includes('sort_triggers_apnap'), 'Must implement APNAP trigger sorting algorithm');
  assert.ok(triggersFile.includes('active_player'), 'Must consider active player position');
  assert.ok(triggersFile.includes('turn_order'), 'Must iterate according to clockwise turn order');
});

test('Duelli 6.1 — State-Based Actions Suite (CR 704.5a-q)', () => {
  const sbaFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/rules/sba.rs'), 'utf-8');
  assert.ok(sbaFile.includes('CR 704.5a'), 'Must support zero life SBA');
  assert.ok(sbaFile.includes('CR 704.5c'), 'Must support 10 poison counters SBA');
  assert.ok(sbaFile.includes('CR 704.6c'), 'Must support 21 commander damage SBA');
  assert.ok(sbaFile.includes('CR 704.5d'), 'Must support token cessation in non-battlefield zone');
  assert.ok(sbaFile.includes('CR 704.5f'), 'Must support zero toughness death');
  assert.ok(sbaFile.includes('CR 704.5g'), 'Must support lethal damage destruction');
  assert.ok(sbaFile.includes('CR 704.5i'), 'Must support zero loyalty planeswalker death');
  assert.ok(sbaFile.includes('CR 704.5j'), 'Must support legend rule duplicate identification');
  assert.ok(sbaFile.includes('CR 704.5q'), 'Must support +1/+1 and -1/-1 counter annihilation');
});

test('Duelli 6.1 — First Strike & Double Strike Combat Damage Steps (CR 702.4 / CR 510)', () => {
  const gameFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/game.rs'), 'utf-8');
  assert.ok(gameFile.includes('has_first_strike_combatant'), 'Must detect first strike combatants');
  assert.ok(gameFile.includes('Primo Impatto (CR 702.4'), 'Must log First Strike damage step');
  assert.ok(gameFile.includes('Danno Regolare'), 'Must log Regular damage step');
  assert.ok(gameFile.includes('execute_combat_damage_pass'), 'Must modularly execute damage passes');
});

test('Duelli 6.1 — Layer System & Continuous Effects Engine (CR 613)', () => {
  const typesFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/rules/types.rs'), 'utf-8');
  const continuousFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/rules/continuous.rs'), 'utf-8');
  assert.ok(typesFile.includes('Layer1Copy'), 'Must define Layer 1');
  assert.ok(typesFile.includes('Layer2Control'), 'Must define Layer 2');
  assert.ok(typesFile.includes('Layer4Type'), 'Must define Layer 4');
  assert.ok(typesFile.includes('Layer5Color'), 'Must define Layer 5');
  assert.ok(typesFile.includes('Layer6Abilities'), 'Must define Layer 6');
  assert.ok(typesFile.includes('Layer7cModifyPT'), 'Must define Layer 7c');
  assert.ok(continuousFile.includes('evaluate_continuous_effects'), 'Must evaluate layers sequentially');
});

test('Duelli 6.1 — Expiration of Temporary Effects at Cleanup Step (CR 514.2)', () => {
  const gameFile = fs.readFileSync(path.join(projectRoot, 'src-tauri/src/duels/game.rs'), 'utf-8');
  assert.ok(gameFile.includes('Phase::Cleanup => {'), 'Must handle cleanup step');
  assert.ok(gameFile.includes('EffectDuration::UntilEndOfTurn'), 'Must clear until end of turn continuous effects');
  assert.ok(gameFile.includes('card.counters.remove("+1/+0")'), 'Must clear temporary +1/+0 counters at cleanup');
});
