import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { api } from "./api";
import "./styles.css";

window.addEventListener("error", (event) => {
  api.logFromUi("error", event.message, `${event.filename}:${event.lineno}:${event.colno}`);
});

window.addEventListener("unhandledrejection", (event) => {
  api.logFromUi("error", `Unhandled rejection: ${String(event.reason)}`);
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
