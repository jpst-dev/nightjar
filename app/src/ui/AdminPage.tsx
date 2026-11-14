import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { Channel, Invite, ServerIdentity, User } from "@api/index";
import { copy } from "../copy";
import { pickImage } from "../profile/pick-image";
import { photoUrl, shownName } from "../state/people";
import type { AppError } from "../lib/errors";
import type { Api } from "../lib/api";
import {
  AdminApi,
  adminErrorText,
  applyInviteChange,
  channelNameError,
  imageUploadErrorText,
  INVITE_DEFAULTS,
  INVITE_HOURS,
  INVITE_USES,
  inviteExpiryText,
  invitesNewestFirst,
  inviteUsesText,
  nextTypedName,
  parseInviteForm,
  resetPasswordErrorText,
  splitUsers,
  type InviteChange,
} from "./admin-model";
import { Avatar } from "./Avatar";
import { Banner } from "./Banner";
import { CropEditor } from "./CropEditor";
import { Icon } from "./icons";
import { copyInviteMessage, inviteAddress } from "./invite-message";
import { Logo } from "./Logo";
import { ServerIcon } from "./ServerIcon";

export type AdminPageProps = {
  api: Api;
  /** Text and voice channels from the store (WS events keep them current). */
  textChannels: Channel[];
  voiceChannels: Channel[];
  /** Every user from the store, disabled included. */
  users: User[];
  /** The server's name and icon file, from the store. */
  server: ServerIdentity;
  /** Prefixes the profile photos' file names. */
  serverUrl: string;
  inCall: boolean;
  onClose(): void;
};

/** Admin page in the stage area: channels, invites and users. */
export function AdminPage(p: AdminPageProps) {
  const admin = useMemo(() => new AdminApi(p.api), [p.api]);
  return (
    <main className="page" aria-label={copy.admin.title}>
      <div className="page-wrap admin">
        <header>
          <div>
            <h1>{copy.admin.title}</h1>
            <p>{copy.admin.subtitle}</p>
          </div>
          <button type="button" className={p.inCall ? "btn" : "btn btn-ghost"} onClick={p.onClose}>
            {p.inCall ? copy.admin.backToCall : copy.admin.close}
          </button>
        </header>
        <ServerCard api={p.api} server={p.server} serverUrl={p.serverUrl} />
        <ChannelsCard admin={admin} kind="text" channels={p.textChannels} />
        <ChannelsCard admin={admin} kind="voice" channels={p.voiceChannels} />
        <InvitesCard admin={admin} serverUrl={p.serverUrl} serverName={p.server.name} />
        <UsersCard admin={admin} users={p.users} serverUrl={p.serverUrl} />
      </div>
    </main>
  );
}

