// The update notice while the app is open (spec "Updater", "While open"): on the stage and on the login
// screen. "Reiniciar e atualizar" in a call asks first ("Atualizar agora"); "Depois" hides it until the next
// check finds the version again.
import { useSyncExternalStore, type ReactElement } from "react";
import { openUrl } from "../chat/open-url";
import { copy } from "../copy";
import type { UpdateController } from "../update/controller";
import { noticeView } from "../update/notice";
import { Banner } from "./Banner";

/** Where "Baixar o instalador" goes after an install that did not happen. */
export const RELEASES_URL = "https://github.com/jpst-dev/nightjar-releases/releases/latest";

export function UpdateNotice({
  update,
  inCall,
}: {
  update: UpdateController;
  inCall: boolean;
}): ReactElement | null {
  // The third argument only serves the static-markup tests (there is no server rendering).
  const info = useSyncExternalStore(update.subscribe, update.get, update.get);
  const view = noticeView(info.notice);
  if (view === null) return null;
  const later = (
    <button type="button" className="btn" onClick={() => update.dispatch({ type: "later" })}>
      {copy.update.later}
    </button>
  );
  if (view.kind === "confirm") {
    return (
      <Banner
        tone="info"
        text={view.text}
        action={
          <>
            <button type="button" className="btn btn-primary" onClick={() => update.dispatch({ type: "confirm" })}>
              {copy.update.now}
            </button>
            {later}
          </>
        }
      />
    );
  }
  return (
    <Banner
      tone="info"
      text={view.text}
      action={
        <>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => update.dispatch({ type: "install", inCall })}
          >
            {copy.update.restart}
          </button>
          {later}
          {view.download && (
            <button type="button" className="btn" onClick={() => void openUrl(RELEASES_URL)}>
              {copy.update.download}
            </button>
          )}
        </>
      }
    />
  );
}
