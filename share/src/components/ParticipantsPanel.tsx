import type { Translator } from "../i18n";
import type { Participant } from "../collab";
import { Icon } from "./Icon";

export interface ParticipantsPanelProps {
  participants: Participant[];
  followId: string | null;
  t: Translator;
  onToggleFollow: (id: string) => void;
  onClose: () => void;
}

export function ParticipantsPanel({
  participants,
  followId,
  t,
  onToggleFollow,
  onClose,
}: ParticipantsPanelProps) {
  const remoteCount = participants.filter((participant) => !participant.isSelf).length;

  return (
    <aside className="participants-panel" aria-label={t("participantsTitle")}>
      <header className="panel-header">
        <h2>{t("participantsTitle")}</h2>
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label={t("participantsClose")}
          title={t("participantsClose")}
        >
          <Icon name="close" size={18} />
        </button>
      </header>

      <ul className="participant-list">
        {participants.map((participant) => {
          const following = followId === participant.socketId;
          return (
            <li key={participant.socketId} className="participant">
              <span
                className="participant-avatar"
                style={{ backgroundColor: participant.color }}
                aria-hidden="true"
              >
                {participant.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="participant-meta">
                <span className="participant-name">{participant.name}</span>
                {participant.isSelf ? (
                  <span className="participant-badge">{t("participantsYou")}</span>
                ) : null}
              </span>
              {participant.isSelf ? null : (
                <button
                  type="button"
                  className={`button button-small${following ? " button-active" : ""}`}
                  onClick={() => onToggleFollow(participant.socketId)}
                  aria-pressed={following}
                >
                  <Icon name={following ? "eyeOff" : "eye"} size={15} />
                  {following ? t("participantsFollowing") : t("participantsFollow")}
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {remoteCount === 0 ? (
        <p className="panel-empty">{t("participantsEmpty")}</p>
      ) : null}
    </aside>
  );
}
