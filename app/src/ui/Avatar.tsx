import { useState } from "react";
import { avatarColor, initials } from "./shell-model";
import type { ShownState } from "./people-model";

export type AvatarSize = "sm" | "md" | "xl";

/**
 * Circle with the profile photo, or the initials. `speaking` only adds the class: the --speak ring (a shape, not only a color)
 * is drawn by `.person` (sidebar) and `.avatar-xl` (perch) in shell.css.
 */
export function Avatar({
  id,
  name,
  size = "md",
  speaking = false,
  status,
  photo,
}: {
  id: number;
  name: string;
  size?: AvatarSize;
  speaking?: boolean;
  /** Online-presence mark (bottom-right); the parent sets `--st-cut` where its background is not --panel. */
  status?: ShownState;
  /** Profile photo URL; the initials show when there is none or it fails to load. */
  photo?: string | null;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const showPhoto = !!photo && failed !== photo;
  return (
    <span
      className={`avatar avatar-${size}${speaking ? " speaking" : ""}`}
      style={{ background: avatarColor(id) }}
      aria-hidden="true"
    >
      {showPhoto ? <img src={photo} alt="" draggable={false} onError={() => setFailed(photo)} /> : initials(name)}
      {status && <i className={`st st-${status}`} />}
    </span>
  );
}
