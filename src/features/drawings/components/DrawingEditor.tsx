import { useCallback, useEffect, useRef } from "react";
import type { MutableRefObject } from "react";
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
import { mergeDrawingSceneExtrasAsync } from "@/features/drawings/lib/drawingScene";
import styles from "@/features/drawings/components/DrawingEditor.module.css";

export interface DrawingEditorProps {
  documentKey?: string;
  title: string;
  initialData: ExcalidrawInitialDataState;
  extras: Record<string, unknown>;
  theme: "light" | "dark";
  langCode: string;
  isCollaborating?: boolean;
  onPointerUpdate?: ExcalidrawProps["onPointerUpdate"];
  onUserFollow?: ExcalidrawProps["onUserFollow"];
  onDirty?: () => void;
  flushRef?: MutableRefObject<(() => Promise<string | null>) | null>;
  onChangeContent: (content: string) => void;
  onApiReady?: (api: ExcalidrawImperativeAPI) => void;
}

const SERIALIZE_DEBOUNCE_MS = 300;

interface SceneSignature {
  length: number;
  versionSum: number;
  nonceSum: number;
  deletedCount: number;
  fileCount: number;
}

function computeSceneSignature(
  elements: readonly OrderedExcalidrawElement[],
  files: BinaryFiles | null | undefined,
): SceneSignature {
  const length = elements.length;
  let versionSum = 0;
  let nonceSum = 0;
  let deletedCount = 0;
  for (let i = 0; i < length; i += 1) {
    const candidate = elements[i] as unknown as Record<string, unknown>;
    if (typeof candidate.version === "number") {
      versionSum = (versionSum + candidate.version * (i + 1)) | 0;
    }
    if (typeof candidate.versionNonce === "number") {
      nonceSum = (nonceSum + candidate.versionNonce) | 0;
    }
    if (candidate.isDeleted) {
      deletedCount += 1;
    }
  }
  const fileCount = files ? Object.keys(files).length : 0;
  return { length, versionSum, nonceSum, deletedCount, fileCount };
}

function sameSceneSignature(a: SceneSignature, b: SceneSignature): boolean {
  return (
    a.length === b.length &&
    a.versionSum === b.versionSum &&
    a.nonceSum === b.nonceSum &&
    a.deletedCount === b.deletedCount &&
    a.fileCount === b.fileCount
  );
}

export default function DrawingEditor({
  documentKey,
  title,
  initialData,
  extras,
  theme,
  langCode,
  isCollaborating = false,
  onPointerUpdate,
  onUserFollow,
  onDirty,
  flushRef,
  onChangeContent,
  onApiReady,
}: DrawingEditorProps) {
  const onChangeRef = useRef(onChangeContent);
  const onDirtyRef = useRef(onDirty);
  const extrasRef = useRef(extras);
  const apiCallbackRef = useRef(onApiReady);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const signatureRef = useRef<SceneSignature | null>(null);
  const lastDocKeyRef = useRef(documentKey);
  const isApplyingSceneRef = useRef(false);
  const pendingSceneRef = useRef<{
    elements: readonly OrderedExcalidrawElement[];
    appState: AppState;
    files: BinaryFiles;
  } | null>(null);
  const serializeTimerRef = useRef<number | null>(null);
  const changeTokenRef = useRef(0);

  useEffect(() => {
    onChangeRef.current = onChangeContent;
  }, [onChangeContent]);

  useEffect(() => {
    onDirtyRef.current = onDirty;
  }, [onDirty]);

  useEffect(() => {
    extrasRef.current = extras;
  }, [extras]);

  useEffect(() => {
    apiCallbackRef.current = onApiReady;
  }, [onApiReady]);

  if (signatureRef.current === null) {
    const elements =
      (initialData.elements as readonly OrderedExcalidrawElement[] | null) ?? [];
    signatureRef.current = computeSceneSignature(
      elements,
      (initialData.files as BinaryFiles | undefined) ?? null,
    );
  }

  useEffect(() => {
    if (documentKey === lastDocKeyRef.current) {
      return;
    }
    lastDocKeyRef.current = documentKey;
    const api = apiRef.current;
    if (!api) {
      return;
    }
    if (serializeTimerRef.current !== null) {
      window.clearTimeout(serializeTimerRef.current);
      serializeTimerRef.current = null;
    }
    pendingSceneRef.current = null;
    changeTokenRef.current += 1;

    const elements =
      (initialData.elements as readonly OrderedExcalidrawElement[] | null) ?? [];
    const files = (initialData.files as BinaryFiles | undefined) ?? {};
    signatureRef.current = computeSceneSignature(elements, files);

    isApplyingSceneRef.current = true;
    try {
      api.resetScene();
      api.updateScene({
        elements,
        appState: (initialData.appState ?? {}) as Parameters<
          ExcalidrawImperativeAPI["updateScene"]
        >[0]["appState"],
        captureUpdate: "NEVER",
      });
      const fileList = Object.values(files);
      if (fileList.length > 0) {
        api.addFiles(fileList);
      }
    } finally {
      queueMicrotask(() => {
        isApplyingSceneRef.current = false;
      });
    }
  }, [documentKey, initialData]);

  const flushSerialization = useCallback(async (): Promise<string | null> => {
    if (serializeTimerRef.current !== null) {
      window.clearTimeout(serializeTimerRef.current);
      serializeTimerRef.current = null;
    }
    const pending = pendingSceneRef.current;
    if (!pending) {
      return null;
    }
    pendingSceneRef.current = null;
    const serialized = serializeAsJSON(
      pending.elements,
      pending.appState,
      pending.files,
      "local",
    );
    const token = ++changeTokenRef.current;
    try {
      const merged = await mergeDrawingSceneExtrasAsync(serialized, extrasRef.current);
      if (token === changeTokenRef.current) {
        onChangeRef.current(merged);
      }
      return merged;
    } catch {
      if (token === changeTokenRef.current) {
        onChangeRef.current(serialized);
      }
      return serialized;
    }
  }, []);

  useEffect(() => {
    if (!flushRef) {
      return;
    }
    flushRef.current = flushSerialization;
    return () => {
      flushRef.current = null;
    };
  }, [flushRef, flushSerialization]);

  useEffect(() => {
    return () => {
      if (serializeTimerRef.current !== null) {
        window.clearTimeout(serializeTimerRef.current);
        serializeTimerRef.current = null;
        void flushSerialization();
      }
    };
  }, [flushSerialization]);

  const handleChange = useCallback(
    (
      elements: readonly OrderedExcalidrawElement[],
      appState: AppState,
      files: BinaryFiles,
    ) => {
      if (isApplyingSceneRef.current) {
        return;
      }
      const nextSignature = computeSceneSignature(elements, files);
      const prev = signatureRef.current;
      if (prev && sameSceneSignature(prev, nextSignature)) {
        return;
      }
      signatureRef.current = nextSignature;
      pendingSceneRef.current = { elements, appState, files };
      onDirtyRef.current?.();
      if (serializeTimerRef.current !== null) {
        window.clearTimeout(serializeTimerRef.current);
      }
      serializeTimerRef.current = window.setTimeout(() => {
        serializeTimerRef.current = null;
        void flushSerialization();
      }, SERIALIZE_DEBOUNCE_MS);
    },
    [flushSerialization],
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
