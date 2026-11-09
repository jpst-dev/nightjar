import type { CSSProperties } from "react";

const style: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 8,
  padding: "10px 12px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--danger)",
  background: "color-mix(in srgb, var(--danger) 16%, var(--panel))",
  color: "var(--text)",
  lineHeight: 1.4,
};

/** Danger-tinted message: an icon plus text, never color alone. */
export function Banner({ text }: { text: string }) {
  return (
    <div role="alert" style={style}>
      <span aria-hidden="true" style={{ color: "var(--danger)", fontWeight: 700 }}>
        !
      </span>
      <span>{text}</span>
    </div>
  );
}
