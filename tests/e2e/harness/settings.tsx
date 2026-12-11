import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "@/i18n";
import "@/styles/global.css";
import { SettingsDialog } from "@/shared/layout/SettingsDialog";
import { TooltipProvider } from "@/shared/ui/Tooltip";
import { useTheme } from "@/shared/lib/theme";

/**
 * The web build has no active vault, so onboarding cannot reach the settings
 * dialog. This harness mounts the real SettingsDialog with the real theme and
 * i18n providers instead of adding a production-only test hook to App.tsx.
 */
export function SettingsHarness() {
  const { preference, setPreference } = useTheme();
  const [open, setOpen] = useState(true);

  return (
    <TooltipProvider>
      <main
        style={{
          minHeight: "100vh",
          padding: "24px",
          background: "var(--bg-app)",
        }}
      >
        <button type="button" onClick={() => setOpen(true)}>
          Reopen settings
        </button>
        <SettingsDialog
          open={open}
          onOpenChange={setOpen}
          theme={preference}
          onThemeChange={setPreference}
        />
      </main>
    </TooltipProvider>
  );
}

const root = document.getElementById("root");
if (!root) {
  throw new Error("Root element not found");
}

createRoot(root).render(
  <StrictMode>
    <SettingsHarness />
  </StrictMode>,
);
