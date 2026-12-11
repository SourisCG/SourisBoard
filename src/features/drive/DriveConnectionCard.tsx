import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ChevronDown,
  Cloud,
  LogOut,
  Mail,
  PlugZap,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { cx } from "@/shared/lib/cx";
import { driveErrorKey, type DriveStatus } from "@/features/drive/drive";
import { DriveCard } from "@/features/drive/DriveCard";
import styles from "@/features/drive/DriveCards.module.css";

export interface DriveConnectionCardProps {
  status: DriveStatus | null;
  clientId: string | null;
  connecting: boolean;
  disconnecting: boolean;
  savingClientId: boolean;
  offline: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  onSaveClientId: (clientId: string) => void;
  className?: string;
}

export function DriveConnectionCard({
  status,
  clientId,
  connecting,
  disconnecting,
  savingClientId,
  offline,
  onConnect,
  onDisconnect,
  onSaveClientId,
  className,
}: DriveConnectionCardProps) {
  const { t } = useTranslation();
  const configuredId = clientId?.trim() ?? "";
  const configured = configuredId.length > 0;
  const connected = Boolean(status?.connected);
  const syncing = Boolean(status?.syncing);
  const [editing, setEditing] = useState(!configured);
  const [draft, setDraft] = useState(configuredId);
  const [validationError, setValidationError] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  useEffect(() => {
    setDraft(configuredId);
    setEditing(configuredId.length === 0);
    setValidationError(false);
    setAdvancedOpen(false);
  }, [configuredId]);

  const badgeClass = syncing
    ? styles.badgeSyncing
    : connected
      ? styles.badgeConnected
      : styles.badgeDisconnected;
  const badgeLabel = syncing
    ? t("drive.status.syncing")
    : connected
      ? t("drive.status.connected")
      : t("drive.status.disconnected");
  const statusError =
    status?.error && status.error !== "not_connected"
      ? t(`errors.${driveErrorKey(status.error)}`)
      : null;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = draft.trim();
    if (trimmed.length === 0) {
      setValidationError(true);
      return;
    }
    setValidationError(false);
    onSaveClientId(trimmed);
  };

  const clientForm = (
    <form className={styles.clientForm} onSubmit={handleSubmit}>
      <Input
        label={t("drive.connection.clientIdLabel")}
        hint={t("drive.connection.clientIdHint")}
        placeholder={t("drive.connection.clientIdPlaceholder")}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          setValidationError(false);
        }}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={validationError || undefined}
      />
      <p className={styles.redirectHint}>{t("drive.connection.redirectHint")}</p>
      {validationError ? (
        <p className={styles.error} role="alert">
          <AlertTriangle aria-hidden="true" />
          <span>{t("drive.connection.clientIdRequired")}</span>
        </p>
      ) : null}
      <div className={styles.formActions}>
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          loading={savingClientId}
        >
          {t("drive.connection.saveClientId")}
        </Button>
        {configured ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setDraft(configuredId);
              setEditing(false);
              setValidationError(false);
            }}
          >
            {t("common.cancel")}
          </Button>
        ) : null}
      </div>
    </form>
  );

  return (
    <DriveCard
      className={className}
      icon={<Cloud aria-hidden="true" />}
      title={t("drive.connection.title")}
      description={t("drive.connection.description")}
      action={
        <span className={cx(styles.badge, badgeClass)} role="status">
          {badgeLabel}
        </span>
      }
    >
      <div className={styles.statusLine}>
        {connected && status?.email ? (
          <span className={styles.statusItem}>
            <Mail aria-hidden="true" />
            {t("drive.connection.email", { email: status.email })}
          </span>
        ) : (
          <span className={styles.muted}>{t("drive.connection.notConnectedBody")}</span>
        )}
      </div>

      {statusError ? (
        <p className={styles.error} role="alert">
          <AlertTriangle aria-hidden="true" />
          <span>{statusError}</span>
        </p>
      ) : null}

      {configured ? (
        <>
          <div className={styles.clientStatus}>
            <span className={styles.clientStatusText}>
              {t("drive.connection.clientConfiguredSummary")}
            </span>
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={advancedOpen}
              aria-controls="drive-client-advanced"
              onClick={() => setAdvancedOpen((value) => !value)}
            >
              {t("drive.connection.advanced")}
              <ChevronDown
                className={cx(
                  styles.advancedChevron,
                  advancedOpen && styles.advancedChevronOpen,
                )}
                aria-hidden="true"
              />
            </Button>
          </div>
          <div
            id="drive-client-advanced"
            ref={(node) => {
              if (!node) {
                return;
              }
              if (advancedOpen) {
                node.removeAttribute("inert");
              } else {
                node.setAttribute("inert", "");
              }
            }}
            className={cx(
              styles.advancedPanel,
              !advancedOpen && styles.advancedPanelHidden,
            )}
          >
            <p className={styles.advancedWarning}>
              <AlertTriangle aria-hidden="true" />
              <span>{t("drive.connection.clientIdChangeWarning")}</span>
            </p>
            {editing ? (
              clientForm
            ) : (
              <div className={styles.clientConfigured}>
                <div className={styles.clientMeta}>
                  <span className={styles.fieldLabel}>
                    {t("drive.connection.clientIdConfigured")}
                  </span>
                  <code className={styles.clientIdValue}>{configuredId}</code>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setEditing(true)}
                  disabled={connecting || disconnecting}
                >
                  {t("drive.connection.changeClientId")}
                </Button>
              </div>
            )}
          </div>
        </>
      ) : (
        clientForm
      )}

      <div className={styles.connectionActions}>
        {connected ? (
          <Button
            variant="secondary"
            icon={<LogOut aria-hidden="true" />}
            loading={disconnecting}
            disabled={offline}
            onClick={onDisconnect}
          >
            {t("drive.connection.disconnect")}
          </Button>
        ) : (
          <Button
            icon={<PlugZap aria-hidden="true" />}
            loading={connecting}
            disabled={!configured || offline}
            onClick={onConnect}
          >
            {connecting
              ? t("drive.connection.connecting")
              : t("drive.connection.connect")}
          </Button>
        )}
        {!configured ? (
          <span className={styles.muted}>{t("drive.connection.clientIdRequired")}</span>
        ) : null}
      </div>

      <p className={styles.privacy}>
        <ShieldCheck aria-hidden="true" />
        <span>{t("drive.connection.privacy")}</span>
      </p>
    </DriveCard>
  );
}
