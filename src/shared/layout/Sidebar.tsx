import { useState } from "react";
import { useTranslation } from "react-i18next";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Check,
  ChevronLeft,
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
import type { DriveStatus } from "@/features/drive/api/drive";
import type { VaultSummary } from "@/shared/lib/tauri";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip } from "@/shared/ui/Tooltip";
import { cx } from "@/shared/lib/cx";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import styles from "@/shared/layout/Sidebar.module.css";

export type SidebarSection =
  "notes" | "drawings" | "canvases" | "drive" | "graph" | "favorites" | "tags";

export interface SidebarProps {
  vault: VaultSummary;
  vaults?: VaultSummary[];
  defaultPath?: string | null;
  busy?: boolean;
  hidden?: boolean;
  driveStatus?: DriveStatus | null;
  onHiddenChange?: (hidden: boolean) => void;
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
  onOpenVaults?: () => void;
}

export function Sidebar({
  vault,
  vaults,
  defaultPath,
  busy = false,
  hidden,
  driveStatus,
  onHiddenChange,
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
  onOpenVaults,
}: SidebarProps) {
  const { t } = useTranslation();
  const isCompact = useMediaQuery("(max-width: 900px)");
  const [internalHidden, setInternalHidden] = useState(false);
  const [internalActive, setInternalActive] = useState<SidebarSection>("notes");
  const active = activeSection ?? internalActive;
  const isHidden = hidden ?? internalHidden;
  const syncConnected = driveStatus?.connected === true;

  const setHidden = (next: boolean) => {
    if (hidden === undefined) {
      setInternalHidden(next);
    }
    onHiddenChange?.(next);
  };

  const handleNavigate = (section: SidebarSection) => {
    setInternalActive(section);
    if (isCompact) {
      setHidden(true);
    }
    onNavigate?.(section);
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
  const sortedRegistered = [...registered].sort((left, right) => {
    const leftTime = left.lastOpenedAt ? Date.parse(left.lastOpenedAt) : 0;
    const rightTime = right.lastOpenedAt ? Date.parse(right.lastOpenedAt) : 0;
    const safeLeft = Number.isFinite(leftTime) ? leftTime : 0;
    const safeRight = Number.isFinite(rightTime) ? rightTime : 0;
    return safeRight - safeLeft || left.name.localeCompare(right.name);
  });
  const quickVaults = sortedRegistered.slice(0, 6);
  if (!quickVaults.some((item) => item.id === vault.id)) {
    quickVaults[quickVaults.length - 1] = vault;
  }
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

  if (isHidden) {
    return null;
  }

  return (
    <>
      <aside
        className={cx(styles.sidebar, isCompact && styles.compact)}
        data-compact={isCompact || undefined}
      >
      <div className={styles.vaultRow}>
        <DropdownMenu.Root>
          <Tooltip content={vault.name} side="right">
            <DropdownMenu.Trigger asChild>
              <button
                className={styles.vaultButton}
                type="button"
                aria-label={t("vault.switchWithName", { name: vault.name })}
                aria-busy={busy || undefined}
              >
                <span className={styles.vaultAvatar} aria-hidden="true">
                  {vault.name.slice(0, 1).toUpperCase()}
                </span>
              </button>
            </DropdownMenu.Trigger>
          </Tooltip>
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
                {registered.length > 1
                  ? `${t("sidebar.vaults")} · ${registered.length}`
                  : t("sidebar.vaults")}
              </DropdownMenu.Label>
              <DropdownMenu.RadioGroup value={vault.id} aria-label={t("vault.switch")}>
                {quickVaults.map((item) => (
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

              {onOpenVaults ? (
                <DropdownMenu.Item
                  className={styles.menuItem}
                  onSelect={onOpenVaults}
                  disabled={busy}
                >
                  <FolderKanban aria-hidden="true" />
                  <span>{t("vault.manageAllCount", { count: registered.length })}</span>
                </DropdownMenu.Item>
              ) : null}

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
        <Tooltip content={t("sidebar.newNote")} side="right">
          <button
            className={styles.newButton}
            type="button"
            onClick={onNewNote}
            aria-label={t("sidebar.newNote")}
          >
            <Plus aria-hidden="true" />
          </button>
        </Tooltip>
        <Tooltip content={`${t("sidebar.search")} (Ctrl+K)`} side="right">
          <button
            className={styles.searchButton}
            type="button"
            aria-label={t("sidebar.search")}
            onClick={onSearch}
          >
            <Search aria-hidden="true" />
          </button>
        </Tooltip>
      </div>

      <div className={styles.divider} aria-hidden="true" />

      <nav className={styles.nav} aria-label={t("app.name")}>
        {navItems.map((item) => (
          <Tooltip key={item.key} content={item.label} side="right">
            <button
              type="button"
              className={cx(styles.navItem, active === item.key && styles.active)}
              aria-label={item.label}
              aria-current={active === item.key ? "page" : undefined}
              onClick={() => handleNavigate(item.key)}
            >
              {item.icon}
            </button>
          </Tooltip>
        ))}
      </nav>

      <div className={styles.spacer} />

      <div className={styles.footer}>
        {syncConnected ? (
          <Tooltip content={t("sidebar.syncStatus")} side="right">
            <span
              className={styles.syncStatus}
              role="status"
              aria-label={t("sidebar.syncStatus")}
            >
              <span className={styles.syncDot} aria-hidden="true" />
            </span>
          </Tooltip>
        ) : null}
        <div className={styles.footerActions}>
          <Tooltip content={t("sidebar.settings")} side="right">
            <IconButton
              label={t("sidebar.settings")}
              icon={<Settings aria-hidden="true" />}
              onClick={onOpenSettings}
            />
          </Tooltip>
          <Tooltip content={t("sidebar.collapse")} side="right">
            <IconButton
              label={t("sidebar.collapse")}
              icon={<ChevronLeft aria-hidden="true" />}
              onClick={() => setHidden(true)}
            />
          </Tooltip>
        </div>
      </div>
      </aside>
    </>
  );
}
