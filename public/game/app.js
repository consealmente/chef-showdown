import { createGame, addPlayer, startGame, setInput, interact, moveTo, dash, step, INGREDIENTS, RECIPES, COLORS, nearestStation, itemName, stationHint } from './simulation.js';
import { KitchenScene } from './scene.js';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const storage = { get(key, fallback = '') { try { return localStorage.getItem('chef-showdown:' + key) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem('chef-showdown:' + key, value); } catch { /* Private browsing can disable storage. */ } } };
const nameInput = $('#chef-name'); nameInput.value = storage.get('name', 'Chef');
const chefName = () => nameInput.value.trim().slice(0, 18) || 'Chef';
let localCount = 1, game, scene, playing = false, online = null, onlineAvailable = false;
let lastPhase = 'lobby', lastSeq = 0, previous = performance.now(), accumulator = 0, hudAt = 0, inputBusy = false, hintAt = 0;
let helpPaused = false, reconnectTimer = null, resultsShown = false;
const keys = new Set(), touch = new Set(), smooth = new Map(), tickets = new Map();
const playerId = () => online?.playerId || 'local-1';
const me = () => game.players.find(p => p.id === playerId());
const isHost = () => !online || online.hostId === online.playerId;

function attract() {
  const g = createGame({ mode: 'practice' });
  addPlayer(g, { id: 'preview-1', name: 'Chef', color: COLORS[0] });
  addPlayer(g, { id: 'preview-2', name: 'Sous chef', color: COLORS[1] });
  Object.assign(g.players[0], { x: -3.5, z: -1.7, facing: -.5, holding: { type: 'tomato', stage: 'raw' } });
  Object.assign(g.players[1], { x: 3.9, z: .6, facing: 1.3 });
  g.stations.find(s => s.id === 'grill-1').item = { type: 'beef', stage: 'cooked' };
  g.stations.find(s => s.id === 'grill-1').heat = 5;
  g.stations.find(s => s.id === 'counter-1').item = { type: 'plate', ingredients: ['bun', 'beef', 'cheese'] };
  g.stations.find(s => s.id === 'counter-3').item = { type: 'plate', ingredients: ['lettuce', 'tomato'] };
  return g;
}
game = attract();
try { scene = new KitchenScene($('#kitchen'), $('#world-labels')); }
catch (err) { fatal(err.message); }
function fatal(message) { $('#fatal-message').textContent = message; $('#fatal').hidden = false; }
$('#reload').addEventListener('click', () => location.reload());
$('#kitchen').addEventListener('renderer-lost', () => { clearInput(); fatal('The graphics context was interrupted. Reload to reopen the kitchen.'); });

function toast(message, type = 'info', duration = 3200) {
  if (!message) return;
  const node = document.createElement('div'); node.className = 'toast ' + type; node.textContent = message;
  $('#toasts').append(node);
  while ($('#toasts').children.length > 3) $('#toasts').firstChild.remove();
  setTimeout(() => node.remove(), duration);
}
function clearInput() {
  keys.clear(); touch.clear();
  for (const p of game.players) setInput(game, p.id, { x: 0, z: 0 });
  if (online) sendInput({ x: 0, z: 0 });
}
function resetTickets() { tickets.clear(); $('#orders').replaceChildren(); }
function closeDialogs(except) { for (const dialog of $$('dialog[open]')) if (dialog.id !== except) dialog.close(); }
function showDialog(id) { const dialog = $('#' + id); if (!dialog.open) dialog.showModal(); }
function setPlaying(value) {
  playing = value; $('#home').hidden = value; $('#hud').hidden = !value; scene?.setHome(!value);
  if (value) $('#kitchen').focus({ preventScroll: true });
}
function beginLocal(mode) {
  storage.set('name', chefName()); clearInput(); smooth.clear();
  game = createGame({ mode, seed: Math.floor(Math.random() * 4294967295) });
  addPlayer(game, { id: 'local-1', name: chefName() });
  if (localCount === 2) addPlayer(game, { id: 'local-2', name: 'Sous chef' });
  startGame(game); lastSeq = 0; lastPhase = 'lobby'; resultsShown = false; resetTickets();
  closeDialogs(); setPlaying(true); updatePhase();
  $('#onboarding').hidden = storage.get('onboarded') === '1';
  if (localCount === 2) toast('P1: WASD + E · P2: arrows + Enter. Aprons on!', 'info', 5000);
}
$('#play').addEventListener('click', () => beginLocal('rush'));
$('#practice').addEventListener('click', () => beginLocal('practice'));
for (const button of $$('.local-choice')) button.addEventListener('click', () => {
  localCount = Number(button.dataset.players);
  for (const item of $$('.local-choice')) { const selected = item === button; item.classList.toggle('selected', selected); item.setAttribute('aria-pressed', String(selected)); }
});
$('#dismiss-onboarding').addEventListener('click', () => { storage.set('onboarded', '1'); $('#onboarding').hidden = true; });
nameInput.addEventListener('change', () => storage.set('name', chefName()));

