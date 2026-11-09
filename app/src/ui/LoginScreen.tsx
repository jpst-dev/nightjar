import { useRef, useState, type CSSProperties, type FormEvent } from "react";
import type { AuthResponse } from "@api/AuthResponse";
import type { SetupStatus } from "@api/SetupStatus";
import { validateAuthForm, type AuthMode } from "../boot";
import { copy } from "../copy";
import { Api } from "../lib/api";
import { messageFor, type AppError } from "../lib/errors";
import { normalizeServerUrl } from "../lib/server-url";
import type { Session } from "../settings/settings";
import { Banner } from "./Banner";
import { createSetupCheck } from "./login-model";

const card: CSSProperties = {
  width: 360,
  maxWidth: "100%",
  display: "flex",
  flexDirection: "column",
  gap: 12,
  padding: 24,
  background: "var(--panel)",
  border: "1px solid var(--line)",
  borderRadius: "var(--radius-lg)",
};
const field: CSSProperties = { display: "flex", flexDirection: "column", gap: 4, color: "var(--muted)" };
const input: CSSProperties = {
  padding: "9px 10px",
  background: "var(--raised)",
  color: "var(--text)",
  border: "1px solid var(--line)",
  borderRadius: "var(--radius-sm)",
  font: "inherit",
};
const tabBase: CSSProperties = {
  flex: 1,
  padding: "8px 0",
  border: "1px solid var(--line)",
  borderRadius: "var(--radius-pill)",
  font: "inherit",
  cursor: "pointer",
};

function isAppError(e: unknown): e is AppError {
  return typeof e === "object" && e !== null && "kind" in e;
}

export type LoginScreenProps = {
  initialServerUrl: string | null;
  notice: string | null;
  onLoggedIn(session: Session, username: string): void;
  onServerUrl(url: string): void;
};

export function LoginScreen({ initialServerUrl, notice, onLoggedIn, onServerUrl }: LoginScreenProps) {
  const [server, setServer] = useState(initialServerUrl ?? "");
  const [mode, setMode] = useState<AuthMode>("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [invite, setInvite] = useState("");
  const [needsFirstUser, setNeedsFirstUser] = useState(false);
  const [error, setError] = useState<string | null>(notice);
  const [busy, setBusy] = useState(false);
  const setup = useRef(
    createSetupCheck((http) => new Api(http, null, () => {}).get<SetupStatus>("/api/setup")),
  ).current;
  /** The address as typed now: a blur check for an older one must not show its error. */
  const typed = useRef(server);

  const firstAccount = mode === "register" && needsFirstUser;

  function fail(e: unknown) {
    setError(isAppError(e) ? messageFor(e) : copy.errors.unknown("exception"));
  }

  /**
   * GET /api/setup for the typed address; returns the normalized origin or null. Never
   * clears the error (only edits, a tab switch and a new submit do), so a check that
   * overlaps a submit cannot wipe the submit's error; overlapping checks share one request.
   */
  async function checkServer(): Promise<{ http: string; ws: string } | null> {
    const asked = server;
    const urls = normalizeServerUrl(asked);
    if (!urls) {
      setError(copy.login.invalidServer);
      return null;
    }
    try {
      const status = await setup.check(urls.http);
      if (typed.current === asked) setNeedsFirstUser(status.needs_first_user);
      return urls;
    } catch (e) {
      if (typed.current === asked) fail(e);
      return null;
    }
  }

  function edited<T>(set: (v: T) => void): (v: T) => void {
    return (v) => {
      set(v);
      setError(null);
    };
  }

  async function onBlur() {
    if (!server.trim() || busy) return;
    await checkServer();
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const urls = await checkServer();
      if (!urls) return;
      const bad = validateAuthForm(mode, { username, password, invite, needsFirstUser });
      if (bad) {
        setError(bad);
        return;
      }
      const api = new Api(urls.http, null, () => {});
      const name = username.trim();
      const res =
        mode === "login"
          ? await api.post<AuthResponse>("/api/auth/login", { username: name, password })
          : await api.post<AuthResponse>("/api/auth/register", {
              username: name,
              password,
              invite_code: needsFirstUser ? null : invite.trim(),
            });
      onServerUrl(urls.http);
      onLoggedIn({ serverUrl: urls.http, token: res.token, userId: res.user.id }, res.user.username);
    } catch (e) {
      fail(e);
      // The invite field depends on the setup state, which may have changed (first user
      // created elsewhere): forget the cache and re-query so the field can reappear.
      if (mode === "register" && isAppError(e) && e.kind === "api" && e.code === "invite_required") {
        setup.forget();
        await checkServer();
        setError(messageFor(e));
      }
    } finally {
      setBusy(false);
    }
  }

  function tab(m: AuthMode, label: string) {
    const on = mode === m;
    return (
      <button
        type="button"
        role="tab"
        aria-selected={on}
        onClick={() => {
          setMode(m);
          setError(null);
        }}
        style={{
          ...tabBase,
          background: on ? "var(--accent)" : "var(--raised)",
          color: on ? "var(--accent-ink)" : "var(--text)",
        }}
      >
        {label}
      </button>
    );
  }

  return (
    <main style={{ minHeight: "100%", display: "grid", placeItems: "center", padding: 16 }}>
      <form onSubmit={submit} style={card}>
        <h1 style={{ margin: 0 }}>{copy.appName}</h1>
        <div role="tablist" style={{ display: "flex", gap: 8 }}>
          {tab("login", copy.login.tabLogin)}
          {tab("register", copy.login.tabRegister)}
        </div>
        {firstAccount && <div style={{ color: "var(--accent)" }}>{copy.login.firstAccount}</div>}
        {error && <Banner text={error} />}
        <label style={field}>
          {copy.login.server}
          <input
            style={input}
            value={server}
            placeholder={copy.login.serverPlaceholder}
            onChange={(e) => {
              typed.current = e.target.value;
              edited(setServer)(e.target.value);
            }}
            onBlur={() => void onBlur()}
            autoComplete="url"
            spellCheck={false}
          />
        </label>
        <label style={field}>
          {copy.login.username}
          <input
            style={input}
            value={username}
            onChange={(e) => edited(setUsername)(e.target.value)}
            autoComplete="username"
            spellCheck={false}
          />
        </label>
        <label style={field}>
          {copy.login.password}
          <input
            style={input}
            type="password"
            value={password}
            onChange={(e) => edited(setPassword)(e.target.value)}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
          />
        </label>
        {mode === "register" && !needsFirstUser && (
          <label style={field}>
            {copy.login.invite}
            <input
              style={input}
              value={invite}
              onChange={(e) => edited(setInvite)(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        )}
        <button
          type="submit"
          disabled={busy}
          style={{
            ...tabBase,
            borderRadius: "var(--radius-sm)",
            background: "var(--accent)",
            color: "var(--accent-ink)",
            fontWeight: 650,
            opacity: busy ? 0.6 : 1,
          }}
        >
          {busy ? copy.login.working : mode === "login" ? copy.login.submitLogin : copy.login.submitRegister}
        </button>
      </form>
    </main>
  );
}
