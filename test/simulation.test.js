import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, addPlayer, removePlayer, startGame, setInput, step, interact, moveTo, canStand, recipeFor, COOK_TIME, BURN_TIME } from '../public/game/simulation.js';

function kitchen(mode = 'practice') { const g = createGame({ mode, seed: 42 }); addPlayer(g, { id: 'one', name: 'Con' }); startGame(g); return g; }
function advance(g, seconds) { for (let t = 0; t < seconds - .00001; t += 1 / 60) step(g, 1 / 60); }
function use(g, station) {
  assert.ok(moveTo(g, 'one', station), 'route exists to ' + station);
  for (let i = 0; i < 900 && (g.players[0].path.length || g.players[0].target); i++) step(g, 1 / 60);
  assert.equal(g.players[0].path.length, 0, 'arrived at ' + station);
  assert.equal(g.players[0].target, null, 'interacted with ' + station);
}
test('a classic burger can be made, plated, served and its dish washed using only normal actions', () => {
  const g = kitchen(), p = g.players[0];
  use(g, 'plates'); assert.equal(g.plates, 4); assert.equal(p.holding.type, 'plate');
  use(g, 'counter-2'); use(g, 'bun'); use(g, 'counter-2');
  use(g, 'beef'); use(g, 'grill-1'); advance(g, COOK_TIME + .1);
  assert.equal(g.stations.find(s => s.id === 'grill-1').item.stage, 'cooked');
  use(g, 'grill-1'); use(g, 'counter-2'); use(g, 'counter-2');
  assert.equal(recipeFor(p.holding)?.id, 'classic');
  use(g, 'serve'); assert.equal(g.served, 1); assert.equal(p.holding, null); assert.ok(g.score >= 70); assert.equal(g.dirty, 1);
  use(g, 'sink'); advance(g, 2.1); assert.equal(g.plates, 5); assert.equal(g.dirty, 0);
});
test('raw food is rejected by plates; wrong orders keep the dish; burnt food cannot be served', () => {
  const g = kitchen(), p = g.players[0], counter = g.stations.find(s => s.id === 'counter-2');
  p.x = 0; p.z = 1.4; p.holding = { type: 'beef', stage: 'raw' }; counter.item = { type: 'plate', ingredients: ['bun'] };
  assert.equal(interact(g, p.id, counter.id), false); assert.equal(counter.item.ingredients.length, 1); assert.equal(p.holding.type, 'beef');
  p.holding.stage = 'burnt'; assert.equal(interact(g, p.id, counter.id), false);
  p.holding = { type: 'plate', ingredients: ['bun'] }; p.x = 0; p.z = 2.7;
  assert.equal(interact(g, p.id, 'serve'), false); assert.equal(g.score, 0); assert.equal(p.holding.ingredients.length, 1);
});
test('food cooks, eventually burns, and no longer cooks after being picked up', () => {
  const g = kitchen(), p = g.players[0];
  use(g, 'beef'); use(g, 'grill-2'); advance(g, BURN_TIME + .1);
  assert.equal(g.stations.find(s => s.id === 'grill-2').item.stage, 'burnt');
  use(g, 'grill-2'); assert.equal(p.holding.stage, 'burnt');
  use(g, 'trash'); assert.equal(p.holding, null);
  use(g, 'beef'); use(g, 'grill-2'); advance(g, COOK_TIME + .1); use(g, 'grill-2'); advance(g, 20);
  assert.equal(p.holding.stage, 'cooked');
});
test('vegetables need time on a board and walking away cancels preparation', () => {
  const g = kitchen(), p = g.players[0], prep = g.stations.find(s => s.id === 'prep-1');
  use(g, 'lettuce'); use(g, 'prep-1'); advance(g, 1);
  setInput(g, p.id, { x: 1, z: 0 }); advance(g, .2); setInput(g, p.id, { x: 0, z: 0 });
  assert.equal(prep.task, null); assert.equal(prep.item.stage, 'raw');
  use(g, 'prep-1'); use(g, 'prep-1'); advance(g, 2.3); assert.equal(prep.item.stage, 'chopped');
});
test('all stations are reachable around the solid assembly island', () => {
  const g = kitchen();
  for (const s of g.stations) {
    const p = g.players[0]; p.x = -1; p.z = 2.2; p.holding = null;
    use(g, s.id); assert.ok(canStand(g, p.x, p.z), s.id + ' ends on a walkable tile');
  }
});
test('movement normalizes diagonals and cannot cross counters or kitchen walls', () => {
  const g = kitchen(), p = g.players[0]; p.x = 0; p.z = 2.5;
  setInput(g, p.id, { x: 0, z: -1 }); advance(g, 5);
  assert.ok(p.z >= 1.055); assert.ok(canStand(g, p.x, p.z));
  p.x = -4; p.z = 2; setInput(g, p.id, { x: -1, z: 1 }); advance(g, 10);
  assert.ok(p.x >= -5.13 && p.z <= 3.08); assert.ok(canStand(g, p.x, p.z));
});
test('rush ends after the round, pausing freezes time, and practice stays open', () => {
  const g = kitchen('rush'); g.remaining = 3; g.phase = 'paused'; advance(g, 4); assert.equal(g.remaining, 3);
  g.phase = 'running'; advance(g, 3.1); assert.equal(g.phase, 'finished');
  const practice = kitchen(); advance(practice, 200); assert.equal(practice.phase, 'running'); assert.equal(practice.missed, 0);
});
test('missed orders reset combos and apply a bounded score penalty', () => {
  const g = kitchen('rush'); g.score = 10; g.combo = 4; g.orders[0].patience = .01;
  advance(g, .1); assert.equal(g.score, 0); assert.equal(g.combo, 0); assert.equal(g.missed, 1);
});
test('joining is capped, identifiers are unique, and a carried plate survives a disconnect', () => {
  const g = kitchen(); assert.equal(addPlayer(g, { id: 'one' }), null);
  addPlayer(g, { id: 'two' }); addPlayer(g, { id: 'three' }); addPlayer(g, { id: 'four' });
  assert.equal(addPlayer(g, { id: 'five' }), null);
  g.players[0].holding = { type: 'plate', ingredients: ['bun'] }; g.plates--;
  removePlayer(g, 'one'); assert.equal(g.dirty, 1); assert.equal(g.players.length, 3);
  assert.ok(addPlayer(g, { id: 'replacement' }));
});