/** Runs one request at a time and keeps its error text. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(fn: () => Promise<unknown>, toText: (e: unknown) => string = adminErrorText): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(toText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

const MAX_SERVER_NAME = 32;

const serverErrorText = (e: unknown) =>
  (e as Partial<AppError> | null)?.kind === "api" && (e as { code?: string }).code === "invalid_server_name"
    ? copy.admin.server.invalidName
    : adminErrorText(e);

/** The server's name ("Salvar") and icon (cropped, then saved); both follow the server's `server_updated`. */
export function ServerCard({ api, server, serverUrl }: { api: Api; server: ServerIdentity; serverUrl: string }) {
  const t = copy.admin.server;
  const [name, setName] = useState(server.name ?? "");
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const icon = photoUrl(serverUrl, server.icon);

  // Another admin's change replaces the field only while nobody has edited it; my own save leaves it as saved.
  const serverName = server.name ?? "";
  const prevServerName = useRef(serverName);
  useEffect(() => {
    const prev = prevServerName.current;
    prevServerName.current = serverName;
    setName((typed) => nextTypedName(typed, prev, serverName));
  }, [serverName]);

  const closeCrop = useCallback(() => {
    setBitmap((b) => {
      b?.close();
      return null;
    });
    setError(null);
  }, []);

  async function run(fn: () => Promise<unknown>, onDone?: () => void, errorText = serverErrorText) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      onDone?.();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    const r = await pickImage(file);
    if ("error" in r) setError(copy.profile.errors[r.error]);
    else setBitmap(r.bitmap);
  }

  function saveName(e: FormEvent) {
    e.preventDefault();
    const sent = name;
    const trimmed = sent.trim();
    // Shown as saved, unless more was typed while the save was on its way.
    void run(
      () => api.updateServer(trimmed === "" ? null : trimmed),
      () => setName((cur) => (cur === sent ? trimmed : cur)),
    );
  }

  // The editor opens over the card (its scrim), never in its place: the cards below stay where they are.
  return (
    <>
      <section className="card" aria-labelledby="admin-server">
        <div className="card-head">
          <h2 id="admin-server">{t.title}</h2>
        </div>
        <div className="server-body">
          <div className="server-icon-row">
            <ServerIcon src={icon} className="server-icon" fallback={<Logo variant="tile" size={48} />} />
            <div className="server-icon-acts">
              <button type="button" className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>
                {t.changeIcon}
              </button>
              {server.icon && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => void run(() => api.deleteServerIcon())}
                >
                  {t.removeIcon}
                </button>
              )}
              <input
                ref={fileRef}
                type="file"
                className="profile-file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  void onFile(f);
                }}
              />
            </div>
          </div>
          <form className="server-name" onSubmit={saveName}>
            <label className="field">
              <span>{t.nameLabel}</span>
              <input
                type="text"
                value={name}
                maxLength={MAX_SERVER_NAME}
                autoComplete="off"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <button type="submit" className="btn" disabled={busy}>
              {t.save}
            </button>
          </form>
          <p className="hint">{t.nameHint}</p>
          {error && !bitmap && (
            <p className="profile-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </section>
      {bitmap && (
        <CropEditor
          bitmap={bitmap}
          mask="rounded"
          busy={busy}
          error={error}
          onCancel={closeCrop}
          onSave={(blob) => void run(() => api.putImage("/api/server/icon", blob), closeCrop, imageUploadErrorText)}
        />
      )}
    </>
  );
}

function ChannelsCard({ admin, kind, channels }: { admin: AdminApi; kind: "voice" | "text"; channels: Channel[] }) {
  const { busy, error, setError, run } = useAction();
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [newName, setNewName] = useState("");
  // Shared keys (rename, save, ...) live in `copy.admin.channels`; text overrides the kind-specific ones.
  const t = kind === "text" ? { ...copy.admin.channels, ...copy.admin.textChannels } : copy.admin.channels;
  const icon = kind === "text" ? "hash" : "speaker";
  const headingId = `admin-channels-${kind}`;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const bad = channelNameError(editing.name);
    if (bad) return setError(bad);
    if (await run(() => admin.renameChannel(editing.id, editing.name))) setEditing(null);
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    const bad = channelNameError(newName);
    if (bad) return setError(bad);
    if (await run(() => admin.createChannel(kind, newName))) setNewName("");
  }

  async function remove(id: number) {
    if (await run(() => admin.deleteChannel(id))) setConfirmId(null);
  }

  return (
    <section className="card" aria-labelledby={headingId}>
      <div className="card-head">
        <h2 id={headingId}>{t.title}</h2>
      </div>
      <ul className="rows">
        {channels.length === 0 && <li className="r empty-row">{t.empty}</li>}
        {channels.map((ch) =>
          editing?.id === ch.id ? (
            <li key={ch.id} className="r">
              <form className="r-form" onSubmit={save}>
                <div className="main">
                  <Icon name={icon} />
                  <input
                    className="input"
                    aria-label={t.nameOf(ch.name)}
                    value={editing.name}
                    autoFocus
                    onChange={(e) => setEditing({ id: ch.id, name: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        setEditing(null);
                      }
                    }}
                  />
                </div>
                <div className="acts">
                  <button type="submit" className="btn" disabled={busy}>
                    {t.save}
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
                    {copy.admin.cancel}
                  </button>
                </div>
              </form>
            </li>
          ) : confirmId === ch.id ? (
            <li key={ch.id} className="r confirm">
              <div className="main">
                <span>{t.confirmDelete(ch.name)}</span>
              </div>
              <div className="acts">
                <button type="button" className="btn btn-danger-solid" disabled={busy} onClick={() => remove(ch.id)}>
                  {t.delete}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirmId(null)}>
                  {copy.admin.cancel}
                </button>
              </div>
            </li>
          ) : (
            <li key={ch.id} className="r">
              <div className="main">
                <Icon name={icon} />
                <span className="nm">{ch.name}</span>
              </div>
              <div className="acts">
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setError(null);
                    setConfirmId(null);
                    setEditing({ id: ch.id, name: ch.name });
                  }}
                >
                  {t.rename}
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    setError(null);
                    setEditing(null);
                    setConfirmId(ch.id);
                  }}
                >
                  {t.delete}
                </button>
              </div>
            </li>
          ),
        )}
      </ul>
      {error && (
        <div className="card-msg">
          <Banner text={error} />
        </div>
      )}
      <form className="add-row" onSubmit={create}>
        <label className="field">
          <span>{t.newLabel}</span>
          <input
            type="text"
            placeholder={t.placeholder}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          <Icon name="plus" />
          {t.create}
        </button>
      </form>
    </section>
  );
}

