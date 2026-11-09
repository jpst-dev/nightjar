import { useCallback, useEffect, useState } from "react";
import { APP_API_VERSION, decideStartup, versionScreenText } from "./boot";
import { copy } from "./copy";
import { Api } from "./lib/api";
import { connectEvents, type ConnectionStatus } from "./lib/ws";
import {
  clearSession,
  loadSession,
  loadSettings,
  saveSession,
  saveSettings,
  type Session,
} from "./settings/settings";
import { createStore, useStore } from "./state/store";
import { reduce, type ServerState } from "./state/reducer";
import { LoginScreen } from "./ui/LoginScreen";

const storage = window.localStorage;
const serverStore = createStore<ServerState | null>(null);

type Screen =
  | { name: "login"; notice: string | null }
  | { name: "main"; session: Session; username: string | null }
  | { name: "update-required"; text: string };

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

  const toLogin = useCallback((notice: string | null) => {
    clearSession(storage);
    serverStore.set(null);
    setScreen({ name: "login", notice });
  }, []);

  useEffect(() => {
    if (!session) return;
    const ws = connectEvents({
      wsBase: session.serverUrl.replace(/^http/, "ws"),
      token: session.token,
      onMessage: (m) => serverStore.set(reduce(serverStore.get(), m)),
      onUnauthorized: () => {
        const d = decideStartup(session, true);
        toLogin(d.screen === "login" ? d.notice : null);
      },
      onVersionMismatch: (min, max) => {
        serverStore.set(null);
        setScreen({ name: "update-required", text: versionScreenText(APP_API_VERSION, min, max) });
      },
      onStatus: setStatus,
    });
    return ws.close;
  }, [session, toLogin]);

  if (screen.name === "update-required") {
    return (
      <main style={{ padding: 24 }}>
        <h1>{copy.appName}</h1>
        <p>{screen.text}</p>
      </main>
    );
  }

  if (screen.name === "login") {
    return (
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
  }

  return (
    <Placeholder
      session={screen.session}
      username={screen.username}
      status={status}
      onLogout={() => {
        const api = new Api(screen.session.serverUrl, screen.session.token, () => {});
        // Local-first: leave immediately; the server call is best effort.
        toLogin(null);
        void api.post("/api/auth/logout").catch(() => {});
      }}
    />
  );
}

// Task 14 replaces this with the real shell.
function Placeholder(props: {
  session: Session;
  username: string | null;
  status: ConnectionStatus;
  onLogout(): void;
}) {
  const state = useStore(serverStore);
  const name = state?.me.username ?? props.username ?? `#${props.session.userId}`;
  return (
    <main style={{ padding: 24, display: "flex", flexDirection: "column", gap: 12 }}>
      <h1 style={{ margin: 0 }}>{copy.appName}</h1>
      <div>{copy.main.loggedAs(name)}</div>
      <div role="status" style={{ color: props.status === "online" ? "var(--ok)" : "var(--muted)" }}>
        {copy.main.status[props.status]}
      </div>
      <button type="button" onClick={props.onLogout} style={{ alignSelf: "flex-start" }}>
        {copy.main.logout}
      </button>
    </main>
  );
}
