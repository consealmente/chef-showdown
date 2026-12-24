import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createGame, addPlayer, removePlayer, startGame, setInput, interact, moveTo, dash, step } from './public/game/simulation.js';

const ROOT = path.resolve(fileURLToPath(new URL('./public/', import.meta.url)));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_TTL = 30 * 60 * 1000;
const MAX_BODY = 4096;
const token = () => randomBytes(24).toString('base64url');
const safeEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const first = Buffer.from(a), second = Buffer.from(b);
  return first.length === second.length && timingSafeEqual(first, second);
};
function roomCode() { return Array.from(randomBytes(5), n => ALPHABET[n % ALPHABET.length]).join(''); }
function fail(status, message) { return Object.assign(new Error(message), { status }); }

export function createServer({ maxRooms = 100 } = {}) {
  const rooms = new Map();
  const rates = new Map();
  const json = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  async function body(req) {
    let size = 0; const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw fail(413, 'That request is too large.');
      chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString() || '{}'); }
    catch { throw fail(400, 'Send valid JSON.'); }
  }
  function checkRate(req, bucket, limit) {
    const key = `${req.socket.remoteAddress}:${bucket}`;
    const now = Date.now();
    let entry = rates.get(key);
    if (!entry || entry.until < now) { entry = { count: 0, until: now + 60000 }; rates.set(key, entry); }
    if (++entry.count > limit) throw fail(429, 'A little too fast. Try again in a minute.');
  }
  function authenticate(room, req) {
    const auth = req.headers.authorization?.replace(/^Bearer /, '');
    const client = [...room.clients.values()].find(c => safeEqual(c.token, auth));
    if (!client) throw fail(401, 'Your kitchen session expired. Rejoin the room.');
    client.lastSeen = Date.now(); room.active = Date.now();
    return client;
  }
  function snapshot(room) { return { code: room.code, hostId: room.hostId, state: room.game }; }
  function broadcast(room) {
    const data = `data: ${JSON.stringify(snapshot(room))}\n\n`;
    for (const c of room.clients.values()) {
      if (!c.stream || c.stream.destroyed) continue;
      if (c.stream.writableLength > 256 * 1024) { c.stream.destroy(); c.stream = null; continue; }
      c.stream.write(data);
    }
  }
  function register(room, name) {
    const id = randomBytes(8).toString('hex');
    const p = addPlayer(room.game, { id, name });
    if (!p) throw fail(409, 'This kitchen is full (4 chefs maximum).');
    const client = { id, token: token(), lastSeen: Date.now(), lastInput: 0, lastCommand: 0, stream: null, ticket: null, ticketExpires: 0 };
    room.clients.set(id, client);
    return client;
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'");
    // Keep embedding possible for a future Discord Activity integration.
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return json(res, 400, { error: 'Invalid URL.' }); }
    try {
      if (url.pathname.startsWith('/api/')) {
        if (req.method === 'POST') {
          const origin = req.headers.origin;
          if (origin && new URL(origin).host !== req.headers.host) throw fail(403, 'Use the same site as the game.');
          if (!(req.headers['content-type'] || '').includes('application/json')) throw fail(415, 'Send application/json.');
        }
        if (url.pathname === '/api/health') return json(res, 200, { ok: true, multiplayer: true });
        if (url.pathname === '/api/rooms' && req.method === 'POST') {
          checkRate(req, 'create', 12);
          if (rooms.size >= maxRooms) throw fail(503, 'The kitchens are busy. Try again shortly.');
          const data = await body(req);
          let code; do { code = roomCode(); } while (rooms.has(code));
          const room = { code, game: createGame({ seed: randomBytes(4).readUInt32LE(), mode: data.mode }), clients: new Map(), active: Date.now(), hostId: null };
          const client = register(room, data.name);
          room.hostId = client.id; rooms.set(code, room);
          return json(res, 201, { ...snapshot(room), playerId: client.id, token: client.token });
        }
        const match = url.pathname.match(/^\/api\/rooms\/([A-Z2-9]{5})\/(join|stream-ticket|events|input|command|leave)$/);
        if (!match) throw fail(404, 'Kitchen not found.');
        const [, code, action] = match, room = rooms.get(code);
        if (!room) throw fail(404, 'That kitchen has closed. Create a new room.');
        if (action === 'join' && req.method === 'POST') {
          checkRate(req, 'join', 40);
          const data = await body(req), client = register(room, data.name);
          room.active = Date.now(); broadcast(room);
          return json(res, 201, { ...snapshot(room), playerId: client.id, token: client.token });
        }
        if (action === 'events' && req.method === 'GET') {
          // EventSource cannot send Authorization. Exchange the bearer token for a short-lived, one-use stream ticket.
          const ticket = url.searchParams.get('ticket');
          const client = [...room.clients.values()].find(c => c.ticketExpires > Date.now() && safeEqual(c.ticket, ticket));
          if (!client) throw fail(401, 'Stream ticket expired.');
          client.ticket = null;
          client.stream?.end();
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
          res.write(`retry: 1000\ndata: ${JSON.stringify(snapshot(room))}\n\n`);
          client.stream = res;
          res.on('close', () => { if (client.stream === res) client.stream = null; });
          return;
        }
        const client = authenticate(room, req);
        if (req.method !== 'POST') throw fail(405, 'Use POST.');
        if (action === 'stream-ticket') {
          client.ticket = token(); client.ticketExpires = Date.now() + 15000;
          return json(res, 200, { ticket: client.ticket });
        }
        const data = await body(req);
        if (action === 'input') {
          if (Date.now() - client.lastInput < 25) throw fail(429, 'Input rate exceeded.');
          client.lastInput = Date.now(); setInput(room.game, client.id, data);
        } else if (action === 'command') {
          if (Date.now() - client.lastCommand < 90) throw fail(429, 'Command rate exceeded.');
          client.lastCommand = Date.now();
          if (['start', 'pause', 'finish'].includes(data.type) && client.id !== room.hostId) throw fail(403, 'Only the host can control the round.');
          if (data.type === 'start') {
            if (room.game.phase === 'running' || room.game.phase === 'paused') throw fail(409, 'Finish the current shift first.');
            startGame(room.game);
          } else if (data.type === 'interact') interact(room.game, client.id);
          else if (data.type === 'dash') dash(room.game, client.id);
          else if (data.type === 'move') moveTo(room.game, client.id, data.target);
          else if (data.type === 'pause') {
            if (room.game.phase === 'running') room.game.phase = 'paused';
            else if (room.game.phase === 'paused') room.game.phase = 'running';
          } else if (data.type === 'finish' && ['running', 'paused'].includes(room.game.phase)) room.game.phase = 'finished';
          else throw fail(400, 'Unknown command.');
        } else if (action === 'leave') {
          client.stream?.end(); removePlayer(room.game, client.id); room.clients.delete(client.id);
          if (client.id === room.hostId) room.hostId = room.game.players[0]?.id;
          if (!room.clients.size) rooms.delete(code);
        }
        broadcast(room); return json(res, 200, { ok: true });
      }
      if (!['GET', 'HEAD'].includes(req.method)) throw fail(405, 'Use GET.');
      let pathname;
      try { pathname = decodeURIComponent(url.pathname); } catch { throw fail(400, 'Invalid path.'); }
      if (pathname.includes('\0') || pathname.includes('\\')) throw fail(404, 'Not found.');
      const fullPath = path.resolve(ROOT, '.' + (pathname === '/' ? '/index.html' : pathname));
      if (!fullPath.startsWith(ROOT + path.sep) && fullPath !== path.join(ROOT, 'index.html')) throw fail(404, 'Not found.');
      const bytes = await readFile(fullPath).catch(() => { throw fail(404, 'Not found.'); });
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fullPath)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : bytes);
    } catch (err) {
      if (!res.headersSent) json(res, err.status || 500, { error: err.status ? err.message : 'The kitchen hit a problem. Try again.' });
      else res.end();
      if (!err.status) console.error(err);
    }
  });
  let previous = performance.now(), frame = 0;
  const timer = setInterval(() => {
    const now = performance.now(), dt = Math.min(0.1, (now - previous) / 1000); previous = now; frame++;
    for (const room of rooms.values()) {
      for (const c of room.clients.values()) {
        if (Date.now() - c.lastInput > 500) setInput(room.game, c.id, { x: 0, z: 0 });
        if (Date.now() - c.lastSeen > 45000) {
          c.stream?.end(); removePlayer(room.game, c.id); room.clients.delete(c.id);
          if (c.id === room.hostId) room.hostId = room.game.players[0]?.id;
        }
      }
      if (!room.clients.size || Date.now() - room.active > ROOM_TTL) {
        for (const c of room.clients.values()) c.stream?.end();
        rooms.delete(room.code); continue;
      }
      step(room.game, dt);
      if (frame % 3 === 0) broadcast(room);
    }
  }, 1000 / 60);
  timer.unref();
  const rateCleanup = setInterval(() => { for (const [k, v] of rates) if (v.until < Date.now()) rates.delete(k); }, 60000);
  rateCleanup.unref();
  server.on('close', () => { clearInterval(timer); clearInterval(rateCleanup); for (const r of rooms.values()) for (const c of r.clients.values()) c.stream?.end(); });
  return server;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createServer();
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, process.env.HOST || '0.0.0.0', () => console.log(`Chef Showdown is cooking at http://localhost:${port}`));
  const shutdown = () => { server.closeAllConnections(); server.close(() => process.exit(0)); };
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
}
