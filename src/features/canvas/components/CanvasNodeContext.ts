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

export type TextNodeChangeHandler = (nodeId: string, text: string) => void;

export const TextNodeChangeContext =
  createContext<TextNodeChangeHandler | null>(null);