function InvitesCard({
  admin,
  serverUrl,
  serverName,
}: {
  admin: AdminApi;
  serverUrl: string;
  serverName: string | null;
}) {
  const { busy, error, setError, run } = useAction();
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [uses, setUses] = useState(String(INVITE_DEFAULTS.uses));
  const [hours, setHours] = useState(String(INVITE_DEFAULTS.hours));
  const [copied, setCopied] = useState<string | null>(null);
  const t = copy.admin.invites;

  useEffect(() => {
    let live = true;
    admin.listInvites().then(
      (list) => live && setInvites(list),
      (e: unknown) => {
        if (!live) return;
        setInvites([]);
        setError(adminErrorText(e));
      },
    );
    return () => {
      live = false;
    };
  }, [admin, setError]);

  useEffect(() => {
    if (copied === null) return;
    const id = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(id);
  }, [copied]);

  /** Shows the list after a change (failed ones included), then reports its error. */
  function applyChange(c: InviteChange) {
    setInvites((prev) => applyInviteChange(prev, c));
    if (c.error !== null) throw c.error;
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    const parsed = parseInviteForm({ uses, hours });
    if (!parsed.ok) return setError(parsed.error);
    await run(async () => applyChange(await admin.createInvite(parsed.req)));
  }

  // Re-render every 30 s so a row that expires while the page is open turns "vencido" and loses its copy.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), INVITE_TICK_MS);
    return () => clearInterval(id);
  }, []);

  async function copyInvite(inv: Invite) {
    setError(null);
    const outcome = await copyInviteMessage({ serverUrl, serverName, invite: inv }, Date.now() / 1000, (text) =>
      navigator.clipboard.writeText(text),
    );
    if (outcome === "copied") setCopied(inv.code);
    else setError(outcome === "expired" ? t.copyExpired : t.copyFailed);
  }

  const now = Date.now() / 1000;
  return (
    <section className="card" aria-labelledby="admin-invites">
      <div className="card-head">
        <h2 id="admin-invites">{t.title}</h2>
      </div>
      <form className="add-row lead" onSubmit={create} noValidate>
        <label className="field narrow">
          <span>{t.uses}</span>
          <input
            type="number"
            min={INVITE_USES.min}
            max={INVITE_USES.max}
            step={1}
            value={uses}
            onChange={(e) => setUses(e.target.value)}
          />
        </label>
        <label className="field narrow">
          <span>{t.hours}</span>
          <input
            type="number"
            min={INVITE_HOURS.min}
            max={INVITE_HOURS.max}
            step={1}
            value={hours}
            onChange={(e) => setHours(e.target.value)}
          />
        </label>
        <span className="grow" />
        <button type="submit" className="btn btn-primary" disabled={busy}>
          <Icon name="plus" />
          {t.create}
        </button>
        <p className="hint full">{t.hint(inviteAddress(serverUrl))}</p>
      </form>
      {error && (
        <div className="card-msg">
          <Banner text={error} />
        </div>
      )}
      <ul className="rows">
        <InviteList
          invites={invites}
          now={now}
          copied={copied}
          busy={busy}
          onCopy={(inv) => void copyInvite(inv)}
          onRevoke={(code) => run(async () => applyChange(await admin.revokeInvite(code)))}
        />
      </ul>
    </section>
  );
}

