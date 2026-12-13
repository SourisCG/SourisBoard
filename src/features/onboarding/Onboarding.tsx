import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  Cloud,
  FileText,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  PenTool,
} from "lucide-react";
import type { VaultSummary } from "@/shared/lib/tauri";
import { isTauri } from "@/shared/lib/tauri";
import { Button } from "@/shared/ui/Button";
import { VaultsDialog } from "@/shared/layout/VaultsDialog";
import styles from "@/features/onboarding/Onboarding.module.css";

export interface OnboardingProps {
  vaults: VaultSummary[];
  defaultPath: string | null;
  busy: boolean;
  errorCode: string | null;
  onCreateDefault: () => void;
  onCreateCustom: () => void;
  onOpenExisting: () => void;
  onOpenVault: (vault: VaultSummary) => void;
  onOpenVaults?: () => void;
  onRemoveVault?: (vault: VaultSummary) => void;
}

export function Onboarding({
  vaults,
  defaultPath,
  busy,
  errorCode,
  onCreateDefault,
  onCreateCustom,
  onOpenExisting,
  onOpenVault,
  onOpenVaults,
  onRemoveVault,
}: OnboardingProps) {
  const { t, i18n } = useTranslation();
  const [vaultsDialogOpen, setVaultsDialogOpen] = useState(false);

  const sortedVaults = useMemo(() => {
    return [...vaults].sort((left, right) => {
      const leftTime = left.lastOpenedAt ? Date.parse(left.lastOpenedAt) : 0;
      const rightTime = right.lastOpenedAt ? Date.parse(right.lastOpenedAt) : 0;
      const safeLeft = Number.isFinite(leftTime) ? leftTime : 0;
      const safeRight = Number.isFinite(rightTime) ? rightTime : 0;
      return safeRight - safeLeft;
    });
  }, [vaults]);

  const openVaultsMenu = () => {
    if (onOpenVaults) {
      onOpenVaults();
    } else {
      setVaultsDialogOpen(true);
    }
  };

  return (
    <main className={styles.page}>
      <div className={styles.glow} aria-hidden="true" />
      <div className={styles.content}>
        <h1 className={styles.title}>{t("app.name")}</h1>
        <p className={styles.subtitle}>{t("onboarding.summary")}</p>

        {!isTauri ? (
          <div className={styles.notice} role="status">
            {t("errors.notTauri")}
          </div>
        ) : null}

        {errorCode ? (
          <div className={styles.error} role="alert">
            {t(`errors.${errorCode}`, { defaultValue: t("errors.generic") })}
          </div>
        ) : null}

        <div className={styles.actions}>
          <Button
            size="lg"
            icon={<FolderPlus aria-hidden="true" />}
            loading={busy}
            disabled={!isTauri}
            onClick={onCreateDefault}
          >
            {t("onboarding.createDefaultVault")}
          </Button>
          <Button
            size="lg"
            variant="secondary"
            icon={<FolderOpen aria-hidden="true" />}
            disabled={!isTauri || busy}
            onClick={onOpenExisting}
          >
            {t("onboarding.openVault")}
          </Button>
          <Button
            size="lg"
            variant="ghost"
            icon={<ArrowRight aria-hidden="true" />}
            disabled={!isTauri || busy}
            onClick={onCreateCustom}
          >
            {t("onboarding.createVault")}
          </Button>
        </div>

        {defaultPath ? (
          <p className={styles.defaultPath}>
            {t("onboarding.defaultPath", { path: defaultPath })}
          </p>
        ) : null}

        <section className={styles.recent} aria-labelledby="recent-title">
          <div className={styles.recentHeader}>
            <div className={styles.recentTitleRow}>
              <h2 id="recent-title" className={styles.sectionTitle}>
                {t("onboarding.recentVaults")}
              </h2>
              {sortedVaults.length > 0 ? (
                <span className={styles.vaultCountPill}>{sortedVaults.length}</span>
              ) : null}
            </div>
            {sortedVaults.length > 0 ? (
              <Button
                size="sm"
                variant="ghost"
                icon={<FolderKanban aria-hidden="true" />}
                onClick={openVaultsMenu}
              >
                {t("onboarding.manageVaults")}
              </Button>
            ) : null}
          </div>
          {sortedVaults.length === 0 ? (
            <p className={styles.empty}>{t("onboarding.noRecentVaults")}</p>
          ) : (
            <>
              <ul className={styles.vaultList}>
                {sortedVaults.slice(0, 5).map((vault) => (
                  <li key={vault.id}>
                    <button
                      type="button"
                      className={styles.vaultCard}
                      onClick={() => onOpenVault(vault)}
                      disabled={!isTauri || busy}
                    >
                      <span className={styles.vaultAvatar} aria-hidden="true">
                        {vault.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span className={styles.vaultMeta}>
                        <span className={styles.vaultName}>{vault.name}</span>
                        <span className={styles.vaultPath}>{vault.path}</span>
                      </span>
                      {vault.lastOpenedAt ? (
                        <time className={styles.vaultTime} dateTime={vault.lastOpenedAt}>
                          {new Date(vault.lastOpenedAt).toLocaleDateString(
                            i18n.language,
                          )}
                        </time>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
              {sortedVaults.length > 5 ? (
                <button
                  type="button"
                  className={styles.viewAllButton}
                  onClick={openVaultsMenu}
                >
                  {t("onboarding.viewAllVaults", { count: sortedVaults.length })}
                </button>
              ) : null}
            </>
          )}
        </section>

        <div className={styles.features}>
          <Feature
            icon={<FileText aria-hidden="true" />}
            title={t("onboarding.features.markdownTitle")}
            body={t("onboarding.features.markdownBody")}
          />
          <Feature
            icon={<PenTool aria-hidden="true" />}
            title={t("onboarding.features.drawTitle")}
            body={t("onboarding.features.drawBody")}
          />
          <Feature
            icon={<Cloud aria-hidden="true" />}
            title={t("onboarding.features.driveTitle")}
            body={t("onboarding.features.driveBody")}
          />
        </div>
      </div>
      {!onOpenVaults ? (
        <VaultsDialog
          open={vaultsDialogOpen}
          onOpenChange={setVaultsDialogOpen}
          vaults={vaults}
          defaultPath={defaultPath}
          busy={busy}
          onOpenVault={onOpenVault}
          onCreateDefault={onCreateDefault}
          onCreateCustom={onCreateCustom}
          onOpenExisting={onOpenExisting}
          onRemoveVault={onRemoveVault}
        />
      ) : null}
    </main>
  );
}

function Feature({
  icon,
  title,
  body,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
}) {
  return (
    <article className={styles.feature}>
      <span className={styles.featureIcon}>{icon}</span>
      <h3>{title}</h3>
      <p>{body}</p>
    </article>
  );
}