// Network protocol: client submits intentions, server owns recipes, movement, timers and score.
async function api(route, payload, session = online) {
  const res = await fetch(route, { method: payload === undefined ? 'GET' : 'POST', headers: {
    ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
    ...(session?.token ? { Authorization: 'Bearer ' + session.token } : {}),
  }, body: payload === undefined ? undefined : JSON.stringify(payload), signal: AbortSignal.timeout(8000) });
  let data; try { data = await res.json(); } catch { throw new Error('The online kitchen is unavailable on this host. Solo and couch co-op still work.'); }
  if (!res.ok) throw Object.assign(new Error(data.error || 'The kitchen couldn’t complete that request.'), { status: res.status });
  return data;
}
async function detectOnline() {
  try {
    if (location.protocol === 'file:') throw new Error('offline');
    const data = await api('/api/health'); onlineAvailable = data.multiplayer === true;
  } catch { onlineAvailable = false; }
  $('#create-room').disabled = !onlineAvailable; $('#join-room').disabled = !onlineAvailable;
  $('#network-note').textContent = onlineAvailable ? 'Private rooms · up to 4 chefs · invite a friend' : 'Solo & couch co-op ready · online rooms need the Node server';
  if (onlineAvailable) {
    const invite = new URLSearchParams(location.search).get('room');
    if (invite && /^[A-Z2-9]{5}$/i.test(invite)) { $('#join-code').value = invite.toUpperCase(); showDialog('join-dialog'); }
  }
}
detectOnline();
$('#create-room').addEventListener('click', async () => {
  $('#create-room').disabled = true; storage.set('name', chefName());
  try { await connect(await api('/api/rooms', { name: chefName(), mode: 'rush' }, null)); }
  catch (err) { toast(err.message, 'warning'); }
  finally { $('#create-room').disabled = !onlineAvailable; }
});
$('#join-room').addEventListener('click', () => { $('#join-error').textContent = ''; showDialog('join-dialog'); });
$('#join-form').addEventListener('submit', async event => {
  event.preventDefault(); const code = $('#join-code').value.trim().toUpperCase();
  const button = $('#join-form button[type=submit]'); button.disabled = true; $('#join-error').textContent = ''; storage.set('name', chefName());
  try { await connect(await api(`/api/rooms/${code}/join`, { name: chefName() }, null)); $('#join-dialog').close(); }
  catch (err) { $('#join-error').textContent = err.message; }
  finally { button.disabled = false; }
});
async function connect(data) {
  clearInput(); clearTimeout(reconnectTimer); online?.stream?.close();
  online = { code: data.code, playerId: data.playerId, hostId: data.hostId, token: data.token, stream: null, reconnects: 0 };
  game = data.state; lastSeq = game.eventSeq; lastPhase = ''; smooth.clear(); resetTickets(); resultsShown = false;
  closeDialogs(); updatePhase(); await openStream();
}
async function openStream() {
  const session = online;
  if (!session) return;
  try {
    const { ticket } = await api(`/api/rooms/${session.code}/stream-ticket`, {}, session);
    if (online !== session) return;
    session.stream?.close();
    const stream = new EventSource(`/api/rooms/${session.code}/events?ticket=${encodeURIComponent(ticket)}`);
    session.stream = stream;
    stream.onmessage = event => {
      if (online !== session) return;
      const data = JSON.parse(event.data);
      game = data.state; session.hostId = data.hostId; session.reconnects = 0;
      if (!game.players.some(p => p.id === session.playerId)) { toast('Your kitchen session ended. Rejoin with the code.', 'warning'); goHome(); return; }
      updatePhase();
    };
    stream.onerror = () => {
      stream.close();
      if (online !== session) return;
      if (session.reconnects++ === 0) toast('Reconnecting to your kitchen…', 'warning');
      if (session.reconnects > 10) { toast('The kitchen disconnected. Join again when you’re ready.', 'warning'); goHome(); return; }
      reconnectTimer = setTimeout(openStream, Math.min(1000 * session.reconnects, 4000));
    };
  } catch (err) {
    if (online !== session) return;
    if (err.status === 401 || err.status === 404) { toast(err.message, 'warning'); goHome(); }
    else { reconnectTimer = setTimeout(openStream, 2000); }
  }
}
async function sendInput(input) {
  if (!online || inputBusy) return;
  const session = online;
  inputBusy = true;
  try { await api(`/api/rooms/${session.code}/input`, input, session); }
  catch (err) { if (online === session && (err.status === 401 || err.status === 404)) { toast(err.message, 'warning'); goHome(); } }
  finally { inputBusy = false; }
}
function command(type, target) {
  if (online) {
    api(`/api/rooms/${online.code}/command`, { type, target }).catch(err => { if (err.status !== 429) toast(err.message, 'warning'); });
  } else {
    if (type === 'interact') interact(game, 'local-1');
    if (type === 'dash') dash(game, 'local-1');
    if (type === 'move') moveTo(game, 'local-1', target);
    if (type === 'pause') { game.phase = game.phase === 'paused' ? 'running' : 'paused'; clearInput(); }
    if (type === 'finish') game.phase = 'finished';
    updatePhase();
  }
}
setInterval(() => { if (online) sendInput(game.phase === 'running' ? primaryInput() : { x: 0, z: 0 }); }, 80);
function copyInvite() {
  if (!online) return;
  const invite = new URL(location.href); invite.search = ''; invite.searchParams.set('room', online.code);
  navigator.clipboard?.writeText(invite.href).then(() => toast('Invite link copied. Bring your sous chefs!', 'success')).catch(() => toast('Kitchen code: ' + online.code));
  if (!navigator.clipboard) toast('Kitchen code: ' + online.code);
}
$('#lobby-code').addEventListener('click', copyInvite); $('#room-code').addEventListener('click', copyInvite);
$('#start-room').addEventListener('click', () => command('start'));
$('#leave-lobby').addEventListener('click', goHome);
$('#room-dialog').addEventListener('cancel', event => { event.preventDefault(); goHome(); });
function updateLobby() {
  if (!online) return;
  const key = game.players.map(p => p.id + ':' + p.name).join('|') + online.hostId;
  if ($('#lobby-crew').dataset.key === key) return;
  $('#lobby-crew').dataset.key = key;
  $('#lobby-code').firstChild.textContent = online.code + ' ';
  const root = $('#lobby-crew'); root.replaceChildren();
  for (let i = 0; i < 4; i++) {
    const p = game.players[i], row = document.createElement('div'); row.className = 'lobby-person' + (p ? '' : ' empty');
    const dot = document.createElement('span'); dot.className = 'crew-dot'; dot.style.background = p?.color || '#dfd8c3';
    const name = document.createElement('span'); name.textContent = p?.name || 'An apron with your friend’s name on it';
    const badge = document.createElement('small'); badge.textContent = p?.id === online.hostId ? 'HOST' : p ? 'READY' : '';
    row.append(dot, name, badge); root.append(row);
  }
  $('#start-room').disabled = !isHost(); $('#lobby-note').textContent = isHost() ? 'Start whenever you’re ready. Friends can drop in mid-shift.' : 'The host will open the kitchen when everyone’s ready.';
}

