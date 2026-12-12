import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter/index.css";
import "@fontsource/poppins/500.css";
import "@fontsource/poppins/600.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import "@xyflow/react/dist/style.css";
import "@/styles/global.css";
import "@/i18n";
import { TooltipProvider } from "@/shared/ui/Tooltip";
import { installCanvasFilterPolyfill } from "@/shared/lib/canvasFilterPolyfill";
import { applyTheme, getThemePreference } from "@/shared/lib/theme";
import { App } from "./app/App";

installCanvasFilterPolyfill();
applyTheme(getThemePreference());

const root = document.getElementById("root");
if (!root) {
  throw new Error("Root element not found");
}

createRoot(root).render(
  <StrictMode>
    <TooltipProvider>
      <App />
    </TooltipProvider>
  </StrictMode>,
);
