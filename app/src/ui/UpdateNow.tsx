// The update part of the update-required screen (app outdated): the update notice, so a version whose
// download failed still offers "Baixar o instalador", then "Atualizar agora", which checks and installs
// when there is an offer (no call here).
import { useState, useSyncExternalStore, type ReactElement } from "react";
import { copy } from "../copy";
import type { UpdateController } from "../update/controller";
import { afterCheck, checkLine, type CheckUi } from "./update-model";
import { UpdateNotice } from "./UpdateNotice";

export function UpdateNow({ update }: { update: UpdateController }): ReactElement | null {
  // The third argument only serves the static-markup tests (there is no server rendering).
  const info = useSyncExternalStore(update.subscribe, update.get, update.get);
  const [ui, setUi] = useState<CheckUi>("idle");
  if (!info.enabled) return null;
  const line = checkLine(ui, "required");
  return (
    <>
      <UpdateNotice update={update} inCall={false} />
      <div className="gate-actions">
        <button
          type="button"
          className="btn btn-primary"
          // While an install starts, a second press would only check again.
          disabled={ui === "searching" || info.installing}
          onClick={() => {
            setUi("searching");
            void update.checkNow().then((r) => {
              if (r === "offer") update.dispatch({ type: "install", inCall: false });
              setUi(afterCheck(r, "required"));
            });
          }}
        >
          {copy.update.now}
        </button>
      </div>
      {line && (
        <p className="hint" role="status">
          {line}
        </p>
      )}
    </>
  );
}
