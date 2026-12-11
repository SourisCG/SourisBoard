import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import type {
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
} from "@excalidraw/excalidraw/types";
import { Doc } from "yjs";
import "@excalidraw/excalidraw/index.css";
import type { Language, Translator } from "../i18n";
import type { Theme } from "../theme";
import type { ValidShareLink } from "../room";
import {
  bindShareExcalidraw,
  createCollabUser,
  createShareSession,
  readParticipants,
  subscribeAwareness,
} from "../collab";
import type {
  CollabSession,
  CollabUser,
  ExcalidrawCollaborationBinding,
  Participant,
  ShareConnectionStatus,
} from "../collab";
import { copyText } from "../clipboard";
import { Brand } from "./Brand";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { ParticipantsPanel } from "./ParticipantsPanel";
import { Preferences } from "./Preferences";

const EMPTY_SCENE: ExcalidrawInitialDataState = {
  elements: [],
  appState: {},
  files: {},
};

interface ActiveSession {
  collab: CollabSession;
  doc: Doc;
  user: CollabUser;
}

type SessionPhase = "starting" | "ready" | "error";

interface ToastState {
  tone: "ok" | "error";
  message: string;
}

export interface WorkspaceProps {
  link: ValidShareLink;
  userName: string;
  language: Language;
  theme: Theme;
  t: Translator;
  onChangeLanguage: (language: Language) => void;
  onToggleTheme: () => void;
  onLeave: () => void;
  onEnd: () => void;
}

function readSignaling(
  status: CollabSession["status"],
): ShareConnectionStatus["signaling"] {
  if (status === "connected") {
    return "online";
  }
  if (status === "offline" || status === "error") {
    return "offline";
  }
  return "connecting";
}

