import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  Cloud,
  FileText,
  FolderOpen,
  FolderPlus,
  PenTool,
} from "lucide-react";
import type { VaultSummary } from "@/lib/tauri";
import { isTauri } from "@/lib/tauri";
import { BrandArt } from "@/components/BrandArt";
import { Button } from "@/components/Button";
import { Logo } from "@/components/Logo";
import styles from "./Onboarding.module.css";

export interface OnboardingProps {
  vaults: VaultSummary[];
  defaultPath: string | null;
  busy: boolean;
  errorCode: string | null;
  onCreateDefault: () => void;
  onCreateCustom: () => void;
  onOpenExisting: () => void;
  onOpenVault: (vault: VaultSummary) => void;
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
}: OnboardingProps) {
  const { t, i18n } = useTranslation();

  return (
    <main className={styles.page}>
      <div className={styles.glow} aria-hidden="true" />
      <div className={styles.content}>
        <div className={styles.brand}>
          <Logo size={42} />
          <span className={styles.wordmark}>
            <span>{t("app.name")}</span>
            <span className={styles.wordmarkAccent} aria-hidden="true" />
          </span>
        </div>

        <BrandArt size="lg" className={styles.heroArt} />

        <p className={styles.eyebrow}>{t("onboarding.eyebrow")}</p>
        <h1 className={styles.title}>{t("onboarding.title")}</h1>
        <p className={styles.subtitle}>{t("onboarding.subtitle")}</p>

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
          <h2 id="recent-title" className={styles.sectionTitle}>
            {t("onboarding.recentVaults")}
          </h2>
          {vaults.length === 0 ? (
            <p className={styles.empty}>{t("onboarding.noRecentVaults")}</p>
          ) : (
            <ul className={styles.vaultList}>
              {vaults.slice(0, 5).map((vault) => (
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
