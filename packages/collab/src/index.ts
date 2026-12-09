export {
  CollabError,
  MAX_ROOM_KEY_LENGTH,
  buildRoomUrl,
  createRoom,
  createRoomId,
  createRoomKey,
  encodeBase64Url,
  isRoomId,
  isRoomInfo,
  isRoomKey,
  normalizeBaseUrl,
  parseRoomInput,
  signalingUrl,
} from "./room";
export type { CollabErrorCode, RoomInfo } from "./room";

export { colorToHex, normalizeCollabUser, setLocalCollabUser } from "./presence";
export type {
  CollabColor,
  CollabUser,
  CollabUserState,
  PresenceUser,
} from "./presence";

export { DEFAULT_STUN_SERVER, createCollabDoc, createCollabSession } from "./session";
export type {
  CollabConnectionStatus,
  CollabPeerState,
  CollabSession,
  CollabSessionOptions,
} from "./session";

export { bind, bindExcalidraw } from "./excalidraw";
export type {
  ExcalidrawCollaborationBinding,
  PointerUpdatePayload,
} from "./excalidraw";
