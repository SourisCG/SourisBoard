import { createContext, useContext, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Node, NodeProps } from "@xyflow/react";
import { Handle, Position } from "@xyflow/react";
import { ExternalLink, FileText, PenTool, Type } from "lucide-react";
import type { CanvasNodeData } from "@/features/canvas/canvasScene";
import { cx } from "@/shared/lib/cx";
import { CanvasNodeActionsContext } from "@/features/canvas/CanvasNodeContext";
import styles from "@/features/canvas/CanvasNodes.module.css";

export type CanvasFlowNode = Node<CanvasNodeData, "note" | "drawing" | "text">;

export type TextNodeChangeHandler = (nodeId: string, text: string) => void;

export const TextNodeChangeContext =
  createContext<TextNodeChangeHandler | null>(null);

function nodeLabel(data: CanvasNodeData): string {
  return (
    (typeof data.title === "string" && data.title.trim()) ||
    (typeof data.label === "string" && data.label.trim()) ||
    ""
  );
}

function NodeHandles({ isConnectable }: { isConnectable?: boolean }) {
  return (
    <>
      <Handle
        id="top"
        type="source"
        position={Position.Top}
        isConnectable={isConnectable}
      />
      <Handle
        id="right"
        type="source"
        position={Position.Right}
        isConnectable={isConnectable}
      />
      <Handle
        id="bottom"
        type="source"
        position={Position.Bottom}
        isConnectable={isConnectable}
      />
      <Handle
        id="left"
        type="source"
        position={Position.Left}
        isConnectable={isConnectable}
      />
    </>
  );
}

function NodeShell({
  id,
  selected,
  kind,
  data,
  isConnectable,
}: NodeProps<CanvasFlowNode> & { kind: "note" | "drawing" }) {
  const { t } = useTranslation();
  const actions = useContext(CanvasNodeActionsContext);
  const label = nodeLabel(data);
  const kindLabel =
    kind === "note"
      ? (actions?.noteLabel ?? t("canvases.noteNode"))
      : (actions?.drawingLabel ?? t("canvases.drawingNode"));
  const openLabel =
    kind === "note"
      ? (actions?.openNoteLabel ?? t("canvases.openNote"))
      : (actions?.openDrawingLabel ?? t("canvases.openDrawing"));
  const title = label || actions?.untitledLabel || t("documents.untitled");

  return (
    <div className={cx(styles.node, styles[kind], selected && styles.selected)}>
      <NodeHandles isConnectable={isConnectable} />
      <div className={styles.header}>
        <span className={styles.kind}>
          {kind === "note" ? (
            <FileText aria-hidden="true" />
          ) : (
            <PenTool aria-hidden="true" />
          )}
          {kindLabel}
        </span>
        <button
          type="button"
          className={cx(styles.openButton, "nodrag", "nopan")}
          aria-label={`${openLabel}: ${title}`}
          title={openLabel}
          onClick={(event) => {
            event.stopPropagation();
            actions?.openNode(id);
          }}
        >
          <ExternalLink aria-hidden="true" />
        </button>
      </div>
      <strong className={styles.title}>{title}</strong>
      {typeof data.path === "string" && data.path ? (
        <span className={styles.path} title={data.path}>
          {data.path}
        </span>
      ) : null}
    </div>
  );
}

export function TextCanvasNode({
  id,
  data,
  selected,
  isConnectable,
}: NodeProps<CanvasFlowNode>) {
  const { t } = useTranslation();
  const onTextChange = useContext(TextNodeChangeContext);
  const stored = typeof data.label === "string" ? data.label : "";
  const [value, setValue] = useState(stored);

  useEffect(() => {
    setValue(stored);
  }, [stored]);

  return (
    <div className={cx(styles.node, styles.text, selected && styles.selected)}>
      <NodeHandles isConnectable={isConnectable} />
      <div className={styles.header}>
        <span className={styles.kind}>
          <Type aria-hidden="true" />
          {t("canvases.textNode", { defaultValue: "Text" })}
        </span>
      </div>
      <textarea
        className={cx(styles.textArea, "nodrag", "nopan")}
        aria-label={t("canvases.textNode", { defaultValue: "Text" })}
        placeholder={t("canvases.textNode", { defaultValue: "Text" })}
        value={value}
        rows={3}
        onChange={(event) => {
          const next = event.target.value;
          setValue(next);
          onTextChange?.(id, next);
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      />
    </div>
  );
}

export function NoteCanvasNode(props: NodeProps<CanvasFlowNode>) {
  return <NodeShell {...props} kind="note" />;
}

export function DrawingCanvasNode(props: NodeProps<CanvasFlowNode>) {
  return <NodeShell {...props} kind="drawing" />;
}
