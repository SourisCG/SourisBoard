export const supportedLanguages = ["es", "en"] as const;
export type Language = (typeof supportedLanguages)[number];

const STORAGE_KEY = "sourisboard.share.language";

const es = {
  appName: "SourisBoard",
  appTagline: "Pizarra colaborativa con relay cifrado",
  languageLabel: "Idioma",
  themeToLight: "Cambiar a tema claro",
  themeToDark: "Cambiar a tema oscuro",
  homeTitle: "Pizarra compartida",
  homeBody:
    "Abre un enlace de invitación de SourisBoard para unirte a una sala. Los enlaces incluyen la sala y la clave en el fragmento de la URL.",
  homeHint: "Pide un enlace con el formato https://…/r/<sala>#<clave>.",
  lobbyEyebrow: "Invitación a una pizarra",
  lobbyTitle: "Dibuja juntos, sin cuentas",
  lobbySubtitle:
    "Únete a la pizarra compartida. La conexión pasa por un relay cifrado y la clave de la sala se queda en tu navegador.",
  lobbyRoomLabel: "Sala",
  lobbyNameLabel: "Tu nombre",
  lobbyNamePlaceholder: "Cómo quieres aparecer",
  lobbyJoin: "Entrar en la pizarra",
  lobbyPrivacy:
    "La clave viaja en el fragmento de la URL (#) y nunca se envía al servidor.",
  lobbyNoAccount: "Sin cuentas, sin analíticas y sin almacenamiento en la nube.",
  invalidTitle: "Este enlace no es válido",
  invalidKeyTitle: "Falta la clave de la sala",
  invalidParseTitle: "No pudimos abrir esta sala",
  invalidBody:
    "Los enlaces de SourisBoard tienen el formato https://…/r/<sala>#<clave>. Pide un enlace nuevo a quien te invitó.",
  invalidKeyBody:
    "El enlace no incluye la clave de la sala. Sin ella no se puede descifrar el tráfico del relay ni unirse al tablero.",
  invalidQueryKeyTitle: "La clave está en el lugar equivocado",
  invalidQueryKeyBody:
    "Por seguridad, la clave de la sala solo se acepta en el fragmento del enlace, después de #. Pide un enlace con el formato https://…/r/<sala>#<clave>.",
  invalidInsecureTitle: "Conexión no segura",
  invalidInsecureBody:
    "Los enlaces de sala deben usar https:// (http:// solo se permite en localhost para desarrollo). Abre el enlace con https://.",
  invalidParseBody:
    "Comprueba que copiaste el enlace completo, incluida la parte que empieza por #. Puede que el enlace esté incompleto o haya caducado.",
  invalidRetry: "Reintentar",
  endedTitle: "Sesión finalizada",
  endedBody:
    "Se ha cerrado la conexión y la clave se ha eliminado de la barra de direcciones de esta pestaña. No se ha guardado nada en el servidor.",
  endedAction: "Volver al inicio",
  leftTitle: "Has salido de la pizarra",
  leftBody:
    "La conexión local se ha cerrado. Puedes volver a entrar con el mismo enlace.",
  leftRejoin: "Volver a entrar",
  connectingTitle: "Conectando a la pizarra…",
  connectingBody: "Preparando el documento y buscando participantes.",
  sessionErrorTitle: "No se pudo abrir la pizarra",
  sessionErrorBody:
    "Revisa tu conexión y vuelve a intentarlo. Si el enlace está caducado, pide uno nuevo.",
  sessionRetry: "Reintentar",
  sessionLeave: "Salir",
  statusConnecting: "Conectando",
  statusWaiting: "Esperando participantes",
  statusConnected: "Conectado",
  statusSynced: "Sincronizado",
  statusSignalError: "Sin relay",
  toolbarCopy: "Copiar enlace",
  toolbarParticipants: "Participantes",
  toolbarLeave: "Salir",
  editNameLabel: "Editar tu nombre",
  namePlaceholder: "Tu nombre",
  participantsTitle: "Participantes",
  participantsEmpty: "Aún no hay otros participantes.",
  participantsYou: "Tú",
  participantsFollow: "Seguir",
  participantsFollowing: "Siguiendo",
  participantsStop: "Dejar de seguir",
  participantsClose: "Cerrar participantes",
  followBanner: "Siguiendo a {name}",
  followStop: "Dejar de seguir",
  followWaiting: "Esperando el puntero de {name}…",
  leaveTitle: "¿Salir de la pizarra?",
  leaveBody:
    "Puedes volver a entrar con el mismo enlace. Finalizar elimina la clave de esta pestaña y cierra la sesión.",
  leaveStay: "Seguir en la pizarra",
  leaveExit: "Salir",
  leaveEnd: "Finalizar y borrar enlace",
  signalWarningTitle: "No se pudo conectar al relay de colaboración",
  signalWarningBody:
    "Los cambios siguen siendo locales. Comprueba tu red o vuelve a intentar la conexión.",
  signalRetry: "Reintentar conexión",
  bindError: "No se pudo activar la edición colaborativa.",
  copyError: "No se pudo copiar el enlace.",
  linkCopied: "Enlace copiado",
  footer: "Relay cifrado · Sin cuentas · Sin analíticas",
} as const;

