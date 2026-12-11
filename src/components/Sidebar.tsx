import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  LayoutDashboard,
  LogOut,
  MoveRight,
  Network,
  NotebookPen,
  PenTool,
  Plus,
  Search,
  Settings,
  Star,
  Tag,
  Trash2,
} from "lucide-react";
import type { VaultSummary } from "@/lib/tauri";
import { IconButton } from "./IconButton";
import { Tooltip } from "./Tooltip";
import { cx } from "@/lib/cx";
import { useMediaQuery } from "@/lib/useMediaQuery";
import styles from "./Sidebar.module.css";

export type SidebarSection =
  "notes" | "drawings" | "canvases" | "drive" | "graph" | "favorites" | "tags";

export interface SidebarProps {
  vault: VaultSummary;
  vaults?: VaultSummary[];
  defaultPath?: string | null;
  busy?: boolean;
  activeSection?: SidebarSection;
  onNavigate?: (section: SidebarSection) => void;
  onOpenSettings: () => void;
  onNewNote?: () => void;
  onSearch?: () => void;
  onOpenVault?: (vault: VaultSummary) => void;
  onCreateDefaultVault?: () => void;
  onCreateDefault?: () => void;
  onCreateVault?: () => void;
  onCreateCustom?: () => void;
  onOpenFolderAsVault?: () => void;
  onOpenFolder?: () => void;
  onMoveVault?: () => void;
  onRemoveVault?: () => void;
  onCloseVault?: () => void;
}

