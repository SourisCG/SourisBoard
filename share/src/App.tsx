import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "./components/Icon";
import { Lobby } from "./components/Lobby";
import { PageShell } from "./components/PageShell";
import { detectLanguage, storeLanguage, translate } from "./i18n";

const loadWorkspace = () =>
  import("./components/Workspace").then((mod) => ({ default: mod.Workspace }));
const LazyWorkspace = lazy(loadWorkspace);
import type { Language, Translator } from "./i18n";
import { getStoredName, normalizeName, storeName } from "./profile";
import { parseShareLocation } from "./room";
import type { InvalidShareReason } from "./room";
import { applyTheme, getInitialTheme, storeTheme } from "./theme";
import type { Theme } from "./theme";
import "./styles/app.css";

type View =
  | { kind: "home" }
  | { kind: "lobby" }
  | { kind: "room" }
  | { kind: "left" }
  | { kind: "ended" }
  | { kind: "invalid"; reason: InvalidShareReason };

export function App() {
  const link = useMemo(
    () =>
      parseShareLocation({
        href: window.location.href,
        origin: window.location.origin,
        pathname: window.location.pathname,
        hash: window.location.hash,
      }),
    [],
  );
  const isRootPath =
    window.location.pathname === "" || window.location.pathname === "/";

  useEffect(() => {
    if (link.status !== "valid") {
      return;
    }
    if (window.location.href === link.canonicalUrl) {
      return;
    }
    try {
      window.history.replaceState(null, "", link.canonicalUrl);
    } catch {}
  }, [link]);

  const [view, setView] = useState<View>(() => {
    if (link.status === "valid") {
      return { kind: "lobby" };
    }
    return isRootPath ? { kind: "home" } : { kind: "invalid", reason: link.reason };
  });
  const [language, setLanguage] = useState<Language>(() => detectLanguage());
  const [theme, setTheme] = useState<Theme>(() => getInitialTheme());
  const [name, setName] = useState(() => getStoredName());

  const t = useCallback<Translator>(
    (key, variables) => translate(language, key, variables),
    [language],
  );

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = language;
    document.title = `${translate(language, "appName")} · ${translate(
      language,
      "homeTitle",
    )}`;
  }, [language]);

  const changeLanguage = useCallback((next: Language) => {
    setLanguage(next);
    storeLanguage(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((current) => {
      const next: Theme = current === "dark" ? "light" : "dark";
      storeTheme(next);
      return next;
    });
  }, []);

  const handleJoin = useCallback((nextName: string) => {
    const normalized = normalizeName(nextName);
    if (!normalized) {
      return;
    }
    storeName(normalized);
    setName(normalized);
    setView({ kind: "room" });
  }, []);

  const handleLeave = useCallback(() => {
    setView({ kind: "left" });
  }, []);

  const handleRename = useCallback((nextName: string) => {
    const normalized = normalizeName(nextName);
    if (!normalized) {
      return;
    }
    setName(normalized);
  }, []);

  const handleEnd = useCallback(() => {
    try {
      window.history.replaceState(null, "", "/");
    } catch {
      window.location.hash = "";
    }
    setView({ kind: "ended" });
  }, []);

  const invalidTitle =
    view.kind === "invalid" && view.reason === "key"
      ? t("invalidKeyTitle")
      : view.kind === "invalid" && view.reason === "query-key"
        ? t("invalidQueryKeyTitle")
        : view.kind === "invalid" && view.reason === "insecure"
          ? t("invalidInsecureTitle")
          : view.kind === "invalid" && view.reason === "parse"
            ? t("invalidParseTitle")
            : t("invalidTitle");
  const invalidBody =
    view.kind === "invalid" && view.reason === "key"
      ? t("invalidKeyBody")
      : view.kind === "invalid" && view.reason === "query-key"
        ? t("invalidQueryKeyBody")
        : view.kind === "invalid" && view.reason === "insecure"
          ? t("invalidInsecureBody")
          : view.kind === "invalid" && view.reason === "parse"
            ? t("invalidParseBody")
            : t("invalidBody");

  useEffect(() => {
    if (view.kind === "lobby" && link.status === "valid") {
      void loadWorkspace();
    }
  }, [link.status, view.kind]);

  if (view.kind === "lobby" && link.status === "valid") {
    return (
      <Lobby
        roomId={link.roomId}
        initialName={name}
        language={language}
        theme={theme}
        t={t}
        onJoin={handleJoin}
        onChangeLanguage={changeLanguage}
        onToggleTheme={toggleTheme}
      />
    );
  }

  if (view.kind === "room" && link.status === "valid") {
    return (
      <Suspense fallback={null}>
        <LazyWorkspace
          link={link}
          userName={name}
          language={language}
          theme={theme}
          t={t}
          onChangeLanguage={changeLanguage}
          onToggleTheme={toggleTheme}
          onLeave={handleLeave}
          onEnd={handleEnd}
          onRename={handleRename}
        />
      </Suspense>
    );
  }

  return (
    <PageShell
      language={language}
      theme={theme}
      t={t}
      onChangeLanguage={changeLanguage}
      onToggleTheme={toggleTheme}
    >
      {view.kind === "home" ? (
        <>
          <p className="eyebrow">{t("appTagline")}</p>
          <h1>{t("homeTitle")}</h1>
          <p>{t("homeBody")}</p>
          <p className="info-hint">
            <Icon name="link" size={16} />
            <span>{t("homeHint")}</span>
          </p>
        </>
      ) : null}

      {view.kind === "ended" ? (
        <>
          <Icon name="check" size={32} />
          <h1>{t("endedTitle")}</h1>
          <p>{t("endedBody")}</p>
          <div className="info-actions">
            <button
              type="button"
              className="button button-primary"
              onClick={() => setView({ kind: "home" })}
            >
              {t("endedAction")}
            </button>
          </div>
        </>
      ) : null}

      {view.kind === "left" ? (
        <>
          <Icon name="leave" size={32} />
          <h1>{t("leftTitle")}</h1>
          <p>{t("leftBody")}</p>
          <div className="info-actions">
            <button
              type="button"
              className="button button-primary"
              onClick={() => setView({ kind: "lobby" })}
              disabled={link.status !== "valid"}
            >
              {t("leftRejoin")}
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={handleEnd}
            >
              {t("leaveEnd")}
            </button>
          </div>
        </>
      ) : null}

      {view.kind === "invalid" ? (
        <>
          <Icon name="warning" size={32} />
          <h1>{invalidTitle}</h1>
          <p>{invalidBody}</p>
          <div className="info-actions">
            <button
              type="button"
              className="button button-primary"
              onClick={() => window.location.reload()}
            >
              {t("invalidRetry")}
            </button>
          </div>
        </>
      ) : null}
    </PageShell>
  );
}
