import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  FilePlus2,
  LayoutDashboard,
  LoaderCircle,
  PenTool,
  RefreshCw,
  Search,
  Star,
  Tag,
} from "lucide-react";
import type { FileSummary } from "@/shared/documents/documents";
import type { NoteSummary } from "@/features/notes/api/notes";
import type { SidebarSection } from "@/shared/layout/Sidebar";
import { cx } from "@/shared/lib/cx";
import styles from "@/shared/layout/CommandPalette.module.css";

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  notes?: NoteSummary[];
  drawings?: FileSummary[];
  canvases?: FileSummary[];
  loading?: boolean;
  errorKey?: string | null;
  onOpenNote: (path: string, title: string) => void;
  onOpenDrawing: (path: string, title: string) => void;
  onOpenCanvas: (path: string, title: string) => void;
  onCreateNote: () => void;
  onCreateDrawing: () => void;
  onCreateCanvas: () => void;
  onNavigate: (section: SidebarSection) => void;
  onDriveSync?: () => void;
  onDrivePull?: () => void;
  onDrivePush?: () => void;
}

interface PaletteItem {
  id: string;
  label: string;
  group: "notes" | "drawings" | "canvases" | "actions";
  icon: JSX.Element;
  run: () => void;
}

function matches(query: string, value: string): boolean {
  return value.toLowerCase().includes(query);
}