const INVITE_TICK_MS = 30_000;

/** The invite rows (inside the card's `<ul>`), newest first; an expired row cannot be copied. */
export function InviteList({
  invites,
  now,
  copied,
  busy,
  onCopy,
  onRevoke,
}: {
  invites: Invite[] | null;
  now: number;
  copied: string | null;
  busy: boolean;
  onCopy(inv: Invite): void;
  onRevoke(code: string): void;
}) {
  const t = copy.admin.invites;
  const shown = useMemo(() => (invites === null ? null : invitesNewestFirst(invites)), [invites]);
  if (shown === null) return <li className="r empty-row">{t.loading}</li>;
  if (shown.length === 0) return <li className="r empty-row">{t.empty}</li>;
  return shown.map((inv) => (
    <li key={inv.code} className="r">
      <div className="main">
        <span className="code">{inv.code}</span>
        <span className="sub">
          {inviteUsesText(inv)}, {inviteExpiryText(inv, now)}
        </span>
      </div>
      <div className="acts">
        <button
          type="button"
          className="btn copy-invite"
          disabled={inv.expires_at <= now}
          onClick={() => onCopy(inv)}
        >
          {copied === inv.code ? t.copied : t.copyInvite}
        </button>
        <button type="button" className="btn btn-danger" disabled={busy} onClick={() => onRevoke(inv.code)}>
          {t.revoke}
        </button>
      </div>
    </li>
  ));
}

/** A confirm row open on a user: "Desativar" or "Redefinir senha". */
type UserConfirm = { kind: "disable" | "reset"; id: number };
/** The one-time reset result; it lives only in this state and is dropped on "Fechar". */
type ResetResult = { id: number; name: string; password: string };

