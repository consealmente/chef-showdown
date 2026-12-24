// Shared by the browser and authoritative room server. No DOM, network or clock dependencies.
export const COLORS = ['#d960f5', '#5acaf7', '#ffc45f', '#70daa5'];
export const INGREDIENTS = {
  bun: { name: 'Bun', icon: '🥯', color: '#eeb36b', ready: true },
  beef: { name: 'Beef', icon: '🥩', color: '#b85b50' },
  lettuce: { name: 'Lettuce', icon: '🥬', color: '#84c85c', chop: true },
  tomato: { name: 'Tomato', icon: '🍅', color: '#f16f59', chop: true },
  cheese: { name: 'Cheese', icon: '🧀', color: '#ffcb53', ready: true },
};
export const RECIPES = [
  { id: 'classic', name: 'Classic burger', icon: '🍔', ingredients: ['bun', 'beef'], points: 70, color: '#f6b45f' },
  { id: 'cheese', name: 'Cheeseburger', icon: '🍔', ingredients: ['bun', 'beef', 'cheese'], points: 95, color: '#ffcf69' },
  { id: 'garden', name: 'Garden burger', icon: '🍔', ingredients: ['bun', 'beef', 'lettuce', 'tomato'], points: 130, color: '#83d49b' },
  { id: 'salad', name: 'Garden salad', icon: '🥗', ingredients: ['lettuce', 'tomato'], points: 75, color: '#83d49b' },
  { id: 'veggie', name: 'Veggie burger', icon: '🍔', ingredients: ['bun', 'lettuce', 'tomato', 'cheese'], points: 110, color: '#afa5f7' },
];
export const STATIONS = [
  { id: 'bun', type: 'source', ingredient: 'bun', x: -5, z: -4, label: 'Buns' },
  { id: 'beef', type: 'source', ingredient: 'beef', x: -3, z: -4, label: 'Beef' },
  { id: 'lettuce', type: 'source', ingredient: 'lettuce', x: -1, z: -4, label: 'Lettuce' },
  { id: 'tomato', type: 'source', ingredient: 'tomato', x: 1, z: -4, label: 'Tomatoes' },
  { id: 'cheese', type: 'source', ingredient: 'cheese', x: 3, z: -4, label: 'Cheese' },
  { id: 'plates', type: 'plates', x: 5, z: -4, label: 'Clean plates' },
  { id: 'prep-1', type: 'prep', x: -6, z: -2, label: 'Chopping board' },
  { id: 'prep-2', type: 'prep', x: -6, z: 0, label: 'Chopping board' },
  { id: 'trash', type: 'trash', x: -6, z: 2, label: 'Bin' },
  { id: 'grill-1', type: 'grill', x: 6, z: -2, label: 'Grill' },
  { id: 'grill-2', type: 'grill', x: 6, z: 0, label: 'Grill' },
  { id: 'sink', type: 'sink', x: 6, z: 2, label: 'Wash dishes' },
  { id: 'counter-1', type: 'counter', x: -2, z: 0, label: 'Assembly counter' },
  { id: 'counter-2', type: 'counter', x: 0, z: 0, label: 'Assembly counter' },
  { id: 'counter-3', type: 'counter', x: 2, z: 0, label: 'Assembly counter' },
  { id: 'serve', type: 'serve', x: 0, z: 4, label: 'Serve order' },
];
const SPEED = 4.15;
const RANGE = 1.65;
const CHOP_TIME = 2.2;
const WASH_TIME = 2.0;
export const COOK_TIME = 4;
export const BURN_TIME = 12;
const spawn = [{ x: -1, z: 2.2 }, { x: 1, z: 2.2 }, { x: -4, z: 1.5 }, { x: 4, z: 1.5 }];
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const EMPTY_INPUT = { x: 0, z: 0 };