export function CommandPalette({
  open,
  onOpenChange,
  notes = [],
  drawings = [],
  canvases = [],
  loading = false,
  errorKey = null,
  onOpenNote,
  onOpenDrawing,
  onOpenCanvas,
  onCreateNote,
  onCreateDrawing,
  onCreateCanvas,
  onNavigate,
  onDriveSync,
  onDrivePull,
  onDrivePush,
}: CommandPaletteProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const modifier = event.metaKey || event.ctrlKey;
      if (!modifier || event.altKey) {
        return;
      }
      const lower = event.key.toLowerCase();
      if ((!event.shiftKey && lower === "k") || (event.shiftKey && lower === "p")) {
        event.preventDefault();
        onOpenChange(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onOpenChange]);

  const close = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, close]);

  const items = useMemo<PaletteItem[]>(() => {
    const next: PaletteItem[] = [];
    for (const note of notes) {
      next.push({
        id: `note:${note.path}`,
        label: t("notes.openNoteNamed", { title: note.title }),
        group: "notes",
        icon: <FilePlus2 aria-hidden="true" />,
        run: () => onOpenNote(note.path, note.title),
      });
    }
    for (const drawing of drawings) {
      next.push({
        id: `drawing:${drawing.path}`,
        label: t("commandPalette.openDrawingNamed", { title: drawing.title }),
        group: "drawings",
        icon: <PenTool aria-hidden="true" />,
        run: () => onOpenDrawing(drawing.path, drawing.title),
      });
    }
    for (const canvas of canvases) {
      next.push({
        id: `canvas:${canvas.path}`,
        label: t("commandPalette.openCanvasNamed", { title: canvas.title }),
        group: "canvases",
        icon: <LayoutDashboard aria-hidden="true" />,
        run: () => onOpenCanvas(canvas.path, canvas.title),
      });
    }
    next.push(
      {
        id: "action:create-note",
        label: t("commandPalette.createNote"),
        group: "actions",
        icon: <FilePlus2 aria-hidden="true" />,
        run: onCreateNote,
      },
      {
        id: "action:create-drawing",
        label: t("commandPalette.createDrawing"),
        group: "actions",
        icon: <PenTool aria-hidden="true" />,
        run: onCreateDrawing,
      },
      {
        id: "action:create-canvas",
        label: t("commandPalette.createCanvas"),
        group: "actions",
        icon: <LayoutDashboard aria-hidden="true" />,
        run: onCreateCanvas,
      },
      {
        id: "action:favorites",
        label: t("commandPalette.goToFavorites"),
        group: "actions",
        icon: <Star aria-hidden="true" />,
        run: () => onNavigate("favorites"),
      },
      {
        id: "action:tags",
        label: t("commandPalette.goToTags"),
        group: "actions",
        icon: <Tag aria-hidden="true" />,
        run: () => onNavigate("tags"),
      },
    );
    if (onDriveSync) {
      next.push({
        id: "action:drive-sync",
        label: t("commandPalette.driveSync"),
        group: "actions",
        icon: <RefreshCw aria-hidden="true" />,
        run: onDriveSync,
      });
    }
    if (onDrivePull) {
      next.push({
        id: "action:drive-pull",
        label: t("commandPalette.drivePull"),
        group: "actions",
        icon: <ArrowDown aria-hidden="true" />,
        run: onDrivePull,
      });
    }
    if (onDrivePush) {
      next.push({
        id: "action:drive-push",
        label: t("commandPalette.drivePush"),
        group: "actions",
        icon: <ArrowUp aria-hidden="true" />,
        run: onDrivePush,
      });
    }
    return next;
  }, [
    notes,
    drawings,
    canvases,
    onOpenNote,
    onOpenDrawing,
    onOpenCanvas,
    onCreateNote,
    onCreateDrawing,
    onCreateCanvas,
    onNavigate,
    onDriveSync,
    onDrivePull,
    onDrivePush,
    t,
  ]);

  const filtered = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      return items;
    }
    const normalized = trimmed.toLowerCase();
    return items.filter((item) => matches(normalized, item.label));
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const activeItemId = filtered[activeIndex]?.id ?? null;

  const groups = useMemo(() => {
    return {
      notes: filtered.filter((item) => item.group === "notes"),
      drawings: filtered.filter((item) => item.group === "drawings"),
      canvases: filtered.filter((item) => item.group === "canvases"),
      actions: filtered.filter((item) => item.group === "actions"),
    };
  }, [filtered]);

  const runItem = useCallback(
    (item: PaletteItem) => {
      item.run();
      onOpenChange(false);
    },
    [onOpenChange],
  );

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "ArrowDown" && filtered.length > 0) {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % filtered.length);
      return;
    }
    if (event.key === "ArrowUp" && filtered.length > 0) {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + filtered.length) % filtered.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const chosen = filtered[activeIndex] ?? filtered[0];
      if (chosen) {
        runItem(chosen);
      }
    }
  };

  if (!open) {
    return null;
  }

  return (
    <div className={styles.overlay} onMouseDown={close}>
      <div
        className={styles.palette}
        role="dialog"
        aria-modal="true"
        aria-label={t("commandPalette.title")}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className={styles.searchRow}>
          <Search className={styles.searchIcon} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            className={styles.searchInput}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder={t("commandPalette.searchPlaceholder")}
            aria-label={t("commandPalette.searchLabel")}
          />
          <kbd className={styles.escapeKbd}>Esc</kbd>
        </div>

        <div className={styles.results}>
          {loading ? (
            <div className={styles.feedback} role="status">
              <LoaderCircle className={styles.spinner} aria-hidden="true" />
              <span>{t("common.loading")}</span>
            </div>
          ) : errorKey ? (
            <div className={cx(styles.feedback, styles.error)} role="alert">
              <AlertTriangle aria-hidden="true" />
              <span>{t(`errors.${errorKey}`)}</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className={styles.feedback}>
              <Search aria-hidden="true" />
              <span>{t("commandPalette.empty", { query: query.trim() })}</span>
            </div>
          ) : (
            <>
              <Group
                title={t("commandPalette.notes")}
                items={groups.notes}
                activeItemId={activeItemId}
                onSelect={runItem}
              />
              <Group
                title={t("commandPalette.drawings")}
                items={groups.drawings}
                activeItemId={activeItemId}
                onSelect={runItem}
              />
              <Group
                title={t("commandPalette.canvases")}
                items={groups.canvases}
                activeItemId={activeItemId}
                onSelect={runItem}
              />
              <Group
                title={t("commandPalette.actions")}
                items={groups.actions}
                activeItemId={activeItemId}
                onSelect={runItem}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

interface GroupProps {
  title: string;
  items: PaletteItem[];
  activeItemId: string | null;
  onSelect: (item: PaletteItem) => void;
}

function Group({ title, items, activeItemId, onSelect }: GroupProps) {
  if (items.length === 0) {
    return null;
  }
  return (
    <section className={styles.group}>
      <h2 className={styles.groupTitle}>{title}</h2>
      <ul className={styles.list} aria-label={title}>
        {items.map((item) => {
          const isActive = item.id === activeItemId;
          return (
            <li key={item.id}>
              <button
                type="button"
                className={cx(styles.item, isActive && styles.itemActive)}
                aria-label={item.label}
                aria-current={isActive ? "true" : undefined}
                onClick={() => onSelect(item)}
              >
                <span className={styles.itemIcon}>{item.icon}</span>
                <span className={styles.itemLabel}>{item.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
