import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { ErrorBoundary } from "@/Components/ErrorBoundary";
import "@/Lib/I18n";
import { applyTheme } from "@/Lib/Theme";
import "./index.css";

// Resolve light/dark before the first paint so the shell never flashes the wrong theme.
applyTheme();

const root = document.getElementById("root");
if (root == null) throw new Error("index.html has no #root element");

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      {/* Last resort: the shell catches a page's failure itself (Layout). */}
      <ErrorBoundary className="m-6 max-w-2xl">
        <App />
      </ErrorBoundary>
    </BrowserRouter>
  </StrictMode>,
);
