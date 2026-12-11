export {
  CollabError,
  MAX_ROOM_KEY_LENGTH,
  ROOM_RESERVATION_ATTEMPTS,
  ROOM_RESERVATION_PATH,
  ROOM_RESERVATION_TIMEOUT_MS,
  buildRoomUrl,
  createReservedRoom,
  createRoom,
  createRoomId,
  createRoomKey,
  encodeBase64Url,
  isLocalDevHostname,
  isRoomId,
  isRoomInfo,
  isRoomKey,
  normalizeBaseUrl,
  parseRoomInput,
  parseRoomInputResult,
  reserveRoomId,
  roomUrlHost,
  signalingUrl,
} from "./room";

export {
  MAX_RELAY_MESSAGE_BYTES,
  MAX_RELAY_PLAINTEXT_BYTES,
  RELAY_FRAME_HEADER_BYTES,
  RELAY_FRAME_VERSION,
  RELAY_IV_BYTES,
  RELAY_MESSAGE_AWARENESS,
  RELAY_MESSAGE_SYNC,
  RELAY_TAG_BYTES,
  RelayProvider,
  decryptRelayFrame,
  deriveRelayKey,
  encodeRelayAppPayload,
  encryptRelayFrame,
  parseRelayFrame,
  relayUrl,
} from "./relay";
export type {
  RelayDiagnostics,
  RelayFrame,
  RelayPeerState,
  RelayProviderOptions,
  RelayStatus,
  RelayTestResult,
} from "./relay";
export type {
  CollabErrorCode,
  CreateReservedRoomResult,
  ParsedRoomInput,
  ReserveRoomOptions,
  RoomInfo,
  RoomInputFailureCode,
  RoomInputParseResult,
  RoomReservationResult,
  RoomReservationStatus,
} from "./room";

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
  CollabDiagnostics,
  CollabPeerState,
  CollabSession,
  CollabSessionOptions,
  CollabSignalingState,
  SignalingTestResult,
} from "./session";

export {
  ALLOWED_ASSET_MIME_TYPES,
  MAX_ASSET_BYTES,
  MAX_ASSETS,
  MAX_ELEMENT_ID_LENGTH,
  MAX_SCENE_BYTES,
  MAX_SCENE_ELEMENTS,
  REMOTE_APPLY_LIMIT,
  REMOTE_APPLY_RETRY_MS,
  REMOTE_APPLY_WINDOW_MS,
  assetMimeType,
  bind,
  bindExcalidraw,
  collectElements,
  consumeRemoteApplyRate,
  createRemoteApplyRateState,
  dataUrlByteLength,
  enforceSceneLimits,
  isAllowedAssetMimeType,
  isValidAsset,
  isValidSceneElement,
  measureElementBytes,
  measureElementsBytes,
  measureYSceneBytes,
  sanitizeYAssets,
  sanitizeYElements,
} from "./excalidraw";
export type {
  ExcalidrawCollaborationBinding,
  PointerUpdatePayload,
  RemoteApplyRateState,
} from "./excalidraw";
