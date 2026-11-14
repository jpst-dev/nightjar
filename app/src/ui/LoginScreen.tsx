import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { AuthResponse } from "@api/AuthResponse";
import type { SetupStatus } from "@api/SetupStatus";
import { accountErrorField, accountFormError, validateAuthForm, type AuthMode } from "../boot";
import { copy } from "../copy";
import { Api } from "../lib/api";
import { messageFor, type AppError } from "../lib/errors";
import { normalizeServerUrl } from "../lib/server-url";
import type { Session } from "../settings/settings";
import { registerHints, type FieldHint } from "./auth-rules";
import { Banner } from "./Banner";
import { Gate } from "./Gate";
import { createSetupCheck, serverLabel } from "./login-model";

const UNTOUCHED = { username: false, password: false, repeat: false, submitted: false };

function hintClass(h: FieldHint): string {
  return h?.bad ? "field-hint bad" : "field-hint";
}

function isAppError(e: unknown): e is AppError {
  return typeof e === "object" && e !== null && "kind" in e;
}

export type LoginScreenProps = {
  initialServerUrl: string | null;
  notice: string | null;
  onLoggedIn(session: Session, username: string): void;
  onServerUrl(url: string): void;
  /** Above the error banner (the update notice). */
  top?: ReactNode;
};

