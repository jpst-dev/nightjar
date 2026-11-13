import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import type { ServerMessage } from "@api/index";
import { APP_API_VERSION, decideStartup, versionScreenText } from "./boot";
import { copy } from "./copy";
import { Api } from "./lib/api";
import { nativeWindowControls } from "./lib/window-controls";
import { installTray, setCloseToTray } from "./lib/tray";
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

type Screen =
  | { name: "login"; notice: string | null }
  | { name: "main"; session: Session; username: string | null }
  | { name: "update-required"; text: string; session: Session; username: string | null };

function initialScreen(): Screen {
  const d = decideStartup(loadSession(storage), false);
  return d.screen === "main"
    ? { name: "main", session: d.session, username: null }
    : { name: "login", notice: d.notice };
}

export function App() {
  const [screen, setScreen] = useState<Screen>(initialScreen);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const session = screen.name === "main" ? screen.session : null;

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

  // The live connection, so the Shell can report idle without owning it.
  const wsRef = useRef<ReturnType<typeof connectEvents> | null>(null);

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
          session,
          username: cur.name === "main" ? cur.username : null,
        }));
      },
      onStatus: setStatus,
    });
    wsRef.current = ws;
    return () => {
      if (wsRef.current === ws) wsRef.current = null;
      ws.close();
    };
  }, [session, onUnauthorized]);

  let content: ReactElement;
  if (screen.name === "update-required") {
    content = (
      <Gate>
        <p className="gate-text">{screen.text}</p>
        <div className="gate-actions">
          <button
            type="button"
            className="btn btn-primary"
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
        onIdle={(idle) => wsRef.current?.setIdle(idle)}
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
      <TitleBar wide={screen.name !== "main"} controls={windowControls} />
    </>
  );
}
