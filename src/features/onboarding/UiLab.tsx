import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Copy, FolderOpen, Plus, Settings, Trash2 } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { Input } from "@/shared/ui/Input";
import { Dialog } from "@/shared/ui/Dialog";
import { Tooltip } from "@/shared/ui/Tooltip";
import styles from "@/features/onboarding/UiLab.module.css";

const swatches = [
  ["--bg-app", "bg/app"],
  ["--bg-sidebar", "bg/sidebar"],
  ["--bg-surface", "bg/surface"],
  ["--action-fill", "action/fill"],
  ["--accent-secondary", "accent/secondary"],
  ["--success", "success"],
  ["--warning", "warning"],
  ["--danger", "danger"],
] as const;

export function UiLab() {
  const { t } = useTranslation();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <h1>{t("uiLab.title")}</h1>
        <p>{t("uiLab.subtitle")}</p>
      </header>

      <section className={styles.section}>
        <h2>{t("uiLab.buttons")}</h2>
        <div className={styles.row}>
          <Button icon={<Plus aria-hidden="true" />}>{t("uiLab.primary")}</Button>
          <Button variant="secondary" icon={<FolderOpen aria-hidden="true" />}>
            {t("uiLab.secondary")}
          </Button>
          <Button variant="ghost" icon={<Settings aria-hidden="true" />}>
            {t("uiLab.ghost")}
          </Button>
          <Button variant="danger" icon={<Trash2 aria-hidden="true" />}>
            {t("uiLab.danger")}
          </Button>
          <Button loading>{t("uiLab.loading")}</Button>
        </div>
        <div className={styles.row}>
          <Button size="sm">{t("uiLab.small")}</Button>
          <Button size="md">{t("uiLab.medium")}</Button>
          <Button size="lg">{t("uiLab.large")}</Button>
        </div>
        <div className={styles.row}>
          <Tooltip content={t("uiLab.copyLink")}>
            <IconButton
              label={t("uiLab.copyLink")}
              icon={<Copy aria-hidden="true" />}
            />
          </Tooltip>
          <IconButton label={t("uiLab.settings")} icon={<Settings aria-hidden="true" />} />
          <IconButton
            label={t("uiLab.delete")}
            tone="danger"
            icon={<Trash2 aria-hidden="true" />}
          />
        </div>
      </section>

      <section className={styles.section}>
        <h2>{t("uiLab.inputs")}</h2>
        <div className={styles.field}>
          <Input
            label={t("uiLab.nameLabel")}
            placeholder={t("uiLab.namePlaceholder")}
            value={name}
            hint={t("uiLab.nameHint")}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
      </section>

      <section className={styles.section}>
        <h2>{t("uiLab.theme")}</h2>
        <div className={styles.swatches}>
          {swatches.map(([token, label]) => (
            <div key={token} className={styles.swatch}>
              <span
                className={styles.swatchColor}
                style={{ background: `var(${token})` }}
              />
              <span className={styles.swatchLabel}>{label}</span>
              <code>{token}</code>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.section}>
        <h2>{t("uiLab.dialogs")}</h2>
        <Button variant="secondary" onClick={() => setDialogOpen(true)}>
          {t("uiLab.openDialog")}
        </Button>
        <Dialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          title={t("uiLab.dialogTitle")}
          description={t("uiLab.dialogDescription")}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDialogOpen(false)}>
                {t("uiLab.dialogCancel")}
              </Button>
              <Button onClick={() => setDialogOpen(false)}>{t("uiLab.dialogCreate")}</Button>
            </>
          }
        >
          <Input label={t("uiLab.titleLabel")} placeholder={t("uiLab.titlePlaceholder")} autoFocus />
        </Dialog>
      </section>
    </main>
  );
}
