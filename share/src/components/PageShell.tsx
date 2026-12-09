import type { ReactNode } from "react";
import type { Language, Translator } from "../i18n";
import type { Theme } from "../theme";
import { Brand } from "./Brand";
import { Preferences } from "./Preferences";

export interface PageShellProps {
  language: Language;
  theme: Theme;
  t: Translator;
  onChangeLanguage: (language: Language) => void;
  onToggleTheme: () => void;
  children: ReactNode;
}

export function PageShell({
  language,
  theme,
  t,
  onChangeLanguage,
  onToggleTheme,
  children,
}: PageShellProps) {
  return (
    <main className="info-page">
      <div className="lobby-glow" aria-hidden="true" />
      <header className="lobby-header">
        <Brand />
        <Preferences
          language={language}
          theme={theme}
          t={t}
          onChangeLanguage={onChangeLanguage}
          onToggleTheme={onToggleTheme}
        />
      </header>
      <section className="info-card">{children}</section>
      <footer className="lobby-footer">
        <span>{t("footer")}</span>
      </footer>
    </main>
  );
}
