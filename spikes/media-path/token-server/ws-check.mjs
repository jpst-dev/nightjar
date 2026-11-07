// Usage: node ws-check.mjs <ws-or-wss-url>
// Exit 0 if a text frame is echoed back within 3 s, else exit 1.
import WebSocket from 'ws';

const url = process.argv[2];
if (!url) {
  console.error('usage: node ws-check.mjs <url>');
  process.exit(1);
}

const payload = `ping-${Date.now()}`;
const ws = new WebSocket(url);
const timer = setTimeout(() => {
  console.error('timeout: no echo within 3 s');
  process.exit(1);
}, 3000);

ws.on('open', () => ws.send(payload));
ws.on('message', (data) => {
  clearTimeout(timer);
  const ok = data.toString() === payload;
  console.log(ok ? `echo ok: ${payload}` : `unexpected echo: ${data}`);
  ws.close();
  process.exit(ok ? 0 : 1);
});
ws.on('error', (err) => {
  clearTimeout(timer);
  console.error(`error: ${err.message}`);
  process.exit(1);
});