export function Sidebar({
  vault,
  vaults,
  defaultPath,
  busy = false,
  activeSection,
  onNavigate,
  onOpenSettings,
  onNewNote,
  onSearch,
  onOpenVault,
  onCreateDefaultVault,
  onCreateDefault,
  onCreateVault,
  onCreateCustom,
  onOpenFolderAsVault,
  onOpenFolder,
  onMoveVault,
  onRemoveVault,
  onCloseVault,
}: SidebarProps) {
  const { t } = useTranslation();
  const isCompact = useMediaQuery("(max-width: 1100px)");
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [internalActive, setInternalActive] = useState<SidebarSection>("notes");
  const active = activeSection ?? internalActive;
  const railCollapsed = isCompact ? !drawerOpen : collapsed;

  useEffect(() => {
    if (!isCompact) {
      setDrawerOpen(false);
    }
  }, [isCompact]);

  const handleNavigate = (section: SidebarSection) => {
    setInternalActive(section);
    if (isCompact) {
      setDrawerOpen(false);
    }
    onNavigate?.(section);
  };

  const toggleSidebar = () => {
    if (isCompact) {
      setDrawerOpen((value) => !value);
      return;
    }
    setCollapsed((value) => !value);
  };

  const handleCreateDefault = onCreateDefaultVault ?? onCreateDefault;
  const handleCreateCustom = onCreateVault ?? onCreateCustom;
  const handleOpenFolder = onOpenFolderAsVault ?? onOpenFolder;

  const registered =
    vaults && vaults.length > 0
      ? vaults.some((item) => item.id === vault.id)
        ? vaults
        : [vault, ...vaults]
      : [vault];
  const canCreateDefault = defaultPath !== null && Boolean(handleCreateDefault);

  const navItems: Array<{
    key: SidebarSection;
    label: string;
    icon: JSX.Element;
  }> = [
    { key: "notes", label: t("sidebar.notes"), icon: <NotebookPen /> },
    { key: "drawings", label: t("sidebar.drawings"), icon: <PenTool /> },
    { key: "canvases", label: t("sidebar.canvases"), icon: <LayoutDashboard /> },
    { key: "drive", label: t("sidebar.drive"), icon: <Cloud /> },
    { key: "graph", label: t("sidebar.graph"), icon: <Network /> },
    { key: "favorites", label: t("sidebar.favorites"), icon: <Star /> },
    { key: "tags", label: t("sidebar.tags"), icon: <Tag /> },
  ];

  return (
    <>
      {isCompact && drawerOpen ? (
        <button
          type="button"
          className={styles.drawerBackdrop}
          aria-label={t("sidebar.collapse")}
          onClick={() => setDrawerOpen(false)}
        />
      ) : null}
      <aside
        className={cx(
          styles.sidebar,
          railCollapsed && styles.collapsed,
          isCompact && styles.compact,
          isCompact && drawerOpen && styles.drawer,
        )}
        data-compact={isCompact || undefined}
      >
      <div className={styles.vaultRow}>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              className={styles.vaultButton}
              type="button"
              title={vault.path}
              aria-label={t("vault.switchWithName", { name: vault.name })}
              aria-busy={busy || undefined}
            >
              <span className={styles.vaultAvatar} aria-hidden="true">
                {vault.name.slice(0, 1).toUpperCase()}
              </span>
              {!railCollapsed ? (
                <span className={styles.vaultMeta}>
                  <span className={styles.vaultName}>{vault.name}</span>
                  <span className={styles.vaultPath}>{vault.path}</span>
                </span>
              ) : null}
              {!railCollapsed ? (
                <ChevronDown className={styles.chevron} aria-hidden="true" />
              ) : null}
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className={styles.menu}
              side="right"
              align="start"
              sideOffset={6}
              collisionPadding={8}
              aria-label={t("vault.switch")}
            >
              <DropdownMenu.Label className={styles.menuLabel}>
                {t("sidebar.vaults")}
              </DropdownMenu.Label>
              <DropdownMenu.RadioGroup value={vault.id} aria-label={t("vault.switch")}>
                {registered.map((item) => (
                  <DropdownMenu.RadioItem
                    key={item.id}
                    value={item.id}
                    className={styles.menuItem}
                    onSelect={() => {
                      if (item.id !== vault.id) {
                        onOpenVault?.(item);
                      }
                    }}
                    disabled={busy}
                  >
                    <span className={styles.menuIndicator} aria-hidden="true">
                      <DropdownMenu.ItemIndicator>
                        <Check />
                      </DropdownMenu.ItemIndicator>
                    </span>
                    <span className={styles.menuVaultAvatar} aria-hidden="true">
                      {item.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className={styles.menuMeta}>
                      <span className={styles.menuName}>{item.name}</span>
                      <span className={styles.menuPath}>{item.path}</span>
                    </span>
                  </DropdownMenu.RadioItem>
                ))}
              </DropdownMenu.RadioGroup>

              <DropdownMenu.Separator className={styles.menuSeparator} />

              <DropdownMenu.Item
                className={styles.menuItem}
                onSelect={handleCreateDefault}
                disabled={busy || !canCreateDefault}
              >
                <FolderPlus aria-hidden="true" />
                <span>{t("vault.createDefault")}</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={styles.menuItem}
                onSelect={handleCreateCustom}
                disabled={busy || !handleCreateCustom}
              >
                <FolderPlus aria-hidden="true" />
                <span>{t("vault.create")}</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={styles.menuItem}
                onSelect={handleOpenFolder}
                disabled={busy || !handleOpenFolder}
              >
                <FolderOpen aria-hidden="true" />
                <span>{t("vault.openFolderAsVault")}</span>
              </DropdownMenu.Item>

              <DropdownMenu.Separator className={styles.menuSeparator} />

              <DropdownMenu.Item
                className={styles.menuItem}
                onSelect={onMoveVault}
                disabled={busy || !onMoveVault}
              >
                <MoveRight aria-hidden="true" />
                <span>{t("vault.move")}</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={cx(styles.menuItem, styles.menuItemDanger)}
                onSelect={onRemoveVault}
                disabled={busy || !onRemoveVault}
              >
                <Trash2 aria-hidden="true" />
                <span>{t("vault.remove")}</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={styles.menuItem}
                onSelect={onCloseVault}
                disabled={busy || !onCloseVault}
              >
                <LogOut aria-hidden="true" />
                <span>{t("vault.close")}</span>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>

      <div className={styles.actions}>
        <button
          className={styles.newButton}
          type="button"
          onClick={onNewNote}
          aria-label={t("sidebar.newNote")}
          title={railCollapsed ? t("sidebar.newNote") : undefined}
        >
          <Plus aria-hidden="true" />
          {!railCollapsed ? <span>{t("sidebar.newNote")}</span> : null}
        </button>
        <Tooltip content={t("sidebar.search")} side="right">
          <button
            className={styles.searchButton}
            type="button"
            aria-label={t("sidebar.search")}
            title={railCollapsed ? t("sidebar.search") : undefined}
            onClick={onSearch}
          >
            <Search aria-hidden="true" />
            {!railCollapsed ? (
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
            title={railCollapsed ? item.label : undefined}
          >
            {item.icon}
            {!railCollapsed ? <span>{item.label}</span> : null}
          </button>
        ))}
      </nav>

      <div className={styles.spacer} />

      <div className={styles.section}>
        {!railCollapsed ? (
          <span className={styles.sectionTitle}>{t("sidebar.vaults")}</span>
        ) : null}
        <div className={styles.vaultChip} title={vault.name}>
          <FolderKanban aria-hidden="true" />
          {!railCollapsed ? <span>{vault.name}</span> : null}
        </div>
      </div>

      <div className={styles.footer}>
        {!railCollapsed ? (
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
            content={
              railCollapsed ? t("sidebar.expand") : t("sidebar.collapse")
            }
            side="top"
          >
            <IconButton
              label={railCollapsed ? t("sidebar.expand") : t("sidebar.collapse")}
              icon={
                railCollapsed ? (
                  <ChevronRight aria-hidden="true" />
                ) : (
                  <ChevronLeft aria-hidden="true" />
                )
              }
              onClick={toggleSidebar}
            />
          </Tooltip>
        </div>
      </div>
      </aside>
    </>
  );
}
