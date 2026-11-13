import { copy } from "../copy";
import type { LaunchPhase } from "../update/launch";
import { Gate } from "./Gate";

/** The launch screen, before login or the app: the update check, then the install when there is one. */
export function UpdateGate({ phase }: { phase: LaunchPhase }) {
  return (
    <Gate>
      <p className="gate-text" role="status">
        {phase.kind === "checking" ? copy.update.checking : copy.update.updating(phase.version)}
      </p>
    </Gate>
  );
}
