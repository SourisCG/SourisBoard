import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Image, LayoutDashboard, NotebookPen, PenTool } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import {
  DRIVE_SELECTION_ROOTS,
  driveSelectionEquals,
  driveSelectionState,
  normalizeDriveSelection,
  type DriveSelectionRoot,
} from "@/features/drive/api/drive";
import { DriveCard } from "@/features/drive/components/DriveCard";
import styles from "@/features/drive/components/DriveCards.module.css";

export interface DriveSelectionCardProps {
  selectedPaths: string[];
  savedPaths: string[];
  saving: boolean;
  saved: boolean;
  onChange: (paths: string[]) => void;
  onSave: () => void;
  className?: string;
}

const FOLDER_ICONS: Record<DriveSelectionRoot, ReactNode> = {
  notes: <NotebookPen aria-hidden="true" />,
  drawings: <PenTool aria-hidden="true" />,
  canvases: <LayoutDashboard aria-hidden="true" />,
  assets: <Image aria-hidden="true" />,
};

function belongsToRoot(path: string, root: DriveSelectionRoot): boolean {
  return path === root || path.startsWith(`${root}/`);
}

export function DriveSelectionCard({
  selectedPaths,
  savedPaths,
  saving,
  saved,
  onChange,
  onSave,
  className,
}: DriveSelectionCardProps) {
  const { t } = useTranslation();
  const states = DRIVE_SELECTION_ROOTS.map((root) => ({
    root,
    state: driveSelectionState(selectedPaths, root),
  }));
  const allChecked = states.every((item) => item.state === "checked");
  const someSelected = states.some((item) => item.state !== "unchecked");
  const hasIndeterminate = states.some((item) => item.state === "indeterminate");
  const dirty = !driveSelectionEquals(selectedPaths, savedPaths);

  const toggleRoot = (root: DriveSelectionRoot) => {
    const state = driveSelectionState(selectedPaths, root);
    if (state === "checked") {
      onChange(selectedPaths.filter((path) => !belongsToRoot(path, root)));
      return;
    }
    const remaining = selectedPaths.filter((path) => !belongsToRoot(path, root));
    onChange(normalizeDriveSelection([...remaining, root]));
  };

  const toggleAll = () => {
    const remaining = selectedPaths.filter(
      (path) => !DRIVE_SELECTION_ROOTS.some((root) => belongsToRoot(path, root)),
    );
    if (allChecked) {
      onChange(remaining);
      return;
    }
    onChange(normalizeDriveSelection([...remaining, ...DRIVE_SELECTION_ROOTS]));
  };

  return (
    <DriveCard
      className={className}
      icon={<LayoutDashboard aria-hidden="true" />}
      title={t("drive.selection.title")}
      description={t("drive.selection.description")}
    >
      <div className={styles.folderList}>
        <label className={styles.folderRow}>
          <input
            type="checkbox"
            className={styles.checkbox}
            checked={allChecked}
            ref={(node) => {
              if (node) {
                node.indeterminate = !allChecked && someSelected;
              }
            }}
            onChange={toggleAll}
          />
          <span className={styles.folderMeta}>
            <span className={styles.folderName}>{t("drive.selection.all")}</span>
          </span>
        </label>

        {states.map(({ root, state }) => (
          <label key={root} className={styles.folderRow}>
            <input
              type="checkbox"
              className={styles.checkbox}
              checked={state === "checked"}
              ref={(node) => {
                if (node) {
                  node.indeterminate = state === "indeterminate";
                }
              }}
              onChange={() => toggleRoot(root)}
            />
            <span className={styles.folderIcon} aria-hidden="true">
              {FOLDER_ICONS[root]}
            </span>
            <span className={styles.folderMeta}>
              <span className={styles.folderName}>
                {t(`drive.selection.folders.${root}`)}
              </span>
              <span className={styles.folderPath}>{root}/</span>
            </span>
          </label>
        ))}
      </div>

      {selectedPaths.length === 0 ? (
        <p className={styles.hint}>{t("drive.selection.empty")}</p>
      ) : null}
      {hasIndeterminate ? (
        <p className={styles.hint}>{t("drive.selection.nestedHint")}</p>
      ) : null}

      <div className={styles.saveRow}>
        <span className={styles.savedTag} role="status">
          {saved && !dirty
            ? t("drive.selection.saved")
            : dirty
              ? ""
              : t("drive.selection.unchanged")}
        </span>
        <Button size="sm" loading={saving} disabled={!dirty || saving} onClick={onSave}>
          {saving ? t("drive.selection.saving") : t("drive.selection.save")}
        </Button>
      </div>
    </DriveCard>
  );
}
