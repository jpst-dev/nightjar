const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
const DEV_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** Turns what the user typed into the server origin (http + ws), or null if unusable. */
export function normalizeServerUrl(input: string): { http: string; ws: string } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  // http is accepted for localhost/127.0.0.1 only for the Vite dev origin in a browser against
  // the test stack; the Tauri CSP connect-src allows https:/wss: only, so the app never uses it.
  const secure = url.protocol === "https:";
  if (!secure && !(url.protocol === "http:" && DEV_HOSTS.has(url.hostname))) return null;
  const http = url.origin;
  return { http, ws: (secure ? "wss:" : "ws:") + http.slice(url.protocol.length) };
}