export function createGame({ seed = 42, mode = 'rush', duration = 180 } = {}) {
  return {
    version: 1, phase: 'lobby', mode: mode === 'practice' ? 'practice' : 'rush',
    duration: clamp(Number(duration) || 180, 30, 600), remaining: 180, elapsed: 0,
    rng: seed >>> 0 || 42, players: [], stations: STATIONS.map(s => ({ ...s, item: null, task: null, heat: 0 })),
    orders: [], nextOrder: 1, orderDelay: 0, plates: 5, dirty: 0,
    score: 0, served: 0, missed: 0, combo: 0, bestCombo: 0,
    events: [], eventSeq: 0, goals: [250, 500, 850],
  };
}
export function addPlayer(game, { id, name = 'Chef', color } = {}) {
  if (!id || game.players.length >= 4 || game.players.some(p => p.id === id)) return null;
  const slot = COLORS.findIndex(c => !game.players.some(p => p.color === c));
  const p = { id, name: String(name).trim().slice(0, 18) || 'Chef', color: color || COLORS[slot],
    ...spawn[Math.max(0, slot)], facing: Math.PI, holding: null, input: { ...EMPTY_INPUT },
    path: [], target: null, dash: 0, cooldown: 0, distance: 0, served: 0 };
  game.players.push(p);
  return p;
}
export function removePlayer(game, id) {
  const p = game.players.find(p => p.id === id);
  if (!p) return;
  // Return a carried plate to the sink so a disconnect cannot permanently exhaust the rack.
  if (p.holding?.type === 'plate') game.dirty++;
  game.players = game.players.filter(p => p.id !== id);
  for (const s of game.stations) if (s.task?.playerId === id) s.task = null;
}
export function startGame(game) {
  const fresh = createGame({ seed: game.rng, mode: game.mode, duration: game.duration });
  fresh.players = game.players.map((p, i) => ({ ...p, ...spawn[i], holding: null, path: [], target: null,
    input: { ...EMPTY_INPUT }, dash: 0, cooldown: 0, distance: 0, served: 0 }));
  Object.assign(game, fresh, { phase: 'running', remaining: fresh.duration });
  game.goals = [250, 500, 850].map(n => Math.round(n * (1 + 0.25 * (game.players.length - 1))));
  for (let i = 0; i < 3; i++) newOrder(game, i < 2 ? i : undefined);
  emit(game, 'start', 'Aprons on. Kitchen open!');
}
function random(game) {
  game.rng = (Math.imul(1664525, game.rng) + 1013904223) >>> 0;
  return game.rng / 4294967296;
}
function newOrder(game, forced) {
  const options = game.elapsed < 25 ? [0, 1, 3] : [0, 1, 2, 3, 4];
  const index = forced ?? options[Math.floor(random(game) * options.length)];
  const recipe = RECIPES[index];
  game.orders.push({ id: game.nextOrder++, recipe: recipe.id, patience: 80, maxPatience: 80,
    customer: Math.floor(random(game) * 6), justAdded: game.elapsed });
}
function emit(game, type, text, playerId, extra = {}) {
  game.events.push({ seq: ++game.eventSeq, type, text, playerId, time: game.elapsed, ...extra });
  if (game.events.length > 15) game.events.shift();
}
function note(game, p, text) { emit(game, 'hint', text, p.id); }
export function setInput(game, id, input) {
  const p = game.players.find(p => p.id === id);
  if (!p) return;
  p.input = { x: clamp(Number(input?.x) || 0, -1, 1), z: clamp(Number(input?.z) || 0, -1, 1) };
  if (p.input.x || p.input.z) { p.path = []; p.target = null; }
}
export function canStand(game, x, z) {
  if (x < -5.13 || x > 5.13 || z < -3.08 || z > 3.08) return false;
  return !game.stations.some(s => Math.abs(s.x - x) < 1.055 && Math.abs(s.z - z) < 1.055);
}
export function nearestStation(game, player) {
  let nearest = null, best = Infinity;
  for (const s of game.stations) {
    const d = dist(player, s);
    const facing = Math.sin(player.facing) * (s.x - player.x) + Math.cos(player.facing) * (s.z - player.z);
    const rank = d - Math.max(0, facing) * 0.15;
    if (d <= RANGE && rank < best) { best = rank; nearest = s; }
  }
  return nearest;
}
export function itemName(item) {
  if (!item) return 'Empty hands';
  if (item.type === 'plate') {
    const recipe = recipeFor(item);
    return recipe ? recipe.name : item.ingredients.length ? 'Plate · ' + item.ingredients.map(k => INGREDIENTS[k].name.toLowerCase()).join(' + ') : 'Clean plate';
  }
  return (item.stage === 'burnt' ? 'Burnt ' : item.stage === 'cooked' ? 'Cooked ' : item.stage === 'chopped' ? 'Chopped ' : '') + INGREDIENTS[item.type].name.toLowerCase();
}
export function recipeFor(plate) {
  if (plate?.type !== 'plate') return null;
  return RECIPES.find(r => r.ingredients.length === plate.ingredients.length && r.ingredients.every(k => plate.ingredients.includes(k))) || null;
}
export function isReady(item) {
  return item && item.type !== 'plate' && (INGREDIENTS[item.type]?.ready || item.stage === 'cooked' || item.stage === 'chopped');
}
function combine(plate, food) {
  if (plate?.type !== 'plate' || !isReady(food) || plate.ingredients.includes(food.type)) return false;
  plate.ingredients.push(food.type);
  return true;
}
export function interact(game, id, stationId) {
  if (game.phase !== 'running') return false;
  const p = game.players.find(p => p.id === id);
  if (!p) return false;
  const s = stationId ? game.stations.find(s => s.id === stationId) : nearestStation(game, p);
  if (!s || dist(p, s) > RANGE) { note(game, p, 'Get a little closer to a station.'); return false; }
  p.facing = Math.atan2(s.x - p.x, s.z - p.z);
  p.path = []; p.target = null;
  const held = p.holding;
  if (s.type === 'source') {
    if (held) { note(game, p, 'Put down what you’re holding first.'); return false; }
    p.holding = { type: s.ingredient, stage: 'raw' };
  } else if (s.type === 'plates') {
    if (held) { note(game, p, 'You need empty hands for a plate.'); return false; }
    if (!game.plates) { note(game, p, 'No clean plates. Wash some at the sink!'); return false; }
    game.plates--; p.holding = { type: 'plate', ingredients: [] };
  } else if (s.type === 'trash') {
    if (!held) { note(game, p, 'Carry unwanted food here to bin it.'); return false; }
    if (held.type === 'plate') { game.plates++; }
    p.holding = null; emit(game, 'discard', 'Fresh start!', id);
  } else if (s.type === 'sink') {
    if (held) { note(game, p, 'Put your item down before washing.'); return false; }
    if (!game.dirty) { note(game, p, 'All dishes are clean. Nice!'); return false; }
    if (s.task) { note(game, p, 'Someone’s already washing here.'); return false; }
    s.task = { kind: 'wash', playerId: id, remaining: WASH_TIME, total: WASH_TIME };
  } else if (s.type === 'serve') {
    const recipe = recipeFor(held);
    const order = recipe && game.orders.find(o => o.recipe === recipe.id);
    if (!order) { note(game, p, held?.type === 'plate' ? 'That plate doesn’t match an order. Check the tickets.' : 'Serve a completed dish on a plate.'); return false; }
    const tip = Math.round(order.patience / order.maxPatience * 20);
    const multiplier = 1 + Math.min(game.combo, 4) * 0.1;
    const points = Math.round((recipe.points + tip) * multiplier);
    game.score += points; game.served++; p.served++; game.combo++;
    game.bestCombo = Math.max(game.bestCombo, game.combo);
    game.orders.splice(game.orders.indexOf(order), 1); game.orderDelay = 1.2;
    p.holding = null; game.dirty++;
    emit(game, 'serve', `${recipe.name} served! +${points}`, id, { points, x: p.x, z: p.z });
  } else if (s.type === 'grill') {
    if (!held && s.item) { p.holding = s.item; s.item = null; s.heat = 0; }
    else if (held?.type === 'beef' && held.stage === 'raw' && !s.item) {
      s.item = held; p.holding = null; s.heat = 0;
    } else { note(game, p, s.item ? 'Empty your hands to take the patty.' : 'Only raw beef goes on the grill.'); return false; }
  } else {
    if (s.task && s.task.playerId !== id) { note(game, p, 'This board is in use.'); return false; }
    if (held && s.item) {
      if (combine(s.item, held)) { p.holding = null; }
      else if (combine(held, s.item)) { s.item = null; }
      else { note(game, p, 'Put ready ingredients together on a plate.'); return false; }
    } else if (!held && s.item) { p.holding = s.item; s.item = null; s.task = null; }
    else if (held && !s.item) {
      s.item = held; p.holding = null;
      if (s.type === 'prep' && INGREDIENTS[held.type]?.chop && held.stage === 'raw') {
        s.task = { kind: 'chop', playerId: id, remaining: CHOP_TIME, total: CHOP_TIME };
      }
    } else { note(game, p, s.type === 'prep' ? 'Bring lettuce or a tomato here to chop.' : 'Set a plate here, then add ingredients.'); return false; }
  }
  emit(game, 'interact', '', id, { stationId: s.id });
  return true;
}

