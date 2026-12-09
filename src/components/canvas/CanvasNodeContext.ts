import { createContext } from "react";

export interface CanvasNodeActions {
  openNode: (nodeId: string) => void;
  noteLabel: string;
  drawingLabel: string;
  openNoteLabel: string;
  openDrawingLabel: string;
  untitledLabel: string;
}

export const CanvasNodeActionsContext = createContext<CanvasNodeActions | null>(null);
