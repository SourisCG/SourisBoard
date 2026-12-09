import { useContext } from "react";
import { useTranslation } from "react-i18next";
import type { Node, NodeProps } from "@xyflow/react";
import { Handle, Position } from "@xyflow/react";
import { ExternalLink, FileText, PenTool } from "lucide-react";
import type { CanvasNodeData } from "@/lib/canvasScene";
import { cx } from "@/lib/cx";
import { CanvasNodeActionsContext } from "./CanvasNodeContext";
import styles from "./CanvasNodes.module.css";

export type CanvasFlowNode = Node<CanvasNodeData, "note" | "drawing">;

function nodeLabel(data: CanvasNodeData): string {
  return (
    (typeof data.title === "string" && data.title.trim()) ||
    (typeof data.label === "string" && data.label.trim()) ||
    ""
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
      <Handle type="target" position={Position.Left} isConnectable={isConnectable} />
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
      <Handle type="source" position={Position.Right} isConnectable={isConnectable} />
    </div>
  );
}

export function NoteCanvasNode(props: NodeProps<CanvasFlowNode>) {
  return <NodeShell {...props} kind="note" />;
}

export function DrawingCanvasNode(props: NodeProps<CanvasFlowNode>) {
  return <NodeShell {...props} kind="drawing" />;
}
