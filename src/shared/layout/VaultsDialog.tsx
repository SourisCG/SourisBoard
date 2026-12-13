import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, FolderOpen, FolderPlus, Search, Trash2, X } from "lucide-react";
import type { VaultSummary } from "@/shared/lib/tauri";
import { isTauri } from "@/shared/lib/tauri";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import { IconButton } from "@/shared/ui/IconButton";
import { cx } from "@/shared/lib/cx";
import styles from "@/shared/layout/VaultsDialog.module.css";

export type VaultSortMode = "recent" | "alpha";

export interface VaultsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vaults: VaultSummary[];
  activeVaultId?: string | null;
  defaultPath?: string | null;
  busy?: boolean;
  onOpenVault: (vault: VaultSummary) => void;
  onCreateDefault?: () => void;
  onCreateCustom?: () => void;
  onOpenExisting?: () => void;
  onRemoveVault?: (vault: VaultSummary) => void;
}

function compareVaults(mode: VaultSortMode) {
  return (left: VaultSummary, right: VaultSummary): number => {
    if (mode === "alpha") {
      return left.name.localeCompare(right.name) || left.path.localeCompare(right.path);
    }
    const leftTime = left.lastOpenedAt ? Date.parse(left.lastOpenedAt) : 0;
    const rightTime = right.lastOpenedAt ? Date.parse(right.lastOpenedAt) : 0;
    const safeLeft = Number.isFinite(leftTime) ? leftTime : 0;
    const safeRight = Number.isFinite(rightTime) ? rightTime : 0;
    return safeRight - safeLeft || left.name.localeCompare(right.name);
  };
}

export function VaultsDialog({
  open,
  onOpenChange,
  vaults,
  activeVaultId = null,
  defaultPath = null,
  busy = false,
  onOpenVault,
  onCreateDefault,
  onCreateCustom,
  onOpenExisting,
  onRemoveVault,
}: VaultsDialogProps) {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState("");
  const [sortMode, setSortMode] = useState<VaultSortMode>("recent");

  useEffect(() => {
    if (!open) {
      setQuery("");
    }
  }, [open]);

  const trimmed = query.trim();
  const lowered = trimmed.toLowerCase();

  const visibleVaults = useMemo(() => {
    const filtered = lowered
      ? vaults.filter(
          (vault) =>
            vault.name.toLowerCase().includes(lowered) ||
            vault.path.toLowerCase().includes(lowered),
        )
      : vaults;
    return [...filtered].sort(compareVaults(sortMode));
  }, [vaults, lowered, sortMode]);

  const hasFooter = Boolean((defaultPath && onCreateDefault) || onOpenExisting || onCreateCustom);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("vault.manageTitle")}
      description={t("vault.manageDescription")}
      footer={
        hasFooter ? (
          <div className={styles.footerActions}>
            {defaultPath && onCreateDefault ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<FolderPlus aria-hidden="true" />}
                disabled={!isTauri || busy}
                onClick={() => {
                  onOpenChange(false);
                  onCreateDefault();
                }}
              >
                {t("vault.createDefault")}
              </Button>
            ) : null}
            {onOpenExisting ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<FolderOpen aria-hidden="true" />}
                disabled={!isTauri || busy}
                onClick={() => {
                  onOpenChange(false);
                  onOpenExisting();
                }}
              >
                {t("onboarding.openVault")}
              </Button>
            ) : null}
            {onCreateCustom ? (
              <Button
                variant="ghost"
                size="sm"
                icon={<FolderPlus aria-hidden="true" />}
                disabled={!isTauri || busy}
                onClick={() => {
                  onOpenChange(false);
                  onCreateCustom();
                }}
              >
                {t("vault.create")}
              </Button>
            ) : null}
          </div>
        ) : undefined
      }
    >
      <div className={styles.container}>
        <div className={styles.controls}>
          <div className={styles.searchWrap}>
            <Search className={styles.searchIcon} aria-hidden="true" />
            <input
              type="search"
              className={styles.searchInput}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("vault.searchPlaceholder")}
              aria-label={t("vault.searchLabel")}
              autoFocus
            />
            {query ? (
              <button
                type="button"
                className={styles.clearButton}
                aria-label={t("common.clear")}
                onClick={() => setQuery("")}
              >
                <X aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div className={styles.metaRow}>
            <span className={styles.count}>
              {trimmed
                ? t("vault.filteredCount", {
                    shown: visibleVaults.length,
                    total: vaults.length,
                  })
                : t("vault.count", { count: vaults.length })}
            </span>
            <div className={styles.sortGroup} role="group" aria-label={t("vault.sortLabel")}>
              <button
                type="button"
                className={cx(styles.sortButton, sortMode === "recent" && styles.sortActive)}
                aria-pressed={sortMode === "recent"}
                onClick={() => setSortMode("recent")}
              >
                {t("vault.sortRecent")}
              </button>
              <button
                type="button"
                className={cx(styles.sortButton, sortMode === "alpha" && styles.sortActive)}
                aria-pressed={sortMode === "alpha"}
                onClick={() => setSortMode("alpha")}
              >
                {t("vault.sortAlpha")}
              </button>
            </div>
          </div>
        </div>

        {vaults.length === 0 ? (
          <p className={styles.empty}>{t("vault.emptyList")}</p>
        ) : visibleVaults.length === 0 ? (
          <p className={styles.empty}>{t("vault.emptySearch", { query: trimmed })}</p>
        ) : (
          <ul className={styles.list} aria-label={t("sidebar.vaults")}>
            {visibleVaults.map((vault) => {
              const isActive = vault.id === activeVaultId;
              return (
                <li key={vault.id} className={cx(styles.row, isActive && styles.rowActive)}>
                  <button
                    type="button"
                    className={styles.vaultButton}
                    disabled={!isTauri || busy}
                    onClick={() => {
                      if (!isActive) {
                        onOpenVault(vault);
                      }
                      onOpenChange(false);
                    }}
                  >
                    <span className={styles.avatar} aria-hidden="true">
                      {vault.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className={styles.meta}>
                      <span className={styles.nameRow}>
                        <span className={styles.name}>{vault.name}</span>
                        {isActive ? (
                          <span className={styles.activeBadge}>
                            <Check aria-hidden="true" />
                            {t("vault.activeBadge")}
                          </span>
                        ) : null}
                      </span>
                      <span className={styles.path} title={vault.path}>
                        {vault.path}
                      </span>
                    </span>
                    {vault.lastOpenedAt ? (
                      <time className={styles.time} dateTime={vault.lastOpenedAt}>
                        {new Date(vault.lastOpenedAt).toLocaleDateString(i18n.language)}
                      </time>
                    ) : null}
                  </button>
                  {onRemoveVault ? (
                    <IconButton
                      label={t("vault.removeNamed", { name: vault.name })}
                      icon={<Trash2 aria-hidden="true" />}
                      size="sm"
                      tone="danger"
                      disabled={busy}
                      onClick={() => onRemoveVault(vault)}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