// Small grid search keeps click-to-move out of cabinets and around the island.
export function moveTo(game, id, target) {
  const p = game.players.find(p => p.id === id);
  if (!p || game.phase !== 'running') return false;
  const station = typeof target === 'string' ? game.stations.find(s => s.id === target) : null;
  const end = station || target;
  if (!end || !Number.isFinite(end.x) || !Number.isFinite(end.z)) return false;
  const grid = 0.4, cells = [], seen = new Set(), key = (x, z) => x + ',' + z;
  const startX = Math.round(p.x / grid), startZ = Math.round(p.z / grid);
  cells.push({ x: startX, z: startZ, parent: -1 }); seen.add(key(startX, startZ));
  let found = -1;
  for (let i = 0; i < cells.length && i < 2500; i++) {
    const c = cells[i], world = { x: c.x * grid, z: c.z * grid };
    if ((station ? dist(world, end) < 1.52 : dist(world, end) < 0.43) && canStand(game, world.x, world.z)) { found = i; break; }
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = c.x + dx, z = c.z + dz, k = key(x, z);
      if (!seen.has(k) && canStand(game, x * grid, z * grid)) { seen.add(k); cells.push({ x, z, parent: i }); }
    }
  }
  if (found < 0) return false;
  const path = [];
  while (found >= 0) { const c = cells[found]; path.unshift({ x: c.x * grid, z: c.z * grid }); found = c.parent; }
  p.input = { ...EMPTY_INPUT }; p.path = path; p.target = station?.id || null;
  return true;
}
export function dash(game, id) {
  const p = game.players.find(p => p.id === id);
  if (p && game.phase === 'running' && p.cooldown <= 0) { p.dash = 0.19; p.cooldown = 1.1; }
}
export function step(game, delta) {
  if (game.phase !== 'running') return;
  const dt = clamp(Number(delta) || 0, 0, 0.1);
  game.elapsed += dt;
  if (game.mode !== 'practice') {
    game.remaining = Math.max(0, game.remaining - dt);
    if (game.remaining <= 0) { game.phase = 'finished'; emit(game, 'finish', 'Service complete!'); return; }
  }
  for (const p of game.players) {
    p.dash = Math.max(0, p.dash - dt); p.cooldown = Math.max(0, p.cooldown - dt);
    let { x, z } = p.input;
    const point = p.path[0];
    let maxDistance = Infinity;
    if (point) {
      const d = dist(p, point);
      if (d < 0.055) {
        p.path.shift();
        if (!p.path.length && p.target) { const target = p.target; p.target = null; interact(game, p.id, target); }
      } else { x = (point.x - p.x) / d; z = (point.z - p.z) / d; maxDistance = d; }
    }
    const length = Math.hypot(x, z);
    if (length > 0.001) {
      x /= length; z /= length;
      p.facing = Math.atan2(x, z);
      const travel = Math.min(maxDistance, SPEED * (p.dash > 0 ? 2 : 1) * dt);
      const oldX = p.x, oldZ = p.z;
      // Axis separation allows a chef to slide along the edge of a counter.
      if (canStand(game, p.x + x * travel, p.z)) p.x += x * travel;
      if (canStand(game, p.x, p.z + z * travel)) p.z += z * travel;
      p.distance += Math.hypot(p.x - oldX, p.z - oldZ);
    }
  }
  for (const s of game.stations) {
    if (s.type === 'grill' && s.item?.type === 'beef') {
      s.heat += dt;
      const next = s.heat >= BURN_TIME ? 'burnt' : s.heat >= COOK_TIME ? 'cooked' : 'raw';
      if (next !== s.item.stage) {
        s.item.stage = next;
        emit(game, next === 'burnt' ? 'burn' : 'cooked', next === 'burnt' ? 'Patty burned! Bin it and try again.' : 'Patty ready! Grab it before it burns.', undefined, { stationId: s.id });
      }
    }
    if (s.task) {
      const p = game.players.find(p => p.id === s.task.playerId);
      if (!p || dist(p, s) > RANGE || Math.hypot(p.input.x, p.input.z) > 0 || p.path.length) { s.task = null; continue; }
      s.task.remaining -= dt;
      if (s.task.remaining <= 0) {
        if (s.task.kind === 'chop' && s.item) { s.item.stage = 'chopped'; emit(game, 'chop', 'Chopped and ready.', p.id); }
        if (s.task.kind === 'wash' && game.dirty > 0) { game.dirty--; game.plates++; emit(game, 'wash', 'One fresh plate.', p.id); }
        s.task = null;
      }
    }
  }
  if (game.mode !== 'practice') {
    for (const o of [...game.orders]) {
      o.patience -= dt;
      if (o.patience <= 0) {
        game.orders.splice(game.orders.indexOf(o), 1); game.missed++; game.combo = 0;
        game.score = Math.max(0, game.score - 15); game.orderDelay = 1;
        emit(game, 'miss', 'An order timed out. −15');
      }
    }
  }
  game.orderDelay -= dt;
  if (game.orders.length < 3 && game.orderDelay <= 0) { newOrder(game); game.orderDelay = 1.5; }
}

export function stationHint(game, p, s) {
  if (!s) return 'Move to a station or click it to walk there';
  if (s.task) return s.task.kind === 'wash' ? 'Washing… stay here' : 'Chopping… stay here';
  if (s.type === 'source') return `Take ${INGREDIENTS[s.ingredient].name.toLowerCase()}`;
  if (s.type === 'plates') return `Take a plate · ${game.plates} clean`;
  if (s.type === 'trash') return 'Discard held food';
  if (s.type === 'serve') return 'Serve a completed plate';
  if (s.type === 'sink') return `Wash a dish · ${game.dirty} dirty`;
  if (s.type === 'grill') return s.item ? `Take ${itemName(s.item)}` : 'Put raw beef on the grill';
  if (s.item) return p.holding ? 'Add ingredient to plate' : `Take ${itemName(s.item)}`;
  return s.type === 'prep' ? 'Put a vegetable here to chop' : 'Put down item / assemble a dish';
}
