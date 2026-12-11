import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, Copy, LoaderCircle, Users, Wifi } from "lucide-react";
import type { DrawingCollabController } from "@/features/drawings/useDrawingCollab";
import {
  getLocalCollabIdentity,
  IDENTITY_COLORS,
  saveLocalCollabIdentity,
} from "@/features/drawings/collabSettings";
import { cx } from "@/shared/lib/cx";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import { Input } from "@/shared/ui/Input";
import styles from "@/features/drawings/CollaborationDialog.module.css";

type CollaborationView = "create" | "join";

export interface CollaborationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  collab: DrawingCollabController;
  onOpenSettings: () => void;
}

function statusKey(collab: DrawingCollabController): string {
  if (collab.phase === "idle") {
    return "collab.statusIdle";
  }
  if (collab.phase === "offline" || collab.phase === "error") {
    return "collab.statusOffline";
  }
  if (collab.phase === "connecting") {
    return "collab.statusConnecting";
  }
  return collab.synced ? "collab.statusSynced" : "collab.statusWaiting";
}

export function CollaborationDialog({
  open,
  onOpenChange,
  collab,
  onOpenSettings,
}: CollaborationDialogProps) {
  const { t } = useTranslation();
  const [view, setView] = useState<CollaborationView>("create");
  const [joinInput, setJoinInput] = useState("");
  const [copied, setCopied] = useState<"url" | "code" | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [identityName, setIdentityName] = useState("");
  const [identityColor, setIdentityColor] = useState<string>(IDENTITY_COLORS[0]);
  const [identitySaved, setIdentitySaved] = useState(false);
  const requestedRoomRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setView("create");
    setJoinInput("");
    setCopied(null);
    setCopyFailed(false);
    const identity = getLocalCollabIdentity();
    setIdentityName(identity.name);
    setIdentityColor(identity.color);
    setIdentitySaved(false);
    requestedRoomRef.current = false;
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

  useEffect(() => {
    if (!open || view !== "create" || collab.roomUrl || collab.busy) {
      return;
    }
    if (requestedRoomRef.current) {
      return;
    }
    requestedRoomRef.current = true;
    void collab.createRoom();
  }, [collab, open, view]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const copyText = async (value: string, kind: "url" | "code") => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      setCopyFailed(false);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(null);
      }, 2000);
    } catch {
      setCopied(null);
      setCopyFailed(true);
    }
  };

  const handleJoin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await collab.joinRoom(joinInput);
  };

  const active = collab.phase !== "idle";
  const showStatus = active || collab.participants.length > 0;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("collab.title")}
      description={t("collab.description")}
      footer={
        <Button variant="secondary" onClick={() => onOpenChange(false)}>
          {t("common.close")}
        </Button>
      }
    >
      <div className={styles.content}>
        <div className={styles.tabs} role="group" aria-label={t("collab.modeLabel")}>
          <button
            type="button"
            className={styles.tab}
            aria-pressed={view === "create"}
            onClick={() => setView("create")}
          >
            {t("collab.createTab")}
          </button>
          <button
            type="button"
            className={styles.tab}
            aria-pressed={view === "join"}
            onClick={() => setView("join")}
          >
            {t("collab.joinTab")}
          </button>
        </div>

        <section
          className={styles.identitySection}
          aria-label={t("settings.collabIdentity")}
        >
          <form className={styles.identityForm} onSubmit={handleIdentitySubmit}>
            <Input
              label={t("settings.collabIdentityNameLabel")}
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
            <div className={styles.identityActions}>
              {identitySaved ? (
                <p className={styles.identitySaved} role="status">
                  {t("settings.collabIdentitySaved")}
                </p>
              ) : null}
              <Button type="submit" size="sm" variant="secondary">
                {t("settings.collabIdentitySave")}
              </Button>
            </div>
          </form>
        </section>

        {collab.errorKey ? (
          <div className={styles.alert} role="alert">
            <AlertTriangle aria-hidden="true" />
            <div>
              <p>{t(collab.errorKey)}</p>
              {collab.errorKey === "collab.baseUrlMissing" ? (
                <Button variant="secondary" size="sm" onClick={onOpenSettings}>
                  {t("collab.openSettings")}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {view === "create" ? (
          <section className={styles.section} aria-label={t("collab.createTab")}>
            {collab.roomUrl ? (
              <>
                <label className={styles.label} htmlFor="collab-room-url">
                  {t("collab.roomLink")}
                </label>
                <div className={styles.copyRow}>
                  <input
                    id="collab-room-url"
                    className={styles.readonlyInput}
                    value={collab.roomUrl}
                    readOnly
                    spellCheck={false}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={
                      copied === "url" ? (
                        <Check aria-hidden="true" />
                      ) : (
                        <Copy aria-hidden="true" />
                      )
                    }
                    onClick={() => {
                      if (collab.roomUrl) {
                        void copyText(collab.roomUrl, "url");
                      }
                    }}
                  >
                    {copied === "url" ? t("common.copied") : t("common.copy")}
                  </Button>
                </div>
                {collab.roomCode ? (
                  <>
                    <label className={styles.label} htmlFor="collab-room-code">
                      {t("collab.roomCode")}
                    </label>
                    <div className={styles.copyRow}>
                      <input
                        id="collab-room-code"
                        className={cx(styles.readonlyInput, styles.codeInput)}
                        value={collab.roomCode}
                        readOnly
                        spellCheck={false}
                        onFocus={(event) => event.currentTarget.select()}
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={
                          copied === "code" ? (
                            <Check aria-hidden="true" />
                          ) : (
                            <Copy aria-hidden="true" />
                          )
                        }
                        onClick={() => {
                          if (collab.roomCode) {
                            void copyText(collab.roomCode, "code");
                          }
                        }}
                      >
                        {copied === "code" ? t("common.copied") : t("common.copy")}
                      </Button>
                    </div>
                  </>
                ) : null}
                <p className={styles.hint}>{t("collab.qrHint")}</p>
                {copyFailed ? (
                  <p className={styles.copyError} role="status">
                    {t("collab.copyFailed")}
                  </p>
                ) : null}
                <div className={styles.actions}>
                  {active ? (
                    <Button
                      variant="danger"
                      onClick={collab.stop}
                      loading={collab.busy}
                    >
                      {t("collab.stop")}
                    </Button>
                  ) : (
                    <Button onClick={() => void collab.start()} loading={collab.busy}>
                      {t("collab.start")}
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <div className={styles.empty}>
                {collab.busy ? (
                  <LoaderCircle className={styles.spinner} aria-hidden="true" />
                ) : null}
                <p>{t("collab.roomNotReady")}</p>
                <Button
                  variant="secondary"
                  onClick={() => void collab.createRoom()}
                  loading={collab.busy}
                >
                  {t("collab.createRoom")}
                </Button>
              </div>
            )}
          </section>
        ) : (
          <section className={styles.section} aria-label={t("collab.joinTab")}>
            <form className={styles.joinForm} onSubmit={handleJoin}>
              <Input
                label={t("collab.joinLabel")}
                hint={t("collab.joinHint")}
                placeholder={t("collab.joinPlaceholder")}
                value={joinInput}
                onChange={(event) => setJoinInput(event.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              <Button type="submit" loading={collab.busy} disabled={!joinInput.trim()}>
                {t("collab.join")}
              </Button>
            </form>
          </section>
        )}

        {showStatus ? (
          <section
            className={styles.statusSection}
            aria-label={t("collab.statusLabel")}
          >
            <div
              className={cx(
                styles.statusPill,
                (collab.phase === "offline" || collab.phase === "error") &&
                  styles.statusPillWarning,
                collab.phase === "connected" && collab.synced && styles.statusPillOk,
              )}
              role="status"
              aria-live="polite"
            >
              {collab.phase === "connecting" ? (
                <LoaderCircle className={styles.spinner} aria-hidden="true" />
              ) : (
                <Wifi aria-hidden="true" />
              )}
              <span>{t(statusKey(collab))}</span>
            </div>

            {collab.diagnostics ? (
              <p
                className={styles.diagnostics}
                data-testid="collab-diagnostics"
                title={`${collab.diagnostics.relayUrl} · peers=${collab.diagnostics.peers.relayPeers.length}`}
              >
                <span>{`relay=${collab.diagnostics.relay}`}</span>
                <span>{`peers=${collab.diagnostics.peers.relayPeers.length}`}</span>
                <span>{`synced=${collab.diagnostics.synced ? "yes" : "no"}`}</span>
                {collab.diagnostics.error ? (
                  <span>{`error=${collab.diagnostics.error}`}</span>
                ) : null}
              </p>
            ) : null}

            {collab.followingName ? (
              <p className={styles.following}>
                {t("collab.following", { name: collab.followingName })}
              </p>
            ) : null}

            <h4 className={styles.participantsTitle}>
              <Users aria-hidden="true" />
              {t("collab.participants", { count: collab.participants.length })}
            </h4>
            <ul className={styles.participants}>
              {collab.participants.map((participant) => (
                <li key={participant.id}>
                  <button
                    type="button"
                    className={styles.participant}
                    disabled={participant.isSelf}
                    onClick={() =>
                      collab.followParticipant(participant.id, participant.name)
                    }
                    title={
                      participant.isSelf
                        ? t("collab.you")
                        : t("collab.follow", { name: participant.name })
                    }
                  >
                    <span
                      className={styles.participantDot}
                      style={{
                        background: participant.color ?? "var(--action)",
                      }}
                      aria-hidden="true"
                    />
                    <span className={styles.participantName}>{participant.name}</span>
                    {participant.isSelf ? (
                      <span className={styles.youBadge}>{t("collab.you")}</span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Dialog>
  );
}