export type MessageKey = keyof typeof es;
type Dictionary = Record<MessageKey, string>;

const en: Dictionary = {
  appName: "SourisBoard",
  appTagline: "Encrypted-relay collaborative whiteboard",
  languageLabel: "Language",
  themeToLight: "Switch to light theme",
  themeToDark: "Switch to dark theme",
  homeTitle: "Shared whiteboard",
  homeBody:
    "Open a SourisBoard invitation link to join a room. Links include the room and the key in the URL fragment.",
  homeHint: "Ask for a link shaped like https://…/r/<room>#<key>.",
  lobbyEyebrow: "Whiteboard invitation",
  lobbyTitle: "Draw together, no accounts needed",
  lobbySubtitle:
    "Join the shared whiteboard. Traffic goes through an encrypted relay and the room key stays in your browser.",
  lobbyRoomLabel: "Room",
  lobbyNameLabel: "Your name",
  lobbyNamePlaceholder: "How you want to appear",
  lobbyJoin: "Join the whiteboard",
  lobbyPrivacy:
    "The key travels in the URL fragment (#) and is never sent to the server.",
  lobbyNoAccount: "No accounts, no analytics, and no cloud storage.",
  invalidTitle: "This link is not valid",
  invalidKeyTitle: "The room key is missing",
  invalidParseTitle: "We could not open this room",
  invalidBody:
    "SourisBoard links look like https://…/r/<room>#<key>. Ask the person who invited you for a new link.",
  invalidKeyBody:
    "The link does not include the room key. Without it, relay traffic cannot be decrypted and the board cannot be joined.",
  invalidQueryKeyTitle: "The room key is in the wrong place",
  invalidQueryKeyBody:
    "For security, the room key is only accepted in the URL fragment after #. Ask for a link shaped like https://…/r/<room>#<key>.",
  invalidInsecureTitle: "Insecure connection",
  invalidInsecureBody:
    "Room links must use https:// (http:// is only allowed on localhost for development). Open the link with https://.",
  invalidParseBody:
    "Check that you copied the complete link, including the part after #. The link may be incomplete or expired.",
  invalidRetry: "Try again",
  endedTitle: "Session ended",
  endedBody:
    "The connection was closed and the key was removed from this tab's address bar. Nothing was stored on the server.",
  endedAction: "Back to start",
  leftTitle: "You left the whiteboard",
  leftBody: "The local connection was closed. You can join again with the same link.",
  leftRejoin: "Join again",
  connectingTitle: "Connecting to the whiteboard…",
  connectingBody: "Preparing the document and looking for participants.",
  sessionErrorTitle: "Could not open the whiteboard",
  sessionErrorBody:
    "Check your connection and try again. If the link has expired, ask for a new one.",
  sessionRetry: "Try again",
  sessionLeave: "Leave",
  statusConnecting: "Connecting",
  statusWaiting: "Waiting for participants",
  statusConnected: "Connected",
  statusSynced: "Synced",
  statusSignalError: "No relay",
  toolbarCopy: "Copy link",
  toolbarParticipants: "Participants",
  toolbarLeave: "Leave",
  editNameLabel: "Edit your name",
  namePlaceholder: "Your name",
  participantsTitle: "Participants",
  participantsEmpty: "There are no other participants yet.",
  participantsYou: "You",
  participantsFollow: "Follow",
  participantsFollowing: "Following",
  participantsStop: "Stop following",
  participantsClose: "Close participants",
  followBanner: "Following {name}",
  followStop: "Stop following",
  followWaiting: "Waiting for {name}'s pointer…",
  leaveTitle: "Leave the whiteboard?",
  leaveBody:
    "You can rejoin with the same link. End removes the key from this tab and closes the session.",
  leaveStay: "Stay in the whiteboard",
  leaveExit: "Leave",
  leaveEnd: "End and remove link",
  signalWarningTitle: "Could not connect to the collaboration relay",
  signalWarningBody:
    "Changes stay local. Check your network or try connecting again.",
  signalRetry: "Retry connection",
  bindError: "Collaborative editing could not be enabled.",
  copyError: "The link could not be copied.",
  linkCopied: "Link copied",
  footer: "Encrypted relay · No accounts · No analytics",
};

export const messages: Record<Language, Dictionary> = { es, en };

export type Translator = (
  key: MessageKey,
  variables?: Record<string, string | number>,
) => string;

export function isLanguage(value: string | null): value is Language {
  return supportedLanguages.includes(value as Language);
}

export function detectLanguage(): Language {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    stored = null;
  }
  if (isLanguage(stored)) {
    return stored;
  }

  const candidates = [navigator.language, ...navigator.languages];
  for (const candidate of candidates) {
    const normalized = candidate.toLowerCase();
    if (normalized.startsWith("es")) {
      return "es";
    }
    if (normalized.startsWith("en")) {
      return "en";
    }
  }
  return "es";
}

export function storeLanguage(language: Language): void {
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    return;
  }
}

export function translate(
  language: Language,
  key: MessageKey,
  variables?: Record<string, string | number>,
): string {
  const template = messages[language][key];
  if (!variables) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = variables[name];
    return value === undefined ? match : String(value);
  });
}
