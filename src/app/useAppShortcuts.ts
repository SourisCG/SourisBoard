import { useEffect } from "react";
import { hasOpenDialog } from "@/shared/documents/documents";
import type { SidebarSection } from "@/shared/layout/Sidebar";

const SECTION_BY_DIGIT: Record<string, SidebarSection> = {
  "1": "notes",
  "2": "drawings",
  "3": "canvases",
  "4": "graph",
  "5": "favorites",
  "6": "drive",
};

export interface UseAppShortcutsOptions {
  hasActiveVault: boolean;
  section: SidebarSection;
  onToggleSidebar: () => void;
  onOpenSettings: () => void;
  onToggleListPanel: () => void;
  onNavigate: (section: SidebarSection) => void;
}

export function useAppShortcuts({
  hasActiveVault,
  section,
  onToggleSidebar,
  onOpenSettings,
  onToggleListPanel,
  onNavigate,
}: UseAppShortcutsOptions): void {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) {
        return;
      }
      if (!event.shiftKey && (event.key === "\\" || event.code === "Backslash")) {
        event.preventDefault();
        onToggleSidebar();
        return;
      }
      if (hasOpenDialog()) {
        return;
      }
      if (!event.shiftKey && event.key === ",") {
        event.preventDefault();
        onOpenSettings();
        return;
      }
      if (!hasActiveVault) {
        return;
      }
      if (event.shiftKey && event.key.toLowerCase() === "e") {
        event.preventDefault();
        onToggleListPanel();
        return;
      }
      if (!event.shiftKey && event.key in SECTION_BY_DIGIT) {
        const targetSection = SECTION_BY_DIGIT[event.key];
        if (targetSection) {
          event.preventDefault();
          onNavigate(targetSection);
        }
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [
    hasActiveVault,
    onNavigate,
    onOpenSettings,
    onToggleListPanel,
    onToggleSidebar,
    section,
  ]);
}
