import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./theme/tokens.css";
import "./theme/base.css";
import { App } from "./App";
import { ShareProbe } from "./dev/ShareProbe";

createRoot(document.getElementById("root")!).render(
  <StrictMode>{import.meta.env.VITE_SHARE_PROBE === "1" ? <ShareProbe /> : <App />}</StrictMode>,
);
