import { useId, useRef, type RefObject } from "react";
import type { User } from "@api/index";
import { copy } from "../copy";
import { shownName } from "../state/people";
import { Avatar } from "./Avatar";
import { Icon } from "./icons";
import type { ShownState } from "./people-model";
import type { PersonAnchor } from "./person-menu-model";
import { popRootHandlers, usePersonPop } from "./PersonMenu";

type ProfileCardProps = {
  person: User;
  photo: string | null;
  shown: ShownState;
  onClose(): void;
};

/**
 * "Perfil" from the person menu: a small read-only card in the menu's place (the photo large, the shown name, `@login`,
 * the online status). Escape, the X or a click outside close it. `onClose` must be stable.
 */
export function ProfileCard(p: ProfileCardProps & { anchor: PersonAnchor }) {
  const ref = useRef<HTMLDivElement>(null);
  usePersonPop(ref, p.anchor, p.onClose);
  const nameId = useId();
  return <ProfileCardView {...p} nameId={nameId} rootRef={ref} />;
}

/** The card itself, without its layer's hooks (the tests read its handlers). */
export function ProfileCardView(p: ProfileCardProps & { nameId: string; rootRef?: RefObject<HTMLDivElement | null> }) {
  const name = shownName(p.person);
  return (
    <div
      ref={p.rootRef}
      className="person-pop profile-card"
      role="dialog"
      aria-labelledby={p.nameId}
      {...popRootHandlers}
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
      <h3 id={p.nameId} className="profile-card-name">
        {name}
      </h3>
      <span className="profile-card-login">@{p.person.username}</span>
      <span className="profile-card-status">{copy.status[p.shown]}</span>
    </div>
  );
}
