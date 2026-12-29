/** The web app at app.churchslides.app: planning and the library, no presenting. */
// Before the first paint, and the same choice as the website and the help.
import "../site/theme.js";
import React from "react";
import ReactDOM from "react-dom/client";

import { WebApp } from "@/web/App";
import { startWebErrorReports } from "@/lib/webErrorReports";
import "@fontsource-variable/instrument-sans/wght.css";
import "@/styles/globals.css";
import "./web.css";

startWebErrorReports();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <WebApp />
  </React.StrictMode>,
);
