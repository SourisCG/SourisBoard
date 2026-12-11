import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@/shared/lib/tauri";

const DEFAULT_TIMEOUT_MS = 4000;

type CloseGuardFailure = "saveFailed" | "timeout" | "closeFailed";
type FlushOutcome = "saved" | "failed" | "timeout";

export interface CloseGuardError {
  reason: CloseGuardFailure;
  errorKey: string | null;
}

export interface CloseGuardOptions {
  hasUnsavedWork: () => boolean;
  flush: () => Promise<boolean>;
  getErrorKey?: () => string | null;
  timeoutMs?: number;
}

export interface CloseGuardController {
  error: CloseGuardError | null;
  retrying: boolean;
  retry: () => void;
  closeWithoutSaving: () => void;
  dismiss: () => void;
}

function flushWithTimeout(
  flush: () => Promise<boolean>,
  timeoutMs: number,
): Promise<FlushOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome: FlushOutcome) => {
      if (settled) {
        return;
      }
      settled = true;
      window.clearTimeout(timer);
      resolve(outcome);
    };
    const timer = window.setTimeout(() => finish("timeout"), timeoutMs);

    void Promise.resolve()
      .then(flush)
      .then((saved) => finish(saved ? "saved" : "failed"))
      .catch(() => finish("failed"));
  });
}

export function useCloseGuard({
  hasUnsavedWork,
  flush,
  getErrorKey,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}: CloseGuardOptions): CloseGuardController {
  const optionsRef = useRef({
    hasUnsavedWork,
    flush,
    getErrorKey,
    timeoutMs,
  });
  const unlistenRef = useRef<(() => void | Promise<void>) | null>(null);
  const closingRef = useRef(false);
  const [error, setError] = useState<CloseGuardError | null>(null);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    optionsRef.current = { hasUnsavedWork, flush, getErrorKey, timeoutMs };
  }, [hasUnsavedWork, flush, getErrorKey, timeoutMs]);

  const forceClose = useCallback(async (): Promise<boolean> => {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const win = getCurrentWindow();
      try {
        await win.destroy();
        return true;
      } catch {
        const unlisten = unlistenRef.current;
        unlistenRef.current = null;
        await Promise.resolve(unlisten?.()).catch(() => undefined);
        await win.close();
        return true;
      }
    } catch {
      return false;
    }
  }, []);

  const attemptClose = useCallback(
    async (isRetry: boolean) => {
      if (closingRef.current) {
        return;
      }
      closingRef.current = true;
      if (isRetry) {
        setRetrying(true);
      }
      try {
        const current = optionsRef.current;
        if (!current.hasUnsavedWork()) {
          setError(null);
          const closed = await forceClose();
          if (!closed) {
            setError({ reason: "closeFailed", errorKey: null });
          }
          return;
        }

        const outcome = await flushWithTimeout(current.flush, current.timeoutMs);
        if (outcome === "saved") {
          setError(null);
          const closed = await forceClose();
          if (!closed) {
            setError({ reason: "closeFailed", errorKey: null });
          }
          return;
        }

        setError({
          reason: outcome === "timeout" ? "timeout" : "saveFailed",
          errorKey: current.getErrorKey?.() ?? null,
        });
      } finally {
        closingRef.current = false;
        if (isRetry) {
          setRetrying(false);
        }
      }
    },
    [forceClose],
  );

  useEffect(() => {
    if (!isTauri) {
      return;
    }

    let disposed = false;
    let unlisten: (() => void) | undefined;

    void (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        if (disposed) {
          return;
        }
        const stop = await getCurrentWindow().onCloseRequested((event) => {
          event.preventDefault();
          void attemptClose(false);
        });
        if (disposed) {
          stop();
          return;
        }
        unlisten = stop;
        unlistenRef.current = stop;
      } catch {
        return;
      }
    })();

    return () => {
      disposed = true;
      unlisten?.();
      if (unlistenRef.current === unlisten) {
        unlistenRef.current = null;
      }
    };
  }, [attemptClose]);

  const retry = useCallback(() => {
    void attemptClose(true);
  }, [attemptClose]);

  const closeWithoutSaving = useCallback(() => {
    setError(null);
    void forceClose().then((closed) => {
      if (!closed) {
        setError({ reason: "closeFailed", errorKey: null });
      }
    });
  }, [forceClose]);

  const dismiss = useCallback(() => {
    setError(null);
  }, []);

  return { error, retrying, retry, closeWithoutSaving, dismiss };
}
