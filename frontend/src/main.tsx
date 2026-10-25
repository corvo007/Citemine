import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import "@/lib/i18n";
import { applyTheme } from "@/lib/theme";
import "./index.css";

// Resolve light/dark before the first paint so the shell never flashes the wrong theme.
applyTheme();

const root = document.getElementById("root");
if (root == null) throw new Error("index.html has no #root element");

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