function UsersCard({ admin, users, serverUrl }: { admin: AdminApi; users: User[]; serverUrl: string }) {
  const { busy, error, setError, run } = useAction();
  const [confirm, setConfirm] = useState<UserConfirm | null>(null);
  const [result, setResult] = useState<ResetResult | null>(null);
  const [copied, setCopied] = useState(false);
  const { active, disabled } = useMemo(() => splitUsers(users), [users]);
  const t = copy.admin.users;

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);

  /** Opens a confirm row; any shown password is dropped first. */
  function ask(kind: UserConfirm["kind"], id: number) {
    setError(null);
    setResult(null);
    setCopied(false);
    setConfirm({ kind, id });
  }

  function closeResult() {
    setResult(null);
    setCopied(false);
  }

  async function disable(id: number) {
    if (await run(() => admin.disableUser(id))) setConfirm(null);
  }

  async function reset(u: User) {
    let password = "";
    const ok = await run(async () => {
      password = await admin.resetPassword(u.id);
    }, resetPasswordErrorText);
    if (!ok) return;
    setConfirm(null);
    setResult({ id: u.id, name: shownName(u), password });
  }

  async function copyPassword(password: string) {
    setError(null);
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      setError(t.resetCopyFailed);
    }
  }

  return (
    <section className="card" aria-labelledby="admin-users">
      <div className="card-head">
        <h2 id="admin-users">{t.title}</h2>
        <span className="small">{t.activeCount(active.length)}</span>
      </div>
      <ul className="rows">
        {active.map((u) =>
          result?.id === u.id ? (
            <ResetResultRow
              key={u.id}
              name={result.name}
              password={result.password}
              copied={copied}
              onCopy={() => void copyPassword(result.password)}
              onClose={closeResult}
            />
          ) : confirm?.kind === "reset" && confirm.id === u.id ? (
            <li key={u.id} className="r confirm">
              <div className="main">
                <span>{t.confirmReset(shownName(u))}</span>
              </div>
              <div className="acts">
                <button type="button" className="btn btn-danger-solid" disabled={busy} onClick={() => reset(u)}>
                  {t.reset}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)}>
                  {copy.admin.cancel}
                </button>
              </div>
            </li>
          ) : confirm?.kind === "disable" && confirm.id === u.id ? (
            <li key={u.id} className="r confirm">
              <div className="main">
                <span>{t.confirmDisable(shownName(u))}</span>
              </div>
              <div className="acts">
                <button type="button" className="btn btn-danger-solid" disabled={busy} onClick={() => disable(u.id)}>
                  {t.disable}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)}>
                  {copy.admin.cancel}
                </button>
              </div>
            </li>
          ) : (
            <li key={u.id} className="r user">
              <div className="main">
                <Avatar id={u.id} name={shownName(u)} size="sm" photo={photoUrl(serverUrl, u.avatar)} />
                <span className="nm">{shownName(u)}</span>
                {u.display_name && <span className="login">@{u.username}</span>}
                {u.is_admin && <span className="tag admin">{t.admin}</span>}
              </div>
              <div className="acts">
                {u.avatar && (
                  <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => run(() => admin.removeAvatar(u.id))}>
                    {copy.admin.removePhoto}
                  </button>
                )}
                {u.display_name && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={busy}
                    onClick={() => run(() => admin.removeDisplayName(u.id))}
                  >
                    {copy.admin.removeName}
                  </button>
                )}
                {!u.is_admin && (
                  <button type="button" className="btn" disabled={busy} onClick={() => ask("reset", u.id)}>
                    {t.reset}
                  </button>
                )}
                {u.is_admin ? (
                  <span title={t.adminCannot}>
                    <button type="button" className="btn" disabled title={t.adminCannot}>
                      {t.disable}
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => ask("disable", u.id)}
                  >
                    {t.disable}
                  </button>
                )}
              </div>
            </li>
          ),
        )}
      </ul>
      {disabled.length > 0 && (
        <>
          <h3 className="subhead">{t.disabledTitle}</h3>
          <ul className="rows">
            {disabled.map((u) => (
              <li key={u.id} className="r disabled-user">
                <div className="main">
                  <Avatar id={u.id} name={shownName(u)} size="sm" photo={photoUrl(serverUrl, u.avatar)} />
                  <span className="nm">{shownName(u)}</span>
                  {u.display_name && <span className="login">@{u.username}</span>}
                </div>
                <div className="acts">
                  {u.avatar && (
                    <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => run(() => admin.removeAvatar(u.id))}>
                      {copy.admin.removePhoto}
                    </button>
                  )}
                  {u.display_name && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={busy}
                      onClick={() => run(() => admin.removeDisplayName(u.id))}
                    >
                      {copy.admin.removeName}
                    </button>
                  )}
                  <button type="button" className="btn" disabled={busy} onClick={() => run(() => admin.enableUser(u.id))}>
                    {t.enable}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && (
        <div className="card-msg">
          <Banner text={error} />
        </div>
      )}
      <div className="add-row">
        <p className="hint">
          {t.hint} <span className="code">{t.resetFlag}</span> {t.hintEnd}
        </p>
      </div>
    </section>
  );
}

/** The one-time result of a password reset: the password, "Copiar" (clipboard only on click) and "Fechar". */
export function ResetResultRow(p: {
  name: string;
  password: string;
  copied: boolean;
  onCopy(): void;
  onClose(): void;
}) {
  const t = copy.admin.users;
  return (
    <li className="r user reset-result">
      <div className="main">
        <span>{t.resetResult(p.name)}</span>
        <span className="code reset-pw">{p.password}</span>
        <span className="sub">{t.resetOnce}</span>
      </div>
      <div className="acts">
        <button type="button" className="btn" onClick={p.onCopy}>
          {p.copied ? t.resetCopied : t.resetCopy}
        </button>
        <button type="button" className="btn btn-ghost" onClick={p.onClose}>
          {t.resetClose}
        </button>
      </div>
    </li>
  );
}
