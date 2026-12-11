import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, LoaderCircle } from "lucide-react";
import type { Crepe as CrepeInstance } from "@milkdown/crepe";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/classic.css";
import { Button } from "./Button";
import styles from "./NoteEditor.module.css";

type EditorStatus = "loading" | "ready" | "error";

export interface NoteEditorProps {
  defaultValue: string;
  label: string;
  onChange: (markdown: string) => void;
}

export function NoteEditor({ defaultValue, label, onChange }: NoteEditorProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const onChangeRef = useRef(onChange);
  const initialValueRef = useRef(defaultValue);
  const placeholderRef = useRef(t("notes.editorPlaceholder"));
  const labelRef = useRef(label);
  const [status, setStatus] = useState<EditorStatus>("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    placeholderRef.current = t("notes.editorPlaceholder");
  }, [t]);

  useEffect(() => {
    labelRef.current = label;
  }, [label]);

  useEffect(() => {
    let disposed = false;
    let created = false;
    let instance: CrepeInstance | null = null;

    setStatus("loading");

    void (async () => {
      try {
        const root = rootRef.current;
        if (!root) {
          return;
        }
        const { Crepe, CrepeFeature } = await import("@milkdown/crepe");
        if (disposed) {
          return;
        }

        const crepe = new Crepe({
          root,
          defaultValue: initialValueRef.current,
          features: {
            [CrepeFeature.AI]: false,
            [CrepeFeature.TopBar]: false,
          },
          featureConfigs: {
            [CrepeFeature.Cursor]: {
              virtual: false,
            },
            [CrepeFeature.Placeholder]: {
              text: placeholderRef.current,
            },
          },
        });

        instance = crepe;
        crepe.on((listener) => {
          listener.markdownUpdated((_ctx, markdown, previous) => {
            if (markdown !== previous) {
              onChangeRef.current(markdown);
            }
          });
        });

        await crepe.create();
        if (disposed) {
          await crepe.destroy();
          return;
        }
        root
          .querySelector<HTMLElement>('[contenteditable="true"]')
          ?.setAttribute("aria-label", labelRef.current);
        created = true;
        setStatus("ready");
      } catch {
        if (!disposed) {
          setStatus("error");
        }
      }
    })();

    return () => {
      disposed = true;
      if (instance && created) {
        void instance.destroy().catch(() => undefined);
      }
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  return (
    <div className={styles.wrapper} role="group" aria-label={label}>
      <div ref={rootRef} className={styles.canvas} />
      {status === "loading" ? (
        <div className={styles.overlay} role="status">
          <LoaderCircle className={styles.spinner} aria-hidden="true" />
          <span>{t("notes.editorLoading")}</span>
        </div>
      ) : null}
      {status === "error" ? (
        <div className={styles.overlay} role="alert">
          <AlertTriangle aria-hidden="true" />
          <span>{t("notes.editorError")}</span>
          <Button variant="secondary" size="sm" onClick={retry}>
            {t("common.retry")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
