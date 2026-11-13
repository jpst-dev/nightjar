import { useCallback, useEffect, useState, useSyncExternalStore, type ReactElement } from "react";
import { isTauri } from "@tauri-apps/api/core";
import type { ServerMessage } from "@api/index";
import { APP_API_VERSION, appIsOutdated, decideStartup, versionScreenText } from "./boot";
import { copy } from "./copy";
import { Api } from "./lib/api";
import { nativeWindowControls } from "./lib/window-controls";
import { installTray, runAfterLeave, setCloseToTray } from "./lib/tray";
import { connectEvents, type ConnectionStatus } from "./lib/ws";
import {
  clearSession,
  loadSession,
  loadSettings,
  saveSession,
  saveSettings,
  type Session,
} from "./settings/settings";
import { migrateToServerStorage } from "./settings/server-storage";
import { createStore } from "./state/store";
import { reduce, type ServerState } from "./state/reducer";
import { installDropGuard } from "./ui/file-drag";
import { Gate } from "./ui/Gate";
import { LoginScreen } from "./ui/LoginScreen";
import { Shell } from "./ui/Shell";
import { TitleBar } from "./ui/TitleBar";
import { UpdateGate } from "./ui/UpdateGate";
import { afterCheck, checkLine, type CheckUi } from "./ui/update-model";
import { UpdateNotice } from "./ui/UpdateNotice";
import { createUpdateController } from "./update/controller";
import { runLaunch, type LaunchPhase } from "./update/launch";
import { updateNative } from "./update/native";
import { loadTried, saveTried } from "./update/tried";

const storage = window.localStorage;
// Null outside Tauri (browser checks): the title bar then renders nothing.
const windowControls = nativeWindowControls();
// Before initialScreen() first reads the storage; runs on every start (it finishes over two).
migrateToServerStorage(storage);
const serverStore = createStore<ServerState | null>(null);
// Every server message, after the store has it (the Shell's chat follows them).
const serverListeners = new Set<(m: ServerMessage) => void>();
function onServerMessage(fn: (m: ServerMessage) => void): () => void {
  serverListeners.add(fn);
  return () => {
    serverListeners.delete(fn);
  };
}

const updater = updateNative();
// For the whole life of the page, like serverStore: the notice, "check now" and the 6 h check.
const updateController = createUpdateController({
  native: updater,
  saveTried: (t) => saveTried(storage, t),
  now: () => Date.now(),
  afterLeave: runAfterLeave,
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (h) => window.clearInterval(h as number),
});

// Once per page: StrictMode runs the effect twice in a dev build.
let launching: Promise<void> | null = null;

/** The launch's update check (and install), then the controller starts. Never rejects. */
function launchUpdates(onPhase: (p: LaunchPhase) => void): Promise<void> {
  launching ??= (async () => {
    if (!isTauri()) {
      // No launch screen outside Tauri. Only the dev fake is enabled there: check once so its notice shows.
      const { enabled, version } = await updater.status();
      updateController.start({ enabled, version, offer: null });
      if (enabled) void updateController.checkNow();
      return;
    }
    const r = await runLaunch({
      ...updater,
      loadTried: () => loadTried(storage),
      saveTried: (t) => saveTried(storage, t),
      now: () => Date.now(),
      onPhase,
      sleep: (ms) => new Promise<void>((resolve) => window.setTimeout(resolve, ms)),
    });
    updateController.start(r);
  })().catch((e: unknown) => console.warn("update: launch failed", e));
  return launching;
}

type Screen =
  | { name: "login"; notice: string | null }
  | { name: "main"; session: Session; username: string | null }
  | { name: "update-required"; text: string; appOutdated: boolean; session: Session; username: string | null };

function initialScreen(): Screen {
  const d = decideStartup(loadSession(storage), false);
  return d.screen === "main"
    ? { name: "main", session: d.session, username: null }
    : { name: "login", notice: d.notice };
}

