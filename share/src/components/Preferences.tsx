import type { Translator, Language } from "../i18n";
import type { Theme } from "../theme";
import { Icon } from "./Icon";

export interface PreferencesProps {
  language: Language;
  theme: Theme;
  t: Translator;
  onChangeLanguage: (language: Language) => void;
  onToggleTheme: () => void;
  compact?: boolean;
}

export function Preferences({
  language,
  theme,
  t,
  onChangeLanguage,
  onToggleTheme,
  compact = false,
}: PreferencesProps) {
  const nextLanguageCode = language === "es" ? "EN" : "ES";

  return (
    <div className={`preferences${compact ? " preferences-compact" : ""}`}>
      <button
        type="button"
        className="icon-button language-button"
        onClick={() => onChangeLanguage(language === "es" ? "en" : "es")}
        aria-label={`${t("languageLabel")}: ${nextLanguageCode}`}
        title={t("languageLabel")}
      >
        <Icon name="globe" size={17} />
        <span>{nextLanguageCode}</span>
      </button>
      <button
        type="button"
        className="icon-button"
        onClick={onToggleTheme}
        aria-label={theme === "dark" ? t("themeToLight") : t("themeToDark")}
        title={theme === "dark" ? t("themeToLight") : t("themeToDark")}
      >
        <Icon name={theme === "dark" ? "sun" : "moon"} size={17} />
      </button>
    </div>
  );
}
