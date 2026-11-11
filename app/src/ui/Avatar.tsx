import { avatarColor, initials } from "./shell-model";

export type AvatarSize = "sm" | "md" | "xl";

/**
 * Circle with initials. `speaking` only adds the class: the --speak ring (a shape, not only a color)
 * is drawn by `.person` (sidebar) and `.avatar-xl` (perch) in shell.css.
 */
export function Avatar({
  id,
  name,
  size = "md",
  speaking = false,
}: {
  id: number;
  name: string;
  size?: AvatarSize;
  speaking?: boolean;
}) {
  return (
    <span
      className={`avatar avatar-${size}${speaking ? " speaking" : ""}`}
      style={{ background: avatarColor(id) }}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}
