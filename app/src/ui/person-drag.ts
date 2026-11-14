// Dragging a person to another voice room (spec "Move"). Pure: the Sidebar keeps what is dragged in Shell's state
// (`dragover` can read only a drag's types, never its data) and `PERSON_MIME` marks the drag, so a file drag is
// never taken for a person drag and a person drag is never taken for a file drag.

export const PERSON_MIME = "application/x-nightjar-person";

/** What is being dragged: the person and the room they are in. */
export type PersonDrag = { userId: number; fromChannel: number };

export const isPersonDrag = (types: readonly string[]): boolean => types.includes(PERSON_MIME);

/** The room a drop over `overChannel` moves the person to; null for their own room or no room. */
export function dropTarget(drag: PersonDrag, overChannel: number | null): number | null {
  return overChannel === null || overChannel === drag.fromChannel ? null : overChannel;
}
