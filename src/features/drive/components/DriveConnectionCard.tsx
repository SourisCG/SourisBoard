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
import { driveErrorKey, type DriveStatus } from "@/features/drive/api/drive";
import { DriveCard } from "@/features/drive/components/DriveCard";
import styles from "@/features/drive/components/DriveCards.module.css";

export interface DriveConnectionCardProps {
  status: DriveStatus | null;
  clientConfigured: boolean;
  customClient: boolean;
  connecting: boolean;
  disconnecting: boolean;
  savingClientId: boolean;
  offline: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  onSaveCustomClient: (clientId: string, clientSecret: string) => void;
  onClearCustomClient: () => void;
  className?: string;
}

export function DriveConnectionCard({
  status,
  clientConfigured,
  customClient,
  connecting,
  disconnecting,
  savingClientId,
  offline,
  onConnect,
  onDisconnect,
  onSaveCustomClient,
  onClearCustomClient,
  className,
}: DriveConnectionCardProps) {
  const { t } = useTranslation();
  const connected = Boolean(status?.connected);
  const syncing = Boolean(status?.syncing);
  const [editing, setEditing] = useState(!clientConfigured);
  const [draftId, setDraftId] = useState("");
  const [draftSecret, setDraftSecret] = useState("");
  const [validationError, setValidationError] = useState<"id" | "secret" | null>(
    null,
  );
  const [advancedOpen, setAdvancedOpen] = useState(false);

  useEffect(() => {
    setDraftId("");
    setDraftSecret("");
    setEditing(!clientConfigured);
    setValidationError(null);
    setAdvancedOpen(false);
  }, [clientConfigured, customClient]);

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
    const clientId = draftId.trim();
    const clientSecret = draftSecret.trim();
    if (clientId.length === 0) {
      setValidationError("id");
      return;
    }
    if (clientSecret.length === 0) {
      setValidationError("secret");
      return;
    }
    setValidationError(null);
    onSaveCustomClient(clientId, clientSecret);
    setDraftId("");
    setDraftSecret("");
    setEditing(false);
  };

  const cancelEdit = () => {
    setDraftId("");
    setDraftSecret("");
    setEditing(false);
    setValidationError(null);
  };

  const clientForm = (
    <form className={styles.clientForm} onSubmit={handleSubmit}>
      {clientConfigured ? (
        <p className={styles.redirectHint}>
          {t("drive.connection.clientIdReplaceHint")}
        </p>
      ) : null}
      <Input
        label={t("drive.connection.clientIdLabel")}
        hint={t("drive.connection.clientIdHint")}
        placeholder={t("drive.connection.clientIdPlaceholder")}
        value={draftId}
        onChange={(event) => {
          setDraftId(event.target.value);
          setValidationError(null);
        }}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={validationError === "id" || undefined}
      />
      <Input
        label={t("drive.connection.clientSecretLabel")}
        hint={t("drive.connection.clientSecretHint")}
        placeholder={t("drive.connection.clientSecretPlaceholder")}
        type="password"
        value={draftSecret}
        onChange={(event) => {
          setDraftSecret(event.target.value);
          setValidationError(null);
        }}
        autoComplete="new-password"
        spellCheck={false}
        aria-invalid={validationError === "secret" || undefined}
      />
      <p className={styles.redirectHint}>{t("drive.connection.redirectHint")}</p>
      {validationError ? (
        <p className={styles.error} role="alert">
          <AlertTriangle aria-hidden="true" />
          <span>
            {validationError === "id"
              ? t("drive.connection.clientIdRequired")
              : t("drive.connection.clientSecretRequired")}
          </span>
        </p>
      ) : null}
      <div className={styles.formActions}>
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          loading={savingClientId}
        >
          {t("drive.connection.saveCustomClient")}
        </Button>
        {clientConfigured ? (
          <Button size="sm" variant="ghost" onClick={cancelEdit}>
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

      {clientConfigured ? (
        <>
          <div className={styles.clientStatus}>
            <span className={styles.clientStatusText}>
              {customClient
                ? t("drive.connection.customClientConfigured")
                : t("drive.connection.builtinClientConfigured")}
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
            ) : customClient ? (
              <div className={styles.clientConfigured}>
                <div className={styles.formActions}>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setEditing(true)}
                    disabled={connecting || disconnecting}
                  >
                    {t("drive.connection.replaceCustomClient")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={onClearCustomClient}
                    disabled={connecting || disconnecting || savingClientId}
                  >
                    {t("drive.connection.useBuiltinClient")}
                  </Button>
                </div>
              </div>
            ) : (
              <div className={styles.clientConfigured}>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setEditing(true)}
                  disabled={connecting || disconnecting}
                >
                  {t("drive.connection.useCustomClient")}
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
            disabled={!clientConfigured || offline}
            onClick={onConnect}
          >
            {connecting
              ? t("drive.connection.connecting")
              : t("drive.connection.connect")}
          </Button>
        )}
        {!clientConfigured ? (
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
