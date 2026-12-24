# Chef Showdown

A playable, from-scratch cooking game inspired by the former Discord Activity. The first kitchen is **The Burger Club**, with original low-poly 3D art, five recipes, timed service, solo practice, two-player couch co-op, and online cooperative rooms for up to four chefs.

## Play locally

Requires Node.js 22 or newer. No package install is necessary.

```sh
npm start
```

Open **http://127.0.0.1:3000**. Keep the terminal running while playing. On Windows, double-click **Start-Chef-Showdown.cmd** to start the server and open the browser after it is ready. If port 3000 is occupied, set the `PORT` environment variable to another port.

For a version that needs no server or Node.js:

```sh
npm run build
```

Double-click **dist/chef-showdown.html**. This self-contained file supports solo and couch co-op offline. Online rooms need the Node server; their buttons clearly indicate when the backend is unavailable.

## Controls

| Action | Player one | Couch co-op player two |
| --- | --- | --- |
| Move | WASD, or arrows in solo/online | Arrow keys |
| Pick up / put down / interact | E or Space | Enter |
| Dash | Shift | / |
| Pause | Escape or pause button | Pause button |

Click a station to walk around the island and interact automatically. Touch screens have direction, interact, and dash buttons. Open **?** for the recipe book.

## Cooking

1. Take ingredients from the back counter. Beef goes on either grill; vegetables go on either chopping board.
2. Stay at the chopping board until prep completes. Grills run independently: beef cooks in four seconds and burns at twelve seconds.
3. Take a clean plate, place it on the island, and add ready ingredients. Pick up the completed dish.
4. Match an order and serve at the striped hatch. Fast deliveries earn tips and consecutive deliveries increase your multiplier.
5. Used plates return to the sink. Wash dishes to refill the five-plate rack. Bin unwanted food on the left.

Rush rounds last three minutes. Expired orders cost 15 points and break the streak. Practice removes the round timer and order expiration. The three star targets scale with the crew size at the start of a round. Practice scores are stored separately from rush scores.

## Online rooms

Run one copy of the Node server. The host creates a room and shares its five-character code or invite link. Friends open **the same server URL** and join. A localhost invite works only on the host computer; for other devices use a reachable LAN address or deploy the Node server over HTTPS. The game never changes firewall or router settings.

The server owns movement, interactions, cooking, orders, and scoring. Clients send input rather than arbitrary state. Updates stream over Server-Sent Events; bearer credentials are exchanged for short-lived, one-use stream tickets. Room snapshots never contain credentials. Only the host controls the round. If the host leaves, the next chef becomes host. Idle sessions expire, inputs stop after a missed heartbeat, and disconnected clients try to reconnect. Rooms are kept in memory and reset when the server restarts.

## Deploy

**Online multiplayer:** use the supplied Dockerfile on a service supporting long-lived Node processes and streaming HTTP responses. It listens on `0.0.0.0:$PORT` and exposes `/api/health`. Use a single instance for this first version; room persistence and multi-instance routing are not implemented.

**Static preview:** `npm run build` produces `dist/`, with Vercel settings provided. Static hosts support solo and couch co-op. They do not run the multiplayer backend.

## Verify

```sh
npm run check
npm test
npm run build
```

The tests exercise a complete cooking/serving/washing loop, reachable stations, preparation interruption, collision, burning, recipe validation, timing, plate recovery, authenticated rooms, host transfer, stream tickets, room limits, and HTTP input validation. An optional Playwright smoke script at `scripts/browser-smoke.mjs` checks the actual browser controls, a complete served burger, two-browser rooms, mobile layouts, and the standalone file. It uses a locally installed Playwright module (or `PLAYWRIGHT_MODULE`) and optionally `CHROME_PATH`.

## Project layout

- `public/game/simulation.js` — shared, deterministic game rules and pathfinding
- `public/game/scene.js` — dependency-free WebGL renderer and original procedural art
- `public/game/app.js` — menus, controls, HUD, room client, and browser lifecycle
- `server.mjs` — static server and authoritative multiplayer rooms
- `test/` — gameplay and room integration tests

This is an early fan recreation, not the original game or an official Discord/Mojiworks product. It includes one cooperative kitchen. Competitive team modes, sushi kitchens, progression, cosmetics, original audio, and Discord Activity authentication are not implemented yet. No original game assets, recordings, or source code are included.
