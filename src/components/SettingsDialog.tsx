import { useTranslation } from "react-i18next";
import { Monitor, Moon, Sun } from "lucide-react";
import type { ThemePreference } from "@/lib/theme";
import {
  setLanguage,
  type SupportedLanguage,
} from "@/i18n";
import { Dialog } from "./Dialog";
import { Button } from "./Button";
import styles from "./SettingsDialog.module.css";

export interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
}

export function SettingsDialog({
  open,
  onOpenChange,
  theme,
  onThemeChange,
}: SettingsDialogProps) {
  const { t, i18n } = useTranslation();
  const language: SupportedLanguage = i18n.language.startsWith("es")
    ? "es"
    : "en";

  const themeOptions: Array<{
    value: ThemePreference;
    label: string;
    icon: JSX.Element;
  }> = [
    {
      value: "system",
      label: t("settings.themeSystem"),
      icon: <Monitor aria-hidden="true" />,
    },
    {
      value: "light",
      label: t("settings.themeLight"),
      icon: <Sun aria-hidden="true" />,
    },
    {
      value: "dark",
      label: t("settings.themeDark"),
      icon: <Moon aria-hidden="true" />,
    },
  ];

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("settings.title")}
      description={t("settings.appearance")}
      footer={
        <Button variant="secondary" onClick={() => onOpenChange(false)}>
          {t("settings.close")}
        </Button>
      }
    >
      <div className={styles.sections}>
        <section className={styles.section}>
          <h3>{t("settings.theme")}</h3>
          <div className={styles.segmented} role="group">
            {themeOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                className={styles.segment}
                aria-pressed={theme === option.value}
                onClick={() => onThemeChange(option.value)}
              >
                {option.icon}
                <span>{option.label}</span>
              </button>
            ))}
          </div>
        </section>

        <section className={styles.section}>
          <h3>{t("settings.language")}</h3>
          <div className={styles.segmented} role="group">
            <button
              type="button"
              className={styles.segment}
              aria-pressed={language === "es"}
              onClick={() => setLanguage("es")}
            >
              <span aria-hidden="true">ES</span>
              <span>{t("settings.languageEs")}</span>
            </button>
            <button
              type="button"
              className={styles.segment}
              aria-pressed={language === "en"}
              onClick={() => setLanguage("en")}
            >
              <span aria-hidden="true">EN</span>
              <span>{t("settings.languageEn")}</span>
            </button>
          </div>
        </section>

        <section className={styles.section}>
          <h3>{t("settings.about")}</h3>
          <p className={styles.about}>
            {t("settings.version", { version: __APP_VERSION__ })}
          </p>
        </section>
      </div>
    </Dialog>
  );
}
