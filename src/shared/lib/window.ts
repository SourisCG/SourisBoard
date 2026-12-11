import { useCallback, useEffect, useState } from "react";
import { isTauri } from "@/shared/lib/tauri";

interface WindowControls {
  maximized: boolean;
  minimize: () => void;
  toggleMaximize: () => void;
  close: () => void;
}

async function currentWindow() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

export function useWindowControls(): WindowControls {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri) {
      return;
    }
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void (async () => {
      const win = await currentWindow();
      if (disposed) {
        return;
      }
      setMaximized(await win.isMaximized());
      unlisten = await win.onResized(async () => {
        setMaximized(await win.isMaximized());
      });
    })();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const minimize = useCallback(() => {
    if (!isTauri) return;
    void currentWindow().then((win) => win.minimize());
  }, []);

  const toggleMaximize = useCallback(() => {
    if (!isTauri) return;
    void currentWindow().then((win) => win.toggleMaximize());
  }, []);

  const close = useCallback(() => {
    if (!isTauri) return;
    void currentWindow().then((win) => win.close());
  }, []);

  return { maximized, minimize, toggleMaximize, close };
}
