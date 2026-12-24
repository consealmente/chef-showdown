import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server.mjs';

test('two browsers share an authenticated room with host controls and one-use event tickets', async t => {
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.closeAllConnections(); server.close(); });
  async function post(route, value = {}, session) {
    const res = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: 'Bearer ' + session.token } : {}) }, body: JSON.stringify(value) });
    return { status: res.status, data: await res.json() };
  }
  const home = await fetch(base); assert.equal(home.status, 200); assert.match(await home.text(), /Chef Showdown/);
  for (const asset of ['/style.css', '/game/app.js', '/game/simulation.js', '/game/scene.js', '/assets/favicon.svg']) assert.equal((await fetch(base + asset)).status, 200, asset);
  const host = (await post('/api/rooms', { name: 'Host' })).data;
  const room = '/api/rooms/' + host.code;
  const guest = (await post(room + '/join', { name: '<script>no</script>' })).data;
  assert.equal(guest.state.players.length, 2); assert.equal(guest.hostId, host.playerId);
  assert.ok(!JSON.stringify(guest.state).includes(host.token));
  assert.equal((await post(room + '/command', { type: 'start' }, guest)).status, 403);
  assert.equal((await post(room + '/command', { type: 'start' }, host)).status, 200);
  assert.equal((await post(room + '/input', { x: 1, z: 0 })).status, 401);
  assert.equal((await post(room + '/input', { x: 1, z: 0, playerId: host.playerId }, guest)).status, 200);
  const ticket = (await post(room + '/stream-ticket', {}, guest)).data.ticket;
  const controller = new AbortController();
  const stream = await fetch(base + room + '/events?ticket=' + ticket, { signal: controller.signal });
  assert.equal(stream.status, 200); assert.match(stream.headers.get('content-type'), /event-stream/);
  const reader = stream.body.getReader(), decoder = new TextDecoder();
  let chunk = decoder.decode((await reader.read()).value);
  assert.match(chunk, /"phase":"running"/); assert.match(chunk, /"name":"Host"/);
  const deadline = Date.now() + 2000;
  while (!chunk.includes('"x":1.0') && Date.now() < deadline) {
    const next = await reader.read(); if (next.done) break; chunk = decoder.decode(next.value);
    const data = chunk.match(/data: (.+)/)?.[1];
    if (data) { const snapshot = JSON.parse(data); const player = snapshot.state.players.find(p => p.id === guest.playerId); if (player.x > 1) break; }
  }
  assert.ok(chunk.includes('data:'), 'room continuously broadcasts state');
  controller.abort(); await reader.cancel().catch(() => {});
  assert.equal((await fetch(base + room + '/events?ticket=' + ticket)).status, 401);
  assert.equal((await post(room + '/leave', {}, host)).status, 200);
  const newTicket = (await post(room + '/stream-ticket', {}, guest)).data.ticket;
  const control2 = new AbortController(); const stream2 = await fetch(base + room + '/events?ticket=' + newTicket, { signal: control2.signal });
  const reader2 = stream2.body.getReader(); const snapshot = decoder.decode((await reader2.read()).value);
  assert.match(snapshot, new RegExp('"hostId":"' + guest.playerId + '"'));
  control2.abort(); await reader2.cancel().catch(() => {});
  assert.equal((await post(room + '/leave', {}, guest)).status, 200);
  assert.equal((await post(room + '/join', { name: 'Late' })).status, 404);
});
test('server rejects cross-origin mutations, oversized JSON, nonexistent files and full rooms', async t => {
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.closeAllConnections(); server.close(); });
  const request = (route, body = '{}', extra = {}) => fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...extra }, body });
  assert.equal((await request('/api/rooms', '{}', { Origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await request('/api/rooms', '{')).status, 400);
  assert.equal((await request('/api/rooms', JSON.stringify({ name: 'a'.repeat(5000) }))).status, 413);
  assert.equal((await fetch(base + '/server.mjs')).status, 404);
  assert.equal((await fetch(base + '/.git/config')).status, 404);
  const host = await (await request('/api/rooms')).json();
  for (let i = 0; i < 3; i++) assert.equal((await request(`/api/rooms/${host.code}/join`)).status, 201);
  assert.equal((await request(`/api/rooms/${host.code}/join`)).status, 409);
});
