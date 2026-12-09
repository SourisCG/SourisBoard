import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronLeft,
  ChevronRight,
  Cloud,
  FolderKanban,
  LayoutDashboard,
  NotebookPen,
  PenTool,
  Plus,
  Search,
  Settings,
  Star,
  Tag,
} from "lucide-react";
import type { VaultSummary } from "@/lib/tauri";
import { IconButton } from "./IconButton";
import { Tooltip } from "./Tooltip";
import { cx } from "@/lib/cx";
import styles from "./Sidebar.module.css";

export type SidebarSection =
  "notes" | "drawings" | "canvases" | "drive" | "favorites" | "tags";

export interface SidebarProps {
  vault: VaultSummary;
  activeSection?: SidebarSection;
  onNavigate?: (section: SidebarSection) => void;
  onOpenSettings: () => void;
  onNewNote?: () => void;
  onSearch?: () => void;
}

export function Sidebar({
  vault,
  activeSection,
  onNavigate,
  onOpenSettings,
  onNewNote,
  onSearch,
}: SidebarProps) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState(false);
  const [internalActive, setInternalActive] = useState<SidebarSection>("notes");
  const active = activeSection ?? internalActive;

  const handleNavigate = (section: SidebarSection) => {
    setInternalActive(section);
    onNavigate?.(section);
  };

  const navItems: Array<{
    key: SidebarSection;
    label: string;
    icon: JSX.Element;
  }> = [
    { key: "notes", label: t("sidebar.notes"), icon: <NotebookPen /> },
    { key: "drawings", label: t("sidebar.drawings"), icon: <PenTool /> },
    { key: "canvases", label: t("sidebar.canvases"), icon: <LayoutDashboard /> },
    { key: "drive", label: t("sidebar.drive"), icon: <Cloud /> },
    { key: "favorites", label: t("sidebar.favorites"), icon: <Star /> },
    { key: "tags", label: t("sidebar.tags"), icon: <Tag /> },
  ];

  return (
    <aside className={cx(styles.sidebar, collapsed && styles.collapsed)}>
      <div className={styles.vaultRow}>
        <button className={styles.vaultButton} type="button" title={vault.path}>
          <span className={styles.vaultAvatar} aria-hidden="true">
            {vault.name.slice(0, 1).toUpperCase()}
          </span>
          {!collapsed ? (
            <span className={styles.vaultMeta}>
              <span className={styles.vaultName}>{vault.name}</span>
              <span className={styles.vaultPath}>{vault.path}</span>
            </span>
          ) : null}
          {!collapsed ? <ChevronRight className={styles.chevron} /> : null}
        </button>
      </div>

      <div className={styles.actions}>
        <button
          className={styles.newButton}
          type="button"
          onClick={onNewNote}
          aria-label={t("sidebar.newNote")}
          title={collapsed ? t("sidebar.newNote") : undefined}
        >
          <Plus aria-hidden="true" />
          {!collapsed ? <span>{t("sidebar.newNote")}</span> : null}
        </button>
        <Tooltip content={t("sidebar.search")} side="right">
          <button
            className={styles.searchButton}
            type="button"
            aria-label={t("sidebar.search")}
            title={collapsed ? t("sidebar.search") : undefined}
            onClick={onSearch}
          >
            <Search aria-hidden="true" />
            {!collapsed ? (
              <>
                <span>{t("sidebar.search")}</span>
                <kbd className={styles.kbd}>Ctrl K</kbd>
              </>
            ) : null}
          </button>
        </Tooltip>
      </div>

      <nav className={styles.nav} aria-label={t("app.name")}>
        {navItems.map((item) => (
          <button
            key={item.key}
            type="button"
            className={cx(styles.navItem, active === item.key && styles.active)}
            aria-current={active === item.key ? "page" : undefined}
            onClick={() => handleNavigate(item.key)}
            title={collapsed ? item.label : undefined}
          >
            {item.icon}
            {!collapsed ? <span>{item.label}</span> : null}
          </button>
        ))}
      </nav>

      <div className={styles.spacer} />

      <div className={styles.section}>
        {!collapsed ? (
          <span className={styles.sectionTitle}>{t("sidebar.vaults")}</span>
        ) : null}
        <div className={styles.vaultChip} title={vault.name}>
          <FolderKanban aria-hidden="true" />
          {!collapsed ? <span>{vault.name}</span> : null}
        </div>
      </div>

      <div className={styles.footer}>
        {!collapsed ? (
          <span className={styles.syncStatus}>
            <span className={styles.syncDot} aria-hidden="true" />
            {t("sidebar.syncStatus")}
          </span>
        ) : null}
        <div className={styles.footerActions}>
          <Tooltip content={t("sidebar.settings")} side="top">
            <IconButton
              label={t("sidebar.settings")}
              icon={<Settings aria-hidden="true" />}
              onClick={onOpenSettings}
            />
          </Tooltip>
          <Tooltip
            content={collapsed ? t("sidebar.expand") : t("sidebar.collapse")}
            side="top"
          >
            <IconButton
              label={collapsed ? t("sidebar.expand") : t("sidebar.collapse")}
              icon={
                collapsed ? (
                  <ChevronRight aria-hidden="true" />
                ) : (
                  <ChevronLeft aria-hidden="true" />
                )
              }
              onClick={() => setCollapsed((value) => !value)}
            />
          </Tooltip>
        </div>
      </div>
    </aside>
  );
}