export function LoginScreen({ initialServerUrl, notice, onLoggedIn, onServerUrl, top }: LoginScreenProps) {
  const [server, setServer] = useState(initialServerUrl ?? "");
  const [serverSaved, setServerSaved] = useState(Boolean(initialServerUrl));
  // A first start (no saved address) is most likely a new friend with an invite.
  const [mode, setMode] = useState<AuthMode>(initialServerUrl ? "login" : "register");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [touched, setTouched] = useState(UNTOUCHED);
  const [invite, setInvite] = useState("");
  /** Set by "Recebeu um convite? Criar conta": focus the first empty field once the tab rendered. */
  const [focusNext, setFocusNext] = useState(false);
  const serverInput = useRef<HTMLInputElement>(null);
  const inviteInput = useRef<HTMLInputElement>(null);
  const userInput = useRef<HTMLInputElement>(null);
  const repeatInput = useRef<HTMLInputElement>(null);
  const [needsFirstUser, setNeedsFirstUser] = useState(false);
  const [error, setError] = useState<string | null>(notice);
  const [busy, setBusy] = useState(false);
  const setup = useRef(
    createSetupCheck((http) => new Api(http, null, () => {}).get<SetupStatus>("/api/setup")),
  ).current;
  /** The address as typed now: a mount or blur check for an older one must not show its error. */
  const typed = useRef(server);

  const firstAccount = mode === "register" && needsFirstUser;
  const registering = mode === "register";
  const hints = registerHints({ username, password, repeat }, touched);

  useEffect(() => {
    if (!focusNext) return;
    setFocusNext(false);
    const srv = serverInput.current;
    const inv = inviteInput.current;
    if (srv && !srv.value.trim()) srv.focus();
    else if (inv && !inv.value.trim()) inv.focus();
    else userInput.current?.focus();
  }, [focusNext]);

  function switchMode(m: AuthMode) {
    setMode(m);
    setError(null);
    setRepeat("");
    setTouched(UNTOUCHED);
  }

  function blurred(field: keyof typeof UNTOUCHED) {
    setTouched((t) => (t[field] ? t : { ...t, [field]: true }));
  }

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

  // A saved address sits behind "Trocar", so no blur checks it: check it once here, or a server
  // with no users still asks for an invite on the first submit.
  useEffect(() => {
    if (initialServerUrl) void checkServer();
  }, []);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (busy) return;
    setError(null);
    setTouched({ username: true, password: true, repeat: true, submitted: true });
    // Rules that need no server answer go first: a broken one sends no request at all.
    const early = accountFormError(mode, { username, password, repeat });
    if (early) {
      setError(early);
      if (accountErrorField(early) === "repeat") repeatInput.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const urls = await checkServer();
      if (!urls) return;
      const bad = validateAuthForm(mode, { username, password, repeat, invite, needsFirstUser });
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
        onClick={() => switchMode(m)}
      >
        {label}
      </button>
    );
  }

  return (
    <Gate>
      <form onSubmit={submit}>
        <div role="tablist" className="seg">
          {tab("login", copy.login.tabLogin)}
          {tab("register", copy.login.tabRegister)}
        </div>
        {firstAccount && <div className="gate-notice">{copy.login.firstAccount}</div>}
        {top}
        {error && <Banner text={error} />}
        {serverSaved ? (
          <div className="gate-server">
            {copy.login.serverShort}
            <b>{serverLabel(server)}</b>
            <button type="button" onClick={() => setServerSaved(false)}>
              {copy.login.changeServer}
            </button>
          </div>
        ) : (
          <label className="field">
            <span>{copy.login.server}</span>
            <input
              ref={serverInput}
              value={server}
              placeholder={copy.login.serverPlaceholder}
              onChange={(e) => {
                typed.current = e.target.value;
                edited(setServer)(e.target.value);
              }}
              onBlur={() => void onBlur()}
              // With a saved address the field only appears after "Trocar": the focus goes to it.
              autoFocus={Boolean(initialServerUrl)}
              autoComplete="url"
              spellCheck={false}
            />
          </label>
        )}
        {registering && !needsFirstUser && (
          <label className="field">
            <span>{copy.login.invite}</span>
            <input
              ref={inviteInput}
              value={invite}
              placeholder={copy.login.invitePlaceholder}
              onChange={(e) => edited(setInvite)(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        )}
        {/* Each hint is the label's sibling (tied by aria-describedby) and a polite live region: it stays
            mounted on "Criar conta", empty while there is nothing to say, so a change is announced. */}
        <div className="field-group">
          <label className="field">
            <span>{copy.login.username}</span>
            <input
              ref={userInput}
              value={username}
              onChange={(e) => edited(setUsername)(e.target.value)}
              onBlur={() => blurred("username")}
              autoComplete="username"
              spellCheck={false}
              aria-describedby={registering ? "reg-user-hint" : undefined}
              aria-invalid={registering && hints.username.bad ? true : undefined}
            />
          </label>
          {registering && (
            <p id="reg-user-hint" className={hintClass(hints.username)} aria-live="polite">
              {hints.username.text}
            </p>
          )}
        </div>
        <div className="field-group">
          <label className="field">
            <span>{registering ? copy.login.passwordWithRule : copy.login.password}</span>
            <input
              type="password"
              value={password}
              onChange={(e) => edited(setPassword)(e.target.value)}
              onBlur={() => blurred("password")}
              autoComplete={registering ? "new-password" : "current-password"}
              aria-describedby={registering && hints.password ? "reg-pass-hint" : undefined}
              aria-invalid={registering && hints.password?.bad ? true : undefined}
            />
          </label>
          {registering && (
            <p id="reg-pass-hint" className={hintClass(hints.password)} aria-live="polite">
              {hints.password?.text}
            </p>
          )}
        </div>
        {registering && (
          <div className="field-group">
            <label className="field">
              <span>{copy.login.repeatPassword}</span>
              <input
                ref={repeatInput}
                type="password"
                value={repeat}
                onChange={(e) => edited(setRepeat)(e.target.value)}
                onBlur={() => blurred("repeat")}
                autoComplete="new-password"
                aria-describedby={hints.repeat ? "reg-repeat-hint" : undefined}
                aria-invalid={hints.repeat?.bad ? true : undefined}
              />
            </label>
            <p id="reg-repeat-hint" className={hintClass(hints.repeat)} aria-live="polite">
              {hints.repeat?.text}
            </p>
          </div>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? copy.login.working : mode === "login" ? copy.login.submitLogin : copy.login.submitRegister}
        </button>
        {!registering && (
          <p className="gate-switch">
            {copy.login.haveInvite}{" "}
            <button
              type="button"
              onClick={() => {
                switchMode("register");
                setFocusNext(true);
              }}
            >
              {copy.login.haveInviteAction}
            </button>
          </p>
        )}
      </form>
    </Gate>
  );
}