function goHome() {
  const old = online; online = null; clearTimeout(reconnectTimer); old?.stream?.close();
  if (old) api(`/api/rooms/${old.code}/leave`, {}, old).catch(() => {});
  clearInput(); closeDialogs(); game = attract(); lastPhase = 'lobby'; lastSeq = 0; resultsShown = false;
  setPlaying(false); $('#onboarding').hidden = true; $('#toasts').replaceChildren(); smooth.clear();
}
function updatePhase() {
  if (online) { $('#room-code').hidden = false; $('#room-code').textContent = online.code + ' ↗'; } else $('#room-code').hidden = true;
  if (online) {
    $('#resume').disabled = !isHost(); $('#finish-shift').disabled = !isHost(); $('#play-again').disabled = !isHost();
    if (game.phase === 'finished') $('#play-again').firstChild.textContent = isHost() ? 'ONE MORE SHIFT ' : 'WAITING FOR THE HOST ';
  }
  if (online && game.phase === 'lobby') { setPlaying(false); showDialog('room-dialog'); updateLobby(); }
  if (game.phase === lastPhase) return;
  const before = lastPhase; lastPhase = game.phase;
  if (game.phase === 'running') {
    closeDialogs(); setPlaying(true); resultsShown = false;
    if (before === 'lobby' || !before || before === 'finished') { lastSeq = 0; resetTickets(); $('#onboarding').hidden = storage.get('onboarded') === '1'; }
  } else if (game.phase === 'paused') {
    clearInput(); showDialog('pause-dialog');
    $('#resume').disabled = !isHost(); $('#finish-shift').disabled = !isHost();
    $('#pause-note').textContent = isHost() ? 'The kitchen is paused. Your food can wait.' : 'The host paused the kitchen. They’ll resume the shift.';
  } else if (game.phase === 'finished') { clearInput(); closeDialogs(); showResults(); }
  if (playing) updateHud();
}
function showResults() {
  if (resultsShown) return;
  resultsShown = true; $('#onboarding').hidden = true;
  const stars = game.goals.filter(n => game.score >= n).length;
  $('#result-stars').textContent = '★'.repeat(stars) + '☆'.repeat(3 - stars);
  $('#result-title').textContent = stars === 3 ? 'Compliments to the chefs.' : stars > 0 ? 'A shift to be proud of.' : 'Every chef starts somewhere.';
  $('#result-score').innerHTML = `${game.score} <span>PTS</span>`;
  $('#result-stats').innerHTML = `<div><strong>${game.served}</strong><span>DISHES SERVED</span></div><div><strong>${game.bestCombo}</strong><span>BEST STREAK</span></div><div><strong>${game.missed}</strong><span>MISSED ORDERS</span></div>`;
  const key = `best:${game.mode}:${game.players.length}`, best = Number(storage.get(key, '0')) || 0;
  if (!online && game.score > best) { storage.set(key, String(game.score)); $('#personal-best').textContent = 'A new personal best. Nicely done, chef.'; }
  else $('#personal-best').textContent = game.mode === 'practice' ? 'Practice makes a very good burger.' : 'There’s always room for one more shift.';
  $('#play-again').disabled = !isHost();
  $('#play-again').firstChild.textContent = isHost() ? 'ONE MORE SHIFT ' : 'WAITING FOR THE HOST ';
  showDialog('results-dialog');
}
$('#play-again').addEventListener('click', () => { if (online) command('start'); else beginLocal(game.mode); });
$('#results-home').addEventListener('click', goHome);
$('#results-dialog').addEventListener('cancel', event => { event.preventDefault(); goHome(); });
$('#pause').addEventListener('click', () => {
  if (!isHost()) { toast('Only the host can pause a shared kitchen.'); return; }
  if (game.phase === 'running') command('pause');
});
$('#resume').addEventListener('click', () => { if (isHost()) command('pause'); });
$('#pause-dialog').addEventListener('cancel', event => { event.preventDefault(); if (isHost()) command('pause'); });
$('#finish-shift').addEventListener('click', () => command('finish'));
$('#quit').addEventListener('click', goHome);
for (const button of $$('.how-button')) button.addEventListener('click', () => {
  helpPaused = !online && playing && game.phase === 'running';
  if (helpPaused) { game.phase = 'paused'; lastPhase = 'paused'; clearInput(); }
  showDialog('help-dialog');
});
$('#help-dialog').addEventListener('close', () => {
  if (helpPaused) { helpPaused = false; game.phase = 'running'; lastPhase = 'running'; }
});
for (const button of $$('[data-close]')) button.addEventListener('click', () => button.closest('dialog').close());
for (const recipe of RECIPES) {
  const row = document.createElement('div'); row.className = 'recipe-row';
  const instructions = recipe.ingredients.map(k => k === 'beef' ? 'grilled beef' : INGREDIENTS[k].chop ? 'chopped ' + k : k).join(' + ');
  row.innerHTML = `<span class="recipe-emoji">${recipe.icon}</span><div><strong>${recipe.name}</strong><small>${instructions} · on a plate</small></div>`;
  $('#recipe-book').append(row);
}

