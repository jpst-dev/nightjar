import { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { copy } from "../copy";
import { formatShareStats, shareStatsHeader, type StatsRole } from "../share/stats";
import { trapTab, useEscapeLayer } from "./layers";

export type DiagnosticsPanelProps = {
  role: StatsRole;
  /** Whose share this is (for the header). */
  person: string;
  /** Current stats, or null when there is nothing to read yet. */
  getReport(): Promise<RTCStatsReport | null>;
  getLog(): string[];
  /** Must be stable (it is the dialog's Escape layer). */
  onClose(): void;
};

const REFRESH_MS = 2000;

async function appVersion(): Promise<string> {
  try {
    return await getVersion();
  } catch {
    return "dev"; // outside Tauri
  }
}

/** Share diagnostics, refreshed every 2 s, with a one-click copy. Same modal behavior as ShareDialog. */
export function DiagnosticsPanel({ role, person, getReport, getLog, onClose }: DiagnosticsPanelProps) {
  const [text, setText] = useState("");
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLPreElement>(null);
  const source = useRef({ getReport, getLog });
  source.current = { getReport, getLog };
  useEscapeLayer(onClose);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    copyRef.current?.focus();
    const onFocusIn = (e: FocusEvent) => {
      if (dialogRef.current && !dialogRef.current.contains(e.target as Node)) copyRef.current?.focus();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    let prev: RTCStatsReport | null = null;
    let version = "dev";
    const tick = async () => {
      const report = (await source.current.getReport().catch(() => null)) ?? (new Map() as unknown as RTCStatsReport);
      if (!alive) return;
      const body = formatShareStats(role, report, prev, source.current.getLog());
      prev = report;
      const head = shareStatsHeader({ version, userAgent: navigator.userAgent, now: new Date(), person });
      setText(`${head}\n${body}`);
    };
    void appVersion().then((v) => {
      version = v;
      void tick();
    });
    const id = setInterval(() => void tick(), REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [role, person]);

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(null), copied === "ok" ? 2000 : 6000);
    return () => clearTimeout(id);
  }, [copied]);

  const selectAll = () => {
    const el = textRef.current;
    if (el) window.getSelection()?.selectAllChildren(el);
  };

  const doCopy = () => {
    navigator.clipboard.writeText(text).then(
      () => setCopied("ok"),
      () => {
        setCopied("failed");
        selectAll();
      },
    );
  };

  return (
    <div
      className="scrim"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="dialog diag-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="diag-title"
        onKeyDown={(e) => {
          if (dialogRef.current) trapTab(dialogRef.current, e);
        }}
      >
        <header>
          <h2 id="diag-title">{copy.diagnostics.title}</h2>
        </header>
        <section>
          <pre ref={textRef} className="diag-text" tabIndex={0} onFocus={selectAll} aria-label={copy.diagnostics.title}>
            {text}
          </pre>
        </section>
        <div className="dialog-actions">
          <span className="diag-copied" role="status">
            {copied === "ok" ? copy.diagnostics.copied : copied === "failed" ? copy.diagnostics.copyFailed : ""}
          </span>
          <button ref={copyRef} type="button" className="btn" onClick={doCopy}>
            {copy.diagnostics.copy}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {copy.settings.close}
          </button>
        </div>
      </div>
    </div>
  );
}
