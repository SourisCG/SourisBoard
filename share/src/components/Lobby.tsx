import { useId, useState } from "react";
import type { Translator, Language } from "../i18n";
import type { Theme } from "../theme";
import { MAX_NAME_LENGTH, normalizeName } from "../profile";
import { Brand } from "./Brand";
import { Icon } from "./Icon";
import { Preferences } from "./Preferences";

export interface LobbyProps {
  roomId: string;
  initialName: string;
  language: Language;
  theme: Theme;
  t: Translator;
  onJoin: (name: string) => void;
  onChangeLanguage: (language: Language) => void;
  onToggleTheme: () => void;
}

export function Lobby({
  roomId,
  initialName,
  language,
  theme,
  t,
  onJoin,
  onChangeLanguage,
  onToggleTheme,
}: LobbyProps) {
  const [name, setName] = useState(initialName);
  const inputId = useId();
  const normalizedName = normalizeName(name);
  const shortRoomId = roomId.length > 14 ? `${roomId.slice(0, 12)}…` : roomId;

  return (
    <main className="lobby">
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

      <section className="lobby-card" aria-labelledby="lobby-title">
        <p className="eyebrow">{t("lobbyEyebrow")}</p>
        <h1 id="lobby-title" className="lobby-title">
          {t("lobbyTitle")}
        </h1>
        <p className="lobby-subtitle">{t("lobbySubtitle")}</p>

        <div className="room-chip" title={roomId}>
          <Icon name="link" size={15} />
          <span className="room-chip-label">{t("lobbyRoomLabel")}</span>
          <code>{shortRoomId}</code>
        </div>

        <form
          className="join-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (normalizedName) {
              onJoin(normalizedName);
            }
          }}
        >
          <label className="field-label" htmlFor={inputId}>
            {t("lobbyNameLabel")}
          </label>
          <input
            id={inputId}
            className="text-input"
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t("lobbyNamePlaceholder")}
            maxLength={MAX_NAME_LENGTH}
            autoComplete="nickname"
            autoFocus
          />
          <button
            type="submit"
            className="button button-primary button-large"
            disabled={!normalizedName}
          >
            <Icon name="arrowRight" size={18} />
            {t("lobbyJoin")}
          </button>
        </form>

        <p className="privacy-note">
          <Icon name="lock" size={15} />
          <span>{t("lobbyPrivacy")}</span>
        </p>
      </section>

      <footer className="lobby-footer">
        <span>{t("lobbyNoAccount")}</span>
        <span>{t("footer")}</span>
      </footer>
    </main>
  );
}
