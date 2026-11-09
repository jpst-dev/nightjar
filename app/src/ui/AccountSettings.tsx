import { useState, type FormEvent } from "react";
import { copy } from "../copy";
import type { Api } from "../lib/api";
import { Banner } from "./Banner";
import { passwordErrorText, passwordFormError, type PasswordForm } from "./settings-model";

const empty: PasswordForm = { current: "", next: "", confirm: "" };

/** "Conta": change password (the other sessions end; this one stays) and "Sair". */
export function AccountSettings({ api, onLogout }: { api: Api; onLogout(): void }) {
  const [form, setForm] = useState<PasswordForm>(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const field = (key: keyof PasswordForm, label: string, autoComplete: string) => (
    <label className="field">
      <span>{label}</span>
      <input
        type="password"
        autoComplete={autoComplete}
        value={form[key]}
        onChange={(e) => {
          setForm({ ...form, [key]: e.target.value });
          setDone(false);
        }}
      />
    </label>
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setDone(false);
    const bad = passwordFormError(form);
    if (bad) {
      setError(bad);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await api.post("/api/me/password", { current_password: form.current, new_password: form.next });
      setForm(empty);
      setDone(true);
    } catch (err) {
      setError(passwordErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section>
        <div className="legend">{copy.account.changePassword}</div>
        <form onSubmit={submit} noValidate>
          {field("current", copy.account.current, "current-password")}
          {field("next", copy.account.next, "new-password")}
          {field("confirm", copy.account.confirm, "new-password")}
          {error && <Banner text={error} />}
          {done && (
            <p role="status" className="ok-text">
              {copy.account.changed}
            </p>
          )}
          <button type="submit" className="btn" disabled={busy}>
            {busy ? copy.account.working : copy.account.submit}
          </button>
        </form>
      </section>
      <section>
        <div className="legend">{copy.account.logoutTitle}</div>
        <p className="hint">{copy.account.logoutHint}</p>
        <button type="button" className="btn" onClick={onLogout}>
          {copy.main.logout}
        </button>
      </section>
    </>
  );
}
