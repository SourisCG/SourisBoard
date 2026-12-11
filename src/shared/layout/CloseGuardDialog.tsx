import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { CloseGuardController } from "@/shared/hooks/useCloseGuard";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import styles from "@/shared/layout/CloseGuardDialog.module.css";

export function CloseGuardDialog({ guard }: { guard: CloseGuardController }) {
  const { t } = useTranslation();
  const { error } = guard;

  if (!error) {
    return null;
  }

  const message =
    error.reason === "timeout"
      ? t("closeGuard.timeout")
      : error.reason === "closeFailed"
        ? t("closeGuard.closeFailed")
        : t("closeGuard.saveFailed", {
            error: t(`errors.${error.errorKey ?? "generic"}`),
          });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          guard.dismiss();
        }
      }}
      title={t("closeGuard.title")}
      description={t("closeGuard.description")}
      footer={
        <>
          <Button
            variant="ghost"
            onClick={guard.dismiss}
            disabled={guard.retrying}
          >
            {t("closeGuard.keepEditing")}
          </Button>
          <Button
            variant="secondary"
            onClick={guard.retry}
            loading={guard.retrying}
          >
            {t("common.retry")}
          </Button>
          <Button
            variant="danger"
            onClick={guard.closeWithoutSaving}
            disabled={guard.retrying}
          >
            {t("closeGuard.closeWithoutSaving")}
          </Button>
        </>
      }
    >
      <div className={styles.content}>
        <p className={styles.message} role="alert">
          <AlertTriangle aria-hidden="true" />
          <span>{message}</span>
        </p>
        <p className={styles.warning}>{t("closeGuard.dataLossWarning")}</p>
      </div>
    </Dialog>
  );
}
