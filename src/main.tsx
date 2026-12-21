import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import "./styles/affect-tokens.css";
import "./styles/app.css";
import "./styles/tools.css";

const App = lazy(() => import("./App").then((m) => ({ default: m.App })));
const DetachedNoteWindow = lazy(() =>
  import("./components/Notes/DetachedNoteWindow").then((m) => ({ default: m.DetachedNoteWindow })),
);

const injectedNote = (window as { __RBOX_NOTE_PATH__?: string }).__RBOX_NOTE_PATH__;
const queryNote = new URLSearchParams(window.location.search).get("note");
const detachedNotePath = injectedNote || queryNote || null;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Suspense fallback={null}>
      {detachedNotePath ? <DetachedNoteWindow notePath={detachedNotePath} /> : <App />}
    </Suspense>
  </React.StrictMode>,
);
