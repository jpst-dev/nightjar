import type { CSSProperties, ReactNode } from "react";

const base: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 8,
  padding: "10px 12px",
  borderRadius: "var(--radius-sm)",
  color: "var(--text)",
  lineHeight: 1.4,
};

const tones = {
  danger: {
    color: "var(--danger)",
    style: {
      ...base,
      border: "1px solid var(--danger)",
      background: "color-mix(in srgb, var(--danger) 16%, var(--panel))",
    },
  },
  info: {
    color: "var(--accent)",
    style: {
      ...base,
      border: "1px solid var(--line)",
      background: "var(--raised)",
    },
  },
} satisfies Record<string, { color: string; style: CSSProperties }>;

/** Message with an icon plus text, never color alone. Danger is an alert, info a status. */
export function Banner({
  text,
  tone = "danger",
  action,
}: {
  text: string;
  tone?: "danger" | "info";
  /** A button after the text (e.g. "Reiniciar compartilhamento"). */
  action?: ReactNode;
}) {
  const t = tones[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} style={t.style}>
      <span aria-hidden="true" style={{ color: t.color, fontWeight: 700 }}>
        {tone === "danger" ? "!" : "i"}
      </span>
      <span>{text}</span>
      {action && <span className="banner-action">{action}</span>}
    </div>
  );
}