function primaryInput() {
  if (!scene || !playing || game.phase !== 'running' || $('dialog[open]')) return { x: 0, z: 0 };
  const arrows = online || localCount === 1;
  const x = Number(keys.has('KeyD') || (arrows && keys.has('ArrowRight')) || touch.has('right')) - Number(keys.has('KeyA') || (arrows && keys.has('ArrowLeft')) || touch.has('left'));
  const z = Number(keys.has('KeyS') || (arrows && keys.has('ArrowDown')) || touch.has('down')) - Number(keys.has('KeyW') || (arrows && keys.has('ArrowUp')) || touch.has('up'));
  return scene.screenDirection(x, z);
}
function secondaryInput() {
  if (game.phase !== 'running' || $('dialog[open]')) return { x: 0, z: 0 };
  return scene.screenDirection(Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft')), Number(keys.has('ArrowDown')) - Number(keys.has('ArrowUp')));
}
window.addEventListener('keydown', event => {
  if (event.target.matches('input,textarea,select') || !playing || $('dialog[open]')) return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Enter', 'Slash'].includes(event.code)) event.preventDefault();
  keys.add(event.code);
  if (event.repeat) return;
  if (event.code === 'Escape' && game.phase === 'running') { if (isHost()) command('pause'); return; }
  if (game.phase !== 'running') return;
  if (event.code === 'KeyE' || event.code === 'Space') command('interact');
  if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') command('dash');
  if (!online && localCount === 2) {
    if (event.code === 'Enter') interact(game, 'local-2');
    if (event.code === 'Slash') dash(game, 'local-2');
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { clearInput(); if (!online && playing && game.phase === 'running') command('pause'); }
});
$('#kitchen').addEventListener('pointerdown', event => {
  if (!playing || game.phase !== 'running' || $('dialog[open]')) return;
  const point = scene.groundPoint(event.clientX, event.clientY);
  command('move', point);
});
$('#world-labels').addEventListener('click', event => {
  const station = event.target.closest('[data-station]');
  if (station && playing && game.phase === 'running') { command('move', station.dataset.station); $('#kitchen').focus({ preventScroll: true }); }
});
$('#interact-button').addEventListener('click', () => { command('interact'); $('#kitchen').focus({ preventScroll: true }); });
$('#touch-interact').addEventListener('pointerdown', event => { event.preventDefault(); command('interact'); });
$('#touch-dash').addEventListener('pointerdown', event => { event.preventDefault(); command('dash'); });
for (const button of $$('[data-direction]')) {
  button.addEventListener('pointerdown', event => { event.preventDefault(); button.setPointerCapture(event.pointerId); touch.add(button.dataset.direction); button.classList.add('pressed'); });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(event, () => { touch.delete(button.dataset.direction); button.classList.remove('pressed'); });
}

function processEvents() {
  if (game.eventSeq < lastSeq) lastSeq = 0;
  for (const event of game.events) {
    if (event.seq <= lastSeq) continue;
    if (event.type === 'serve') { toast(event.text, 'success'); $('#onboarding').hidden = true; storage.set('onboarded', '1'); }
    else if (['burn', 'miss'].includes(event.type)) toast(event.text, 'warning');
    else if (event.type === 'cooked') toast(event.text, 'success', 2600);
    else if (event.type === 'hint' && (event.playerId === playerId() || event.playerId === 'local-2') && performance.now() - hintAt > 600) { hintAt = performance.now(); toast(event.text); }
  }
  lastSeq = game.eventSeq;
}
function updateHud() {
  if (!playing) return;
  const practice = game.mode === 'practice', time = Math.ceil(game.remaining);
  $('#clock').textContent = practice ? '∞ PRACTICE' : `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
  $('#clock').classList.toggle('practice-clock', practice); $('#clock').classList.toggle('urgent', !practice && time <= 30);
  $('#score').innerHTML = `${game.score}<span>PTS</span>`;
  $('#served').textContent = game.served + ' served';
  $('#combo').textContent = game.combo ? game.combo + ' IN A ROW' : 'FRESH SHIFT'; $('#combo').classList.toggle('hot', game.combo > 2);
  const stars = game.goals.filter(n => game.score >= n).length, next = game.goals[stars];
  $('#next-goal').textContent = next ? `${next - game.score} to ${['first', 'second', 'third'][stars]} star` : 'Three-star kitchen!';
  $('#star-fill').style.width = `${Math.min(100, game.score / game.goals[2] * 100)}%`;
  for (const el of $$('[data-star]')) { const i = Number(el.dataset.star); el.classList.toggle('earned', i < stars); el.style.left = `${game.goals[i] / game.goals[2] * 100}%`; }
  $('#order-count').textContent = `${game.orders.length} TICKETS`;
  for (const [id, node] of tickets) if (!game.orders.some(o => o.id === id)) { node.remove(); tickets.delete(id); }
  for (const order of game.orders) {
    let node = tickets.get(order.id);
    if (!node || !node.isConnected) {
      const recipe = RECIPES.find(r => r.id === order.recipe);
      node = document.createElement('article'); node.className = 'order-card'; node.style.setProperty('--recipe-color', recipe.color); node.dataset.order = order.id;
      node.innerHTML = `<div class="ticket-number"><span>ORDER ${String(order.id).padStart(2, '0')}</span><b>+${recipe.points}</b></div><div class="dish-title"><span>${recipe.icon}</span>${recipe.name}</div><div class="ticket-ingredients"></div><div class="patience-track"><div class="patience-fill"></div></div>`;
      for (const k of recipe.ingredients) {
        const tag = document.createElement('span'); tag.className = 'ingredient-tag' + (INGREDIENTS[k].chop || k === 'beef' ? ' needs-prep' : '');
        tag.textContent = INGREDIENTS[k].icon; tag.title = k === 'beef' ? 'Grilled beef' : INGREDIENTS[k].chop ? 'Chopped ' + k : INGREDIENTS[k].name;
        node.querySelector('.ticket-ingredients').append(tag);
      }
      tickets.set(order.id, node); $('#orders').append(node);
    }
    const ratio = order.patience / order.maxPatience;
    node.querySelector('.patience-fill').style.width = `${ratio * 100}%`; node.classList.toggle('urgent', ratio < .3);
  }
  const p = me();
  if (p) {
    const icon = !p.holding ? '✋' : p.holding.type === 'plate' ? '🍽️' : INGREDIENTS[p.holding.type].icon;
    $('#holding').firstElementChild.textContent = icon; $('#holding').lastElementChild.textContent = itemName(p.holding);
    $('#interaction-hint').textContent = stationHint(game, p, nearestStation(game, p));
  }
  const crewKey = game.players.map(p => p.id + p.name + p.served).join('|');
  if ($('#crew').dataset.key !== crewKey) {
    $('#crew').dataset.key = crewKey; $('#crew').replaceChildren();
    for (const p of game.players) {
      const row = document.createElement('div'); row.className = 'crew-chip';
      const dot = document.createElement('span'); dot.className = 'crew-dot'; dot.style.background = p.color;
      const name = document.createElement('span'); name.textContent = p.name;
      const badge = document.createElement('small'); badge.textContent = p.id === playerId() ? 'YOU' : p.id === 'local-2' ? 'P2' : `${p.served} SERVED`;
      row.append(dot, name, badge); $('#crew').append(row);
    }
  }
  $('#pause').disabled = !isHost();
  processEvents();
}
function frame(now) {
  const delta = Math.min(.1, (now - previous) / 1000); previous = now;
  if (!online && playing && game.phase === 'running') {
    setInput(game, 'local-1', primaryInput());
    if (localCount === 2) setInput(game, 'local-2', secondaryInput());
    accumulator += delta;
    while (accumulator >= 1 / 60) { step(game, 1 / 60); accumulator -= 1 / 60; }
  } else accumulator = 0;
  updatePhase();
  if (scene) {
    let shown = game;
    if (online) {
      shown = { ...game, players: game.players.map(p => {
        const previous = smooth.get(p.id) || p, blend = 1 - Math.exp(-delta * 20);
        const shown = { ...p, x: previous.x + (p.x - previous.x) * blend, z: previous.z + (p.z - previous.z) * blend };
        smooth.set(p.id, shown); return shown;
      }) };
    }
    scene.render(shown, { playerId: playerId(), secondId: !online && localCount === 2 ? 'local-2' : null, time: now / 1000 });
  }
  if (now - hudAt > 90) { hudAt = now; updateHud(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
