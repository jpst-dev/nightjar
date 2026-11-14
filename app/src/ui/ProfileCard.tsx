import { useId, useRef } from "react";
import type { User } from "@api/index";
import { copy } from "../copy";
import { shownName } from "../state/people";
import { Avatar } from "./Avatar";
import { Icon } from "./icons";
import { trapTab } from "./layers";
import type { ShownState } from "./people-model";
import type { PersonAnchor } from "./person-menu-model";
import { usePersonPop } from "./PersonMenu";

/**
 * "Perfil" from the person menu: a small read-only card in the menu's place (the photo large, the shown name, `@login`,
 * the online status). Escape, the X or a click outside close it. `onClose` must be stable.
 */
export function ProfileCard(p: {
  person: User;
  photo: string | null;
  shown: ShownState;
  anchor: PersonAnchor;
  onClose(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  usePersonPop(ref, p.anchor, p.onClose);
  const nameId = useId();
  const name = shownName(p.person);
  return (
    <div
      ref={ref}
      className="person-pop profile-card"
      role="dialog"
      aria-labelledby={nameId}
      onKeyDown={(e) => trapTab(e.currentTarget, e)}
    >
      <button
        type="button"
        className="btn icon-btn profile-card-x"
        title={copy.personMenu.closeProfile}
        aria-label={copy.personMenu.closeProfile}
        onClick={p.onClose}
      >
        <Icon name="close" size={16} />
      </button>
      <Avatar id={p.person.id} name={name} size="xl" status={p.shown} photo={p.photo} />
      <h3 id={nameId} className="profile-card-name">
        {name}
      </h3>
      <span className="profile-card-login">@{p.person.username}</span>
      <span className="profile-card-status">{copy.status[p.shown]}</span>
    </div>
  );
}
