// How the people of a call sit on the perch (pure; Perch.tsx only draws it).

export const PERCH = { slot: 124, gap: 40, pad: 40, tightGap: 18, tightPad: 12, popover: 260 } as const;

/** `rows`: people per branch, fuller first. */
export type PerchLayout = { gap: number; pad: number; rows: number[] };

type Spacing = { gap: number; pad: number };
const NORMAL: Spacing = { gap: PERCH.gap, pad: PERCH.pad };
const TIGHT: Spacing = { gap: PERCH.tightGap, pad: PERCH.tightPad };

function fits(count: number, { gap, pad }: Spacing, width: number): boolean {
  return count * PERCH.slot + (count - 1) * gap + 2 * pad <= width;
}

/** Nobody shrinks: the gap tightens first, then the people split over as few branches as fit. */
export function perchLayout(count: number, width: number): PerchLayout {
  if (count === 0) return { ...NORMAL, rows: [] };
  if (fits(count, NORMAL, width)) return { ...NORMAL, rows: [count] };
  if (fits(count, TIGHT, width)) return { ...TIGHT, rows: [count] };
  const perLine = Math.max(1, Math.floor((width - 2 * TIGHT.pad + TIGHT.gap) / (PERCH.slot + TIGHT.gap)));
  const branches = Math.ceil(count / perLine);
  const least = Math.floor(count / branches);
  const fuller = count % branches;
  const rows = Array.from({ length: branches }, (_, i) => least + (i < fuller ? 1 : 0));
  return { ...(fits(rows[0]!, NORMAL, width) ? NORMAL : TIGHT), rows };
}

export function perchRows<T>(people: T[], layout: PerchLayout): T[][] {
  let start = 0;
  return layout.rows.map((n) => people.slice(start, (start += n)));
}

/** Centre x of the `index`-th of `count` slots on a branch, from the perch's left edge (branches are centred). */
export function slotCentre(perchWidth: number, gap: number, count: number, index: number): number {
  const slots = count * PERCH.slot + (count - 1) * gap;
  return (perchWidth - slots) / 2 + index * (PERCH.slot + gap) + PERCH.slot / 2;
}

/** How far to move a popover centred on `centre` so all of it is inside the container; a left edge wins over a right one. */
export function popoverShift(centre: number, width: number, container: number): number {
  const left = centre - width / 2;
  return Math.max(0, Math.min(left, container - width)) - left;
}
