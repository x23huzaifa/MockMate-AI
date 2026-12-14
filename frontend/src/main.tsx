/**
 * Browser entry point: starts React, wraps the app in the router and the
 * light/dark theme, and draws it into <div id="root"> in index.html.
 */
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { ThemeProvider } from "./pages/theme";
import "./responsive.css";
import "./site.css";
import "./pages/LiveInterview.css";
import "./brand.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("[client] Missing <div id=\"root\"> in index.html");
}

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <ThemeProvider>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ThemeProvider>
  </React.StrictMode>
);
