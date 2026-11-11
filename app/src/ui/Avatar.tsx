import { avatarColor, initials } from "./shell-model";

export type AvatarSize = "sm" | "md" | "lg" | "xl";

/** Circle with initials; `speaking` draws the --speak halo (a shape, not only a color). */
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
