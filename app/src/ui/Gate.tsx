import type { ReactNode } from "react";
import { copy } from "../copy";
import { Logo } from "./Logo";

/** The frame of the screens outside the shell: login and update required. */
export function Gate({ children }: { children: ReactNode }) {
  return (
    <main className="gate">
      <div className="stars" />
      <div className="gate-col">
        <div className="gate-mast">
          <Logo variant="tile" size={76} />
          <h1>{copy.appName}</h1>
          <p>{copy.login.tagline}</p>
        </div>
        <div className="gate-card">{children}</div>
      </div>
    </main>
  );
}
