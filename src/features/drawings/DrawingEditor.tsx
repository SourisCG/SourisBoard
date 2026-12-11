import { useCallback, useEffect, useRef } from "react";
import { Excalidraw, serializeAsJSON } from "@excalidraw/excalidraw";
import type {
  AppState,
  BinaryFiles,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
  ExcalidrawProps,
} from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import "@excalidraw/excalidraw/index.css";
import { mergeDrawingSceneExtrasAsync } from "@/features/drawings/drawingScene";
import styles from "@/features/drawings/DrawingEditor.module.css";

export interface DrawingEditorProps {
  title: string;
  initialData: ExcalidrawInitialDataState;
  extras: Record<string, unknown>;
  theme: "light" | "dark";
  langCode: string;
  isCollaborating?: boolean;
  onPointerUpdate?: ExcalidrawProps["onPointerUpdate"];
  onUserFollow?: ExcalidrawProps["onUserFollow"];
  onChangeContent: (content: string) => void;
  onApiReady?: (api: ExcalidrawImperativeAPI) => void;
}

function fallbackSceneVersion(elements: readonly OrderedExcalidrawElement[]): string {
  return elements
    .map((element) => {
      const candidate = element as unknown as Record<string, unknown>;
      const version = candidate.version;
      const nonce = candidate.versionNonce;
      if (typeof version === "number" || typeof nonce === "number") {
        return `${String(candidate.id)}:${String(version)}:${String(nonce)}:${
          candidate.isDeleted ? "1" : "0"
        }`;
      }
      try {
        return JSON.stringify(element);
      } catch {
        return String(element);
      }
    })
    .join("|");
}

export default function DrawingEditor({
  title,
  initialData,
  extras,
  theme,
  langCode,
  isCollaborating = false,
  onPointerUpdate,
  onUserFollow,
  onChangeContent,
  onApiReady,
}: DrawingEditorProps) {
  const onChangeRef = useRef(onChangeContent);
  const extrasRef = useRef(extras);
  const apiCallbackRef = useRef(onApiReady);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const lastSceneVersionRef = useRef<string | null>(null);
  const changeTokenRef = useRef(0);

  useEffect(() => {
    onChangeRef.current = onChangeContent;
  }, [onChangeContent]);

  useEffect(() => {
    extrasRef.current = extras;
  }, [extras]);

  useEffect(() => {
    apiCallbackRef.current = onApiReady;
  }, [onApiReady]);

  if (lastSceneVersionRef.current === null) {
    const elements =
      (initialData.elements as readonly OrderedExcalidrawElement[] | null) ?? [];
    lastSceneVersionRef.current = fallbackSceneVersion(elements);
  }

  const handleChange = useCallback(
    (
      elements: readonly OrderedExcalidrawElement[],
      appState: AppState,
      files: BinaryFiles,
    ) => {
      const nextSceneVersion = fallbackSceneVersion(elements);
      if (nextSceneVersion === lastSceneVersionRef.current) {
        return;
      }
      lastSceneVersionRef.current = nextSceneVersion;
      const serialized = serializeAsJSON(elements, appState, files, "local");
      const token = ++changeTokenRef.current;
      void mergeDrawingSceneExtrasAsync(serialized, extrasRef.current)
        .then((merged) => {
          if (token !== changeTokenRef.current) {
            return;
          }
          onChangeRef.current(merged);
        })
        .catch(() => {
          if (token !== changeTokenRef.current) {
            return;
          }
          onChangeRef.current(serialized);
        });
    },
    [],
  );

  const handleApiReady = useCallback((api: ExcalidrawImperativeAPI) => {
    apiRef.current = api;
    apiCallbackRef.current?.(api);
  }, []);

  return (
    <div className={styles.container}>
      <Excalidraw
        name={title}
        initialData={initialData}
        theme={theme}
        langCode={langCode}
        isCollaborating={isCollaborating}
        onPointerUpdate={onPointerUpdate}
        onUserFollow={onUserFollow}
        onChange={handleChange}
        excalidrawAPI={handleApiReady}
      />
    </div>
  );
}
