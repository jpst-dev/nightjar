import { useId } from "react";

const MOON = "#f2d892";
const NIGHT = "#0b0e1c";
const BRANCH = "#303861";
const BIRD =
  "M13.4 37.5 16.4 36C17.2 32.6 20 30.3 23.8 30.1 26.4 30 28.8 30.5 30.8 31.3 33.6 31 37 31.6 40.4 33 43.6 34.3 46.4 36 48.8 37.9L47.8 39C50.6 39.4 53.4 40.1 56 41.1L55.4 42.4H18.4C16.8 41.2 15.9 39.9 15.8 38.6Z";

function TileBackground({ id }: { id: string }) {
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1f2648" />
          <stop offset="1" stopColor={NIGHT} />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill={`url(#${id})`} />
    </>
  );
}

/** 20–40 px: bigger moon and bird, level branch, no inner lines. */
function SmallDrawing({ clipId }: { clipId: string }) {
  return (
    <>
      <circle cx="32" cy="31" r="26" fill={MOON} />
      <path d="M-4 45.5H68" stroke={BRANCH} strokeWidth="6" strokeLinecap="round" />
      <clipPath id={clipId}>
        <circle cx="32" cy="31" r="26" />
      </clipPath>
      <g clipPath={`url(#${clipId})`}>
        <path d="M-4 45.5H68" stroke={NIGHT} strokeWidth="6" />
        <g transform="translate(33.85 43.4) scale(1.12) translate(-34.7 -42.4)">
          <path d={BIRD} fill={NIGHT} />
          <circle cx="21.6" cy="34.6" r="2.7" fill={MOON} />
        </g>
      </g>
    </>
  );
}

/** 64 px and up. The symbol's branch stops inside the viewBox; the tile's runs off it. */
function LargeDrawing({ clipId, branch }: { clipId: string; branch: string }) {
  return (
    <>
      <circle cx="32" cy="30.5" r="22" fill={MOON} />
      <g transform="rotate(4 32 42)" stroke={BRANCH} strokeLinecap="round" fill="none">
        <path d={branch} strokeWidth="4.4" />
        <path d="M53 41.6 57.6 36.4" strokeWidth="2.2" />
      </g>
      <clipPath id={clipId}>
        <circle cx="32" cy="30.5" r="22" />
      </clipPath>
      <g clipPath={`url(#${clipId})`}>
        <g transform="rotate(4 32 42)">
          <path d="M-6 43.2H70" stroke={NIGHT} strokeWidth="4.4" />
          <path d={BIRD} fill={NIGHT} />
          <circle cx="21.6" cy="34.7" r="2.3" fill={MOON} />
          <path d="M27.5 36.4C33.5 35.6 40.5 36.8 47 39.5" stroke={MOON} strokeWidth=".9" fill="none" opacity=".5" />
          <g fill={MOON} opacity=".5">
            <ellipse cx="34" cy="33.5" rx="1.3" ry=".5" transform="rotate(14 34 33.5)" />
            <ellipse cx="38.4" cy="34.7" rx="1.3" ry=".5" transform="rotate(22 38.4 34.7)" />
            <ellipse cx="42.6" cy="36.4" rx="1.3" ry=".5" transform="rotate(30 42.6 36.4)" />
          </g>
        </g>
      </g>
    </>
  );
}

/** The Poleiro logo (design/poleiro/crepusculo). Decorative. */
export function Logo({ variant, size }: { variant: "tile" | "symbol"; size: number }) {
  // useId may contain characters that are not valid inside url(#...).
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const clipId = `logo-moon-${uid}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      {variant === "tile" && <TileBackground id={`logo-sky-${uid}`} />}
      {variant === "symbol" ? (
        <LargeDrawing clipId={clipId} branch="M4 43.2H60" />
      ) : size <= 40 ? (
        <SmallDrawing clipId={clipId} />
      ) : (
        <LargeDrawing clipId={clipId} branch="M-6 43.2H70" />
      )}
    </svg>
  );
}
