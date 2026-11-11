import type { ReactNode } from "react";
import { Icon } from "./icons";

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
  const danger = tone === "danger";
  return (
    <div role={danger ? "alert" : "status"} className={danger ? "banner" : "banner info"}>
      <Icon name={danger ? "alert" : "info"} />
      <span>{text}</span>
      {action && <span className="banner-action">{action}</span>}
    </div>
  );
}
