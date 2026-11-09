import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./theme/tokens.css";
import "./theme/base.css";
import { App } from "./App";

// Dev-only C1 page; the static env check lets a normal build drop the chunk.
const Root =
  import.meta.env.VITE_CALL_CHECK === "1"
    ? lazy(() => import("./dev/CallCheck").then((m) => ({ default: m.CallCheck })))
    : App;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Suspense fallback={null}>
      <Root />
    </Suspense>
  </StrictMode>,
);
