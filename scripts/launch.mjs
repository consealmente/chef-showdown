import { createServer } from '../server.mjs';
import { spawn } from 'node:child_process';
const server = createServer();
const port = Number(process.env.PORT) || 3000;
server.on('error', err => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Close the other Chef Showdown window, or set PORT to another port.` : err.message);
  process.exitCode = 1;
});
server.listen(port, '0.0.0.0', () => {
  const url = `http://127.0.0.1:${port}`;
  console.log(`Kitchen open at ${url}\nKeep this window open while playing. Press Ctrl+C to close the kitchen.`);
  const command = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(command, [url], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => console.log(`Open ${url} in your browser.`)); child.unref();
});
process.on('SIGINT', () => { server.closeAllConnections(); server.close(() => process.exit(0)); });
