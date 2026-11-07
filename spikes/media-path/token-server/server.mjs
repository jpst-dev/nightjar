// Spike stand-in backend: issues LiveKit tokens and echoes WebSocket frames.
// Throwaway code — see docs/plans/2026-11-07-plan-1-media-path-spike.md (Task 2).
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { AccessToken, TrackSource } from 'livekit-server-sdk';

const HOST = '127.0.0.1';
const PORT = 3000;
// Built app origin is http://tauri.localhost; `tauri dev` serves from Vite.
const ALLOWED_ORIGINS = new Set(['http://tauri.localhost', 'http://localhost:1420']);
const API_KEY = process.env.LK_API_KEY ?? 'devkey';
const API_SECRET = process.env.LK_API_SECRET;

if (!API_SECRET) {
  console.error('LK_API_SECRET is not set (see spikes/media-path/secrets.local.ps1)');
  process.exit(1);
}

function send(res, status, body, type = 'application/json') {
  const origin = res.req.headers.origin;
  res.writeHead(status, {
    'Content-Type': type,
    ...(ALLOWED_ORIGINS.has(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
  });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

async function issueToken(identity, room) {
  const at = new AccessToken(API_KEY, API_SECRET, { identity, ttl: '10m' });
  at.addGrant({
    roomJoin: true,
    room,
    canPublish: true,
    canSubscribe: true,
    canPublishSources: [
      TrackSource.MICROPHONE,
      TrackSource.SCREEN_SHARE,
      TrackSource.SCREEN_SHARE_AUDIO,
    ],
  });
  return at.toJwt();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method === 'OPTIONS') return send(res, 204, '');
    if (url.pathname === '/health') return send(res, 200, 'ok', 'text/plain');
    if (url.pathname === '/token' && req.method === 'GET') {
      const identity = url.searchParams.get('identity');
      const room = url.searchParams.get('room');
      if (!identity || !room) return send(res, 400, { error: 'identity and room are required' });
      return send(res, 200, { token: await issueToken(identity, room) });
    }
    send(res, 404, { error: 'not found' });
  } catch (err) {
    console.error(err);
    send(res, 500, { error: 'internal error' });
  }
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  ws.on('message', (data, isBinary) => ws.send(data, { binary: isBinary }));
});

server.listen(PORT, HOST, () => console.log(`token-server on http://${HOST}:${PORT}`));
