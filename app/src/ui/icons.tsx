// The set includes drawings derived from Feather (MIT) and Lucide (ISC): see design/README.md, "Third-party drawings".
import { useId, type ReactNode } from "react";

export type IconName =
  | "mic"
  | "micOff"
  | "head"
  | "headOff"
  | "screen"
  | "leave"
  | "noise"
  | "gear"
  | "speaker"
  | "plus"
  | "shield"
  | "pip"
  | "chart"
  | "expand"
  | "collapse"
  | "close"
  | "volume"
  | "swap"
  | "stop"
  | "chev"
  | "user"
  | "info"
  | "alert"
  | "chat"
  | "edit"
  | "trash"
  | "hash"
  | "at"
  | "bell"
  | "bellOff"
  | "more"
  | "check"
  | "people"
  | "eye"
  | "winMin"
  | "winMax"
  | "winRestore";

/** Icons that need per-instance ids (SVG masks) are functions of a unique id. */
const paths: Record<Exclude<IconName, "headOff">, ReactNode> = {
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </>
  ),
  micOff: (
    <path d="M9 9v2a3 3 0 0 0 5.1 2.1M15 10V6a3 3 0 0 0-5.7-1.3M5 11a7 7 0 0 0 11.5 5.4M19 11a7 7 0 0 1-.6 2.8M12 18v3M3 3l18 18" />
  ),
  head: (
    <>
      <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
      <rect x="3" y="14" width="4" height="6" rx="1.5" />
      <rect x="17" y="14" width="4" height="6" rx="1.5" />
    </>
  ),
  screen: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </>
  ),
  // Drawn for the app: sound bars (noise suppression).
  noise: <path d="M3 12h1M7 8.5v7M11 5v14M15 8v8M19 10.5v3" />,
  leave: <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 8l-4 4 4 4M6 12h10" />,
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
  ),
  speaker: <path d="M11 5 6 9H3v6h3l5 4z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  shield: <path d="M12 3l7 3v5c0 4.6-3 8.2-7 10-4-1.8-7-5.4-7-10V6zM9 12l2 2 4-4.5" />,
  pip: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <rect x="12" y="11" width="6.5" height="5.5" rx="1" />
    </>
  ),
  chart: <path d="M5 20V11M12 20V4M19 20v-6" />,
  expand: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  collapse: <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  volume: <path d="M4 9v6h3l5 4V5L7 9zM16 9a4 4 0 0 1 0 6" />,
  swap: <path d="M4 8h13l-3-3M20 16H7l3 3" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  chev: <path d="M6 9l6 6 6-6" />,
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20a8 8 0 0 1 16 0" />
    </>
  ),
  // Feather "users" (MIT).
  people: (
    <>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  // Feather "eye" (MIT).
  eye: (
    <>
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11.5v4.5M12 8v.01" />
    </>
  ),
  alert: <path d="M12 4 3 20h18zM12 10.5v4M12 17v.01" />,
  chat: <path d="M4 5h16v11H9l-5 4z" />,
  edit: <path d="M4 20l1.2-4.6L15.6 5a2.1 2.1 0 0 1 3 3L8.2 18.4zM13.5 7l3.5 3.5" />,
  trash: <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.5 11v5M13.5 11v5" />,
  hash: <path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16" />,
  // Feather's `at-sign`, scaled (radius 3.6): the chat messages sketch's drawing.
  at: (
    <>
      <circle cx="12" cy="12" r="3.6" />
      <path d="M15.6 9v4.4a2.4 2.4 0 0 0 4.8 0V12a8.4 8.4 0 1 0-3.3 6.7" />
    </>
  ),
  // Feather's `bell`: "Reativar" in a row's menu.
  bell: <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" />,
  // The crossed bell of a muted row and of "Silenciar": the chat messages sketch's own drawing (not Feather's).
  bellOff: <path d="M8.5 5.2A6 6 0 0 1 18 10v4l1.5 2.5M6 9.5V14l-1.5 2.5h10M10 20h4M3 3l18 18" />,
  // Feather's `more-horizontal`: a row's menu button.
  more: (
    <>
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
      <circle cx="5" cy="12" r="1" />
    </>
  ),
  // A plain tick, drawn for the app: the checked item of a menu.
  check: <path d="M5 12.5l4.5 4.5L19 7" />,
  // Window controls: drawn for the app, shown at 12 px.
  winMin: <path d="M5 12h14" />,
  winMax: <path d="M8 5h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z" />,
  winRestore: (
    <>
      <path d="M7.5 9h5a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-2.5 2.5h-5A2.5 2.5 0 0 1 5 16.5v-5A2.5 2.5 0 0 1 7.5 9z" />
      <path d="M9 5h7a3 3 0 0 1 3 3v7" />
    </>
  ),
};

function headOff(maskId: string): ReactNode {
  return (
    <>
      <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <rect width="24" height="24" fill="#fff" />
        <path d="M3 3l18 18" stroke="#000" strokeWidth="5.2" />
      </mask>
      <g mask={`url(#${maskId})`}>
        <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
        <rect x="3" y="14" width="4" height="6" rx="1.5" />
        <rect x="17" y="14" width="4" height="6" rx="1.5" />
      </g>
      <path d="M3 3l18 18" strokeWidth="2.6" />
    </>
  );
}

/** Stroke icon (24-unit grid). Decorative unless `label` is given. */
export function Icon({ name, size = 18, label }: { name: IconName; size?: number; label?: string }) {
  // useId may contain characters that are not valid inside url(#...).
  const maskId = `head-off-cut-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {label && <title>{label}</title>}
      {name === "headOff" ? headOff(maskId) : paths[name]}
    </svg>
  );
}
