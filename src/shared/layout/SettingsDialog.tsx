import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Monitor, Moon, Sun } from "lucide-react";
import type { ThemePreference } from "@/shared/lib/theme";
import {
  clearCollabBaseUrl,
  getCollabBaseUrlInput,
  getLocalCollabIdentity,
  IDENTITY_COLORS,
  saveCollabBaseUrl,
  saveLocalCollabIdentity,
} from "@/features/drawings/collabSettings";
import { setLanguage, type SupportedLanguage } from "@/i18n";
import { Dialog } from "@/shared/ui/Dialog";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import styles from "@/shared/layout/SettingsDialog.module.css";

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
  const language: SupportedLanguage = i18n.language.startsWith("es") ? "es" : "en";

  const [baseUrl, setBaseUrl] = useState("");
  const [baseUrlError, setBaseUrlError] = useState(false);
  const [baseUrlSaved, setBaseUrlSaved] = useState(false);
  const [identityName, setIdentityName] = useState("");
  const [identityColor, setIdentityColor] = useState<string>(IDENTITY_COLORS[0]);
  const [identitySaved, setIdentitySaved] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    setBaseUrl(getCollabBaseUrlInput());
    setBaseUrlError(false);
    setBaseUrlSaved(false);
    const identity = getLocalCollabIdentity();
    setIdentityName(identity.name);
    setIdentityColor(identity.color);
    setIdentitySaved(false);
  }, [open]);

  const handleIdentitySubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const saved = saveLocalCollabIdentity({
      name: identityName,
      color: identityColor,
    });
    setIdentityName(saved.name);
    setIdentityColor(saved.color);
    setIdentitySaved(true);
  };

  const handleBaseUrlSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = baseUrl.trim();
    try {
      if (trimmed) {
        const normalized = saveCollabBaseUrl(trimmed);
        setBaseUrl(normalized);
      } else {
        clearCollabBaseUrl();
        setBaseUrl("");
      }
      setBaseUrlError(false);
      setBaseUrlSaved(true);
    } catch {
      setBaseUrlError(true);
      setBaseUrlSaved(false);
    }
  };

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
          <h3>{t("settings.collab")}</h3>
          <form className={styles.collabForm} onSubmit={handleBaseUrlSubmit}>
            <Input
              label={t("settings.collabBaseUrlLabel")}
              hint={t("settings.collabBaseUrlHint")}
              placeholder="https://collab.example.com"
              value={baseUrl}
              onChange={(event) => {
                setBaseUrl(event.target.value);
                setBaseUrlError(false);
                setBaseUrlSaved(false);
              }}
              inputMode="url"
              autoComplete="url"
              spellCheck={false}
              aria-invalid={baseUrlError || undefined}
            />
            {baseUrlError ? (
              <p className={styles.collabError} role="alert">
                {t("settings.collabBaseUrlInvalid")}
              </p>
            ) : null}
            {baseUrlSaved ? (
              <p className={styles.collabSaved} role="status">
                {t("settings.collabBaseUrlSaved")}
              </p>
            ) : null}
            <div>
              <Button type="submit" size="sm" variant="secondary">
                {t("settings.collabBaseUrlSave")}
              </Button>
            </div>
          </form>
        </section>

        <section className={styles.section}>
          <h3>{t("settings.collabIdentity")}</h3>
          <form className={styles.identityForm} onSubmit={handleIdentitySubmit}>
            <Input
              label={t("settings.collabIdentityNameLabel")}
              hint={t("settings.collabIdentityNameHint")}
              value={identityName}
              maxLength={40}
              onChange={(event) => {
                setIdentityName(event.target.value);
                setIdentitySaved(false);
              }}
              autoComplete="nickname"
            />
            <div
              className={styles.colorGroup}
              role="group"
              aria-label={t("settings.collabIdentityColorLabel")}
            >
              {IDENTITY_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className={styles.colorSwatch}
                  style={{ background: color }}
                  aria-label={t("settings.collabIdentityColorOption", { color })}
                  aria-pressed={
                    identityColor.toLowerCase() === color.toLowerCase()
                  }
                  onClick={() => {
                    setIdentityColor(color);
                    setIdentitySaved(false);
                  }}
                />
              ))}
            </div>
            {identitySaved ? (
              <p className={styles.identitySaved} role="status">
                {t("settings.collabIdentitySaved")}
              </p>
            ) : null}
            <div>
              <Button type="submit" size="sm" variant="secondary">
                {t("settings.collabIdentitySave")}
              </Button>
            </div>
          </form>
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
