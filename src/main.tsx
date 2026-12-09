import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { api } from "./api";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { TerminalWindow } from "./TerminalWindow";
import { taskIdFromWindowLabel } from "./terminalState";
import "./styles.css";

window.addEventListener("error", (event) => {
  api.logFromUi("error", event.message, `${event.filename}:${event.lineno}:${event.colno}`);
});

window.addEventListener("unhandledrejection", (event) => {
  api.logFromUi("error", `Unhandled rejection: ${String(event.reason)}`);
});

// A ticket's terminal opened in its own window carries the ticket in its label (terminal-<id>).
let terminalTaskId: string | null = null;
try { terminalTaskId = taskIdFromWindowLabel(getCurrentWindow().label); } catch { /* not running inside Tauri */ }

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {terminalTaskId ? <TerminalWindow taskId={terminalTaskId} /> : <App />}
  </React.StrictMode>
);
