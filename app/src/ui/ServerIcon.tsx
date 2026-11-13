import { useState, type ReactNode } from "react";

/** The icon image shows when there is a URL and it is not the one that failed to load. */
export function iconShown(src: string | null | undefined, failed: string | null): src is string {
  return !!src && failed !== src;
}

/**
 * The server's icon, or `fallback` (the Logo tile) when there is none or the file fails to load. The failure is keyed by
 * URL, so a new icon is tried again, like `Avatar`'s photo.
 */
export function ServerIcon({
  src,
  className,
  fallback,
}: {
  src: string | null | undefined;
  className: string;
  fallback: ReactNode;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  return iconShown(src, failed) ? (
    <img className={className} alt="" src={src} onError={() => setFailed(src)} />
  ) : (
    <>{fallback}</>
  );
}