export function Workspace({
  link,
  userName,
  language,
  theme,
  t,
  onChangeLanguage,
  onToggleTheme,
  onLeave,
  onEnd,
}: WorkspaceProps) {
  const [generation, setGeneration] = useState(0);
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [binding, setBinding] = useState<ExcalidrawCollaborationBinding | null>(null);
  const [phase, setPhase] = useState<SessionPhase>("starting");
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [status, setStatus] = useState<ShareConnectionStatus>({
    signaling: "connecting",
    peers: 0,
    synced: false,
  });
  const [signalTimedOut, setSignalTimedOut] = useState(false);
  const [followId, setFollowId] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [bindFailed, setBindFailed] = useState(false);
  const docRef = useRef<Doc | null>(null);
  const previousFollowRef = useRef<string | null>(null);

  const user = useMemo(() => createCollabUser(userName), [userName]);
  const shortRoomId =
    link.roomId.length > 14 ? `${link.roomId.slice(0, 12)}…` : link.roomId;

  useEffect(() => {
    let disposed = false;
    let active: ActiveSession | null = null;
    const doc = docRef.current ?? new Doc();
    docRef.current = doc;

    setSession(null);
    setBinding(null);
    setPhase("starting");
    setApi(null);
    setParticipants([]);
    setSignalTimedOut(false);
    setFollowId(null);
    setPanelOpen(false);
    setBindFailed(false);

    const start = async () => {
      try {
        const collab = await createShareSession({
          room: link.room,
          baseUrl: window.location.origin,
          doc,
          user,
        });
        if (disposed) {
          try {
            collab.destroy();
          } catch {
            return;
          }
          return;
        }
        active = { collab, doc, user };
        setSession(active);
        setParticipants(readParticipants(collab.awareness, user.id ?? "", user.name));
        setStatus({
          signaling: readSignaling(collab.status),
          peers: 0,
          synced: collab.synced,
        });
        setPhase("ready");
      } catch {
        if (!disposed) {
          setPhase("error");
        }
      }
    };

    void start();

    return () => {
      disposed = true;
      if (active) {
        try {
          active.collab.destroy();
        } catch {
          active = null;
        }
      }
    };
  }, [generation, link.room, user]);

  useEffect(() => {
    return () => {
      const doc = docRef.current;
      docRef.current = null;
      try {
        doc?.destroy();
      } catch {
        return;
      }
    };
  }, []);

  useEffect(() => {
    if (!session) {
      return;
    }
    const collab = session.collab;
    let signaling = readSignaling(collab.status);
    let peers = 0;
    let synced = collab.synced;
    const publish = () => setStatus({ signaling, peers, synced });
    const offStatus = collab.onStatus((next) => {
      signaling = readSignaling(next);
      publish();
    });
    const offSynced = collab.onSynced((next) => {
      synced = next;
      publish();
    });
    const offPeers = collab.onPeers((next) => {
      peers = next.relayPeers.length;
      publish();
    });
    publish();
    return () => {
      offStatus();
      offSynced();
      offPeers();
    };
  }, [session]);

  useEffect(() => {
    if (!session) {
      return;
    }
    const update = () => {
      setParticipants(
        readParticipants(
          session.collab.awareness,
          session.user.id ?? "",
          session.user.name,
        ),
      );
    };
    update();
    return subscribeAwareness(session.collab.awareness, update);
  }, [session]);

  useEffect(() => {
    if (!session) {
      return;
    }
    const timer = window.setTimeout(() => {
      setSignalTimedOut(session.collab.status !== "connected");
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [session]);

  useEffect(() => {
    if (status.signaling === "online") {
      setSignalTimedOut(false);
    }
  }, [status.signaling]);

  useEffect(() => {
    if (!session || !api) {
      return;
    }
    const created = bindShareExcalidraw(
      api,
      session.doc,
      session.collab.awareness,
      session.user,
      () => setBindFailed(true),
    );
    if (!created) {
      return;
    }
    setBinding(created);
    return () => {
      setBinding((current) => (current === created ? null : current));
      try {
        created.destroy();
      } catch {
        return;
      }
    };
  }, [session, api]);

  useEffect(() => {
    if (!binding) {
      return;
    }
    if (!followId) {
      if (previousFollowRef.current !== null) {
        binding.unfollowUser();
        previousFollowRef.current = null;
      }
      return;
    }
    const target = participants.find(
      (participant) => participant.socketId === followId,
    );
    if (!target || target.isSelf) {
      binding.unfollowUser();
      previousFollowRef.current = null;
      setFollowId(null);
      return;
    }
    binding.followUser(target.socketId, target.name);
    previousFollowRef.current = followId;
  }, [binding, followId, participants]);

  useEffect(() => {
    if (bindFailed) {
      setToast({ tone: "error", message: t("bindError") });
    }
  }, [bindFailed, t]);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const handleApiReady = useCallback((nextApi: ExcalidrawImperativeAPI) => {
    setApi(nextApi);
  }, []);

  const handleCopy = useCallback(async () => {
    const copied = await copyText(link.canonicalUrl);
    setToast({
      tone: copied ? "ok" : "error",
      message: copied ? t("linkCopied") : t("copyError"),
    });
  }, [link.canonicalUrl, t]);

  const toggleFollow = useCallback((socketId: string) => {
    setFollowId((current) => (current === socketId ? null : socketId));
  }, []);

  const retry = useCallback(() => {
    setGeneration((value) => value + 1);
  }, []);

  const exit = useCallback(() => {
    setLeaveOpen(false);
    onLeave();
  }, [onLeave]);

  const end = useCallback(() => {
    setLeaveOpen(false);
    onEnd();
  }, [onEnd]);

  const participantCount = Math.max(participants.length, status.peers + 1, 1);

  const statusView = useMemo(() => {
    if (status.peers > 0) {
      return {
        tone: "ok",
        label: status.synced ? t("statusSynced") : t("statusConnected"),
      };
    }
    if (signalTimedOut || status.signaling === "offline") {
      return { tone: "danger", label: t("statusSignalError") };
    }
    if (status.signaling === "online") {
      return { tone: "waiting", label: t("statusWaiting") };
    }
    return { tone: "waiting", label: t("statusConnecting") };
  }, [signalTimedOut, status.peers, status.signaling, status.synced, t]);

  const followTarget = followId
    ? participants.find((participant) => participant.socketId === followId)
    : undefined;
  const showSignalWarning =
    status.peers === 0 && (signalTimedOut || status.signaling === "offline");

  return (
    <div className="workspace">
      <header className="workspace-topbar">
        <div className="topbar-left">
          <Brand />
          <span className="topbar-divider" aria-hidden="true" />
          <span className="room-pill" title={link.roomId}>
            <Icon name="link" size={14} />
            <code>{shortRoomId}</code>
          </span>
        </div>

        <div className="topbar-right">
          <span
            className={`status-pill status-${statusView.tone}`}
            role="status"
            aria-live="polite"
          >
            <span className="status-dot" aria-hidden="true" />
            <span className="status-label">{statusView.label}</span>
          </span>

          <button
            type="button"
            className="icon-button"
            onClick={() => void handleCopy()}
            aria-label={t("toolbarCopy")}
            title={t("toolbarCopy")}
          >
            <Icon name="copy" size={17} />
          </button>

          <button
            type="button"
            className={`icon-button participants-toggle${panelOpen ? " is-active" : ""}`}
            onClick={() => setPanelOpen((open) => !open)}
            aria-label={t("toolbarParticipants")}
            aria-expanded={panelOpen}
            title={t("toolbarParticipants")}
          >
            <Icon name="users" size={17} />
            <span className="participants-count">{participantCount}</span>
          </button>

          <Preferences
            language={language}
            theme={theme}
            t={t}
            onChangeLanguage={onChangeLanguage}
            onToggleTheme={onToggleTheme}
            compact
          />

          <button
            type="button"
            className="icon-button"
            onClick={() => setLeaveOpen(true)}
            aria-label={t("toolbarLeave")}
            title={t("toolbarLeave")}
          >
            <Icon name="leave" size={17} />
          </button>
        </div>
      </header>

      <div className="workspace-body">
        {phase === "starting" ? (
          <div className="stage-message" role="status">
            <span className="spinner" aria-hidden="true" />
            <h1>{t("connectingTitle")}</h1>
            <p>{t("connectingBody")}</p>
          </div>
        ) : null}

        {phase === "error" ? (
          <div className="stage-message" role="alert">
            <Icon name="warning" size={32} />
            <h1>{t("sessionErrorTitle")}</h1>
            <p>{t("sessionErrorBody")}</p>
            <div className="stage-actions">
              <button type="button" className="button button-primary" onClick={retry}>
                {t("sessionRetry")}
              </button>
              <button type="button" className="button button-secondary" onClick={exit}>
                {t("sessionLeave")}
              </button>
            </div>
          </div>
        ) : null}

        {phase === "ready" && session ? (
          <>
            <div className="canvas-stage">
              <Excalidraw
                initialData={EMPTY_SCENE}
                theme={theme}
                langCode={language}
                isCollaborating={binding !== null}
                onPointerUpdate={binding?.onPointerUpdate}
                excalidrawAPI={handleApiReady}
              />
            </div>

            {followTarget ? (
              <div className="follow-banner" role="status">
                <Icon name="eye" size={16} />
                <span>
                  {followTarget.pointer
                    ? t("followBanner", { name: followTarget.name })
                    : t("followWaiting", { name: followTarget.name })}
                </span>
                <button
                  type="button"
                  className="button button-small"
                  onClick={() => setFollowId(null)}
                >
                  {t("followStop")}
                </button>
              </div>
            ) : null}

            {showSignalWarning ? (
              <div className="warning-banner" role="alert">
                <Icon name="warning" size={20} />
                <div className="warning-copy">
                  <strong>{t("signalWarningTitle")}</strong>
                  <p>{t("signalWarningBody")}</p>
                </div>
                <button type="button" className="button button-small" onClick={retry}>
                  {t("signalRetry")}
                </button>
              </div>
            ) : null}

            {panelOpen ? (
              <ParticipantsPanel
                participants={participants}
                followId={followId}
                t={t}
                onToggleFollow={toggleFollow}
                onClose={() => setPanelOpen(false)}
              />
            ) : null}
          </>
        ) : null}
      </div>

      {toast ? (
        <div className={`toast toast-${toast.tone}`} role="status">
          <Icon name={toast.tone === "ok" ? "check" : "warning"} size={16} />
          {toast.message}
        </div>
      ) : null}

      {leaveOpen ? (
        <Dialog title={t("leaveTitle")} onClose={() => setLeaveOpen(false)}>
          <p className="dialog-body">{t("leaveBody")}</p>
          <div className="dialog-actions">
            <button
              type="button"
              className="button button-ghost"
              onClick={() => setLeaveOpen(false)}
            >
              {t("leaveStay")}
            </button>
            <button type="button" className="button button-secondary" onClick={exit}>
              {t("leaveExit")}
            </button>
            <button type="button" className="button button-danger" onClick={end}>
              {t("leaveEnd")}
            </button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