/** "Atualizar agora" on the update-required screen: checks, and installs when there is an offer (no call here). */
function UpdateNow({ update }: { update: typeof updateController }): ReactElement | null {
  const info = useSyncExternalStore(update.subscribe, update.get, update.get);
  const [ui, setUi] = useState<CheckUi>("idle");
  if (!info.enabled) return null;
  const line = checkLine(ui, "required");
  return (
    <>
      <div className="gate-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={ui === "searching"}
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

export function App() {
  const [screen, setScreen] = useState<Screen>(initialScreen);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  // Inside Tauri the launch screen comes first; nothing connects before it is "done".
  const [launch, setLaunch] = useState<LaunchPhase | "done">(() => (isTauri() ? { kind: "checking" } : "done"));
  const session = launch === "done" && screen.name === "main" ? screen.session : null;

  useEffect(() => {
    void launchUpdates(setLaunch).then(() => setLaunch("done"));
  }, []);

  // The tray's quit works on every screen; the Shell sends later changes of the setting.
  useEffect(() => {
    setCloseToTray(loadSettings(storage).closeToTray);
    return installTray();
  }, []);

  // A drop the page did not take (any screen) never opens a file or follows a link in the webview.
  useEffect(() => installDropGuard(window), []);

  const toLogin = useCallback((notice: string | null) => {
    clearSession(storage);
    serverStore.set(null);
    setScreen({ name: "login", notice });
  }, []);

  const onUnauthorized = useCallback(() => {
    if (!session) return;
    const d = decideStartup(session, true);
    toLogin(d.screen === "login" ? d.notice : null);
  }, [session, toLogin]);

  useEffect(() => {
    if (!session) return;
    const ws = connectEvents({
      wsBase: session.serverUrl.replace(/^http/, "ws"),
      token: session.token,
      onMessage: (m) => {
        serverStore.set(reduce(serverStore.get(), m));
        for (const fn of [...serverListeners]) fn(m);
      },
      onUnauthorized,
      onVersionMismatch: (min, max) => {
        serverStore.set(null);
        setScreen((cur) => ({
          name: "update-required",
          text: versionScreenText(APP_API_VERSION, min, max),
          appOutdated: appIsOutdated(APP_API_VERSION, min, max),
          session,
          username: cur.name === "main" ? cur.username : null,
        }));
      },
      onStatus: setStatus,
    });
    return ws.close;
  }, [session, onUnauthorized]);

  let content: ReactElement;
  if (launch !== "done") {
    content = <UpdateGate phase={launch} />;
  } else if (screen.name === "update-required") {
    content = (
      <Gate>
        <p className="gate-text">{screen.text}</p>
        {screen.appOutdated && <UpdateNow update={updateController} />}
        <div className="gate-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              // Back to main: a new connection redoes the version check (hello).
              setStatus("connecting");
              setScreen({ name: "main", session: screen.session, username: screen.username });
            }}
          >
            {copy.update.retry}
          </button>
          <button type="button" className="btn" onClick={() => toLogin(null)}>
            {copy.update.logout}
          </button>
        </div>
      </Gate>
    );
  } else if (screen.name === "login") {
    content = (
      <LoginScreen
        initialServerUrl={loadSettings(storage).serverUrl}
        notice={screen.notice}
        top={<UpdateNotice update={updateController} inCall={false} />}
        onServerUrl={(url) => saveSettings(storage, { ...loadSettings(storage), serverUrl: url })}
        onLoggedIn={(s, username) => {
          saveSession(storage, s);
          setStatus("connecting");
          setScreen({ name: "main", session: s, username });
        }}
      />
    );
  } else {
    content = (
      <Shell
        key={screen.session.token}
        session={screen.session}
        username={screen.username}
        status={status}
        serverStore={serverStore}
        onServerMessage={onServerMessage}
        onUnauthorized={onUnauthorized}
        update={updateController}
        onLogout={() => {
          const api = new Api(screen.session.serverUrl, screen.session.token, () => {});
          // Local-first: leave immediately; the server call is best effort.
          toLogin(null);
          void api.post("/api/auth/logout").catch(() => {});
        }}
      />
    );
  }

  // Last in the DOM, so a tabbable strip would come at the end of the Tab order.
  return (
    <>
      {content}
      <TitleBar wide={launch !== "done" || screen.name !== "main"} controls={windowControls} />
    </>
  );
}
