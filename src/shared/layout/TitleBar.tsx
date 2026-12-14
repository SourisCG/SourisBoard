import { useTranslation } from "react-i18next";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  ArrowDown,
  ArrowUp,
  Cloud,
  Copy,
  FolderKanban,
  Minus,
  PanelLeftOpen,
  RefreshCw,
  Square,
  X,
} from "lucide-react";
import { IconButton } from "@/shared/ui/IconButton";
import { BrandLogo } from "@/shared/ui/BrandLogo";
import { useWindowControls } from "@/shared/lib/window";
import { cx } from "@/shared/lib/cx";
import styles from "@/shared/layout/TitleBar.module.css";

export interface TitleBarDriveSync {
  incoming: number;
  outgoing: number;
  conflicts: number;
  hasError?: boolean;
  syncing: boolean;
  checking: boolean;
  offline: boolean;
  onSync: () => void;
  onPull: () => void;
  onPush: () => void;
  onCheck: () => void;
  onOpenDrive: () => void;
}

export interface TitleBarProps {
  vaultName?: string;
  sidebarHidden?: boolean;
  onToggleSidebar?: () => void;
  onOpenVaults?: () => void;
  vaultCount?: number;
  driveSync?: TitleBarDriveSync | null;
}

export function TitleBar({
  vaultName,
  sidebarHidden = false,
  onToggleSidebar,
  onOpenVaults,
  vaultCount,
  driveSync,
}: TitleBarProps) {
  const { t } = useTranslation();
  const { maximized, minimize, toggleMaximize, close } = useWindowControls();

  return (
    <header className={styles.titlebar}>
      {sidebarHidden && onToggleSidebar ? (
        <div className={styles.sidebarToggle}>
          <IconButton
            label={t("sidebar.expand")}
            icon={<PanelLeftOpen aria-hidden="true" />}
            size="sm"
            onClick={onToggleSidebar}
          />
        </div>
      ) : null}
      <div
        className={styles.dragRegion}
        data-tauri-drag-region
        onDoubleClick={toggleMaximize}
      >
        <span className={styles.wordmark}>
          <BrandLogo size={18} className={styles.logo} />
          <span className={styles.appName}>{t("app.name")}</span>
        </span>
        {vaultName ? (
          <>
            <span className={styles.separator} aria-hidden="true">
              /
            </span>
            <span className={styles.vaultName}>{vaultName}</span>
          </>
        ) : null}
      </div>
      {driveSync || onOpenVaults ? (
        <div className={styles.titleActions}>
          {driveSync ? (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  data-state={
                    driveSync.conflicts > 0 || driveSync.hasError
                      ? "alert"
                      : driveSync.incoming + driveSync.outgoing > 0
                        ? "pending"
                        : "idle"
                  }
                  className={cx(
                    styles.driveSyncButton,
                    driveSync.conflicts > 0 || driveSync.hasError
                      ? styles.driveSyncConflict
                      : driveSync.incoming + driveSync.outgoing > 0 &&
                          styles.driveSyncPending,
                  )}
                  aria-label={t("drive.titlebar.label", {
                    incoming: driveSync.incoming,
                    outgoing: driveSync.outgoing,
                  })}
                  title={t("drive.titlebar.label", {
                    incoming: driveSync.incoming,
                    outgoing: driveSync.outgoing,
                  })}
                >
                  <RefreshCw
                    className={
                      driveSync.syncing || driveSync.checking
                        ? styles.driveSyncSpinning
                        : undefined
                    }
                    aria-hidden="true"
                  />
                  <span className={styles.driveSyncCounts}>
                    {driveSync.incoming}↓ {driveSync.outgoing}↑
                  </span>
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  className={styles.driveMenu}
                  align="end"
                  sideOffset={6}
                  collisionPadding={8}
                >
                  <DropdownMenu.Item
                    className={styles.driveMenuItem}
                    disabled={driveSync.syncing || driveSync.offline}
                    onSelect={driveSync.onSync}
                  >
                    <RefreshCw aria-hidden="true" />
                    <span>{t("drive.titlebar.sync")}</span>
                    <span className={styles.driveMenuCount} aria-hidden="true">
                      {driveSync.incoming}↓ {driveSync.outgoing}↑
                    </span>
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    className={styles.driveMenuItem}
                    disabled={driveSync.syncing || driveSync.offline}
                    onSelect={driveSync.onPull}
                  >
                    <ArrowDown aria-hidden="true" />
                    <span>{t("drive.titlebar.pull")}</span>
                    <span className={styles.driveMenuCount} aria-hidden="true">
                      {driveSync.incoming}↓
                    </span>
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    className={styles.driveMenuItem}
                    disabled={driveSync.syncing || driveSync.offline}
                    onSelect={driveSync.onPush}
                  >
                    <ArrowUp aria-hidden="true" />
                    <span>{t("drive.titlebar.push")}</span>
                    <span className={styles.driveMenuCount} aria-hidden="true">
                      {driveSync.outgoing}↑
                    </span>
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    className={styles.driveMenuItem}
                    disabled={driveSync.checking || driveSync.syncing || driveSync.offline}
                    onSelect={driveSync.onCheck}
                  >
                    <RefreshCw aria-hidden="true" />
                    <span>{t("drive.titlebar.check")}</span>
                  </DropdownMenu.Item>
                  <DropdownMenu.Separator className={styles.driveMenuSeparator} />
                  <DropdownMenu.Item
                    className={styles.driveMenuItem}
                    onSelect={driveSync.onOpenDrive}
                  >
                    <Cloud aria-hidden="true" />
                    <span>{t("drive.titlebar.openDrive")}</span>
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          ) : null}
          {onOpenVaults ? (
            <button
              type="button"
              className={styles.vaultsButton}
              aria-label={t("vault.openMenu")}
              onClick={onOpenVaults}
            >
              <FolderKanban aria-hidden="true" />
              <span className={styles.vaultsLabel}>{t("sidebar.vaults")}</span>
              {typeof vaultCount === "number" && vaultCount > 0 ? (
                <span className={styles.vaultCount}>{vaultCount}</span>
              ) : null}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className={styles.controls}>
        <IconButton
          label={t("titlebar.minimize")}
          icon={<Minus aria-hidden="true" />}
          className={styles.control}
          onClick={minimize}
        />
        <IconButton
          label={maximized ? t("titlebar.restore") : t("titlebar.maximize")}
          icon={
            maximized ? (
              <Copy aria-hidden="true" className={styles.restoreIcon} />
            ) : (
              <Square aria-hidden="true" />
            )
          }
          className={styles.control}
          onClick={toggleMaximize}
        />
        <IconButton
          label={t("titlebar.close")}
          icon={<X aria-hidden="true" />}
          className={`${styles.control} ${styles.close}`}
          onClick={close}
        />
      </div>
    </header>
  );
}
