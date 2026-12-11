import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import type { DrawingCollabController } from "@/features/drawings/useDrawingCollab";
import { CollaborationDialog } from "@/features/drawings/CollaborationDialog";

const clipboardWrite = vi.fn<(value: string) => Promise<void>>();

function createCollab(
  overrides: Partial<DrawingCollabController> = {},
): DrawingCollabController {
  return {
    phase: "idle",
    synced: false,
    diagnostics: null,
    busy: false,
    participants: [],
    followingName: null,
    room: null,
    roomUrl: null,
    roomCode: null,
    baseUrl: null,
    errorKey: null,
    createRoom: vi.fn().mockResolvedValue(undefined),
    joinRoom: vi.fn().mockResolvedValue(undefined),
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn(),
    testSignaling: vi.fn().mockResolvedValue({
      ok: true,
      state: "connected",
      latencyMs: 10,
      error: null,
    }),
    followParticipant: vi.fn(),
    onPointerUpdate: vi.fn(),
    onUserFollow: vi.fn(),
    ...overrides,
  };
}

function renderDialog(
  collab: DrawingCollabController,
  overrides: Partial<{
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onOpenSettings: () => void;
  }> = {},
) {
  const onOpenChange = overrides.onOpenChange ?? vi.fn();
  const onOpenSettings = overrides.onOpenSettings ?? vi.fn();

  const view = render(
    <CollaborationDialog
      open={overrides.open ?? true}
      onOpenChange={onOpenChange}
      collab={collab}
      onOpenSettings={onOpenSettings}
    />,
  );

  return { ...view, onOpenChange, onOpenSettings };
}

beforeEach(async () => {
  clipboardWrite.mockReset();
  clipboardWrite.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: clipboardWrite },
  });
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await i18n.changeLanguage("en");
});

describe("CollaborationDialog", () => {
  it("renders the create tab with the existing room link and code", () => {
    const collab = createCollab({
      roomUrl: "https://collab.example.com/r/room-id#room-key",
      roomCode: "room-id:room-key",
    });

    renderDialog(collab);

    const dialog = screen.getByRole("dialog", { name: "Live collaboration" });
    expect(dialog).toHaveAccessibleDescription(
      "Share this drawing with other SourisBoard windows or the web room page in real time.",
    );
    expect(screen.getByRole("button", { name: "Create room" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByRole("button", { name: "Join room", pressed: false }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByLabelText("Room link")).toHaveValue(
      "https://collab.example.com/r/room-id#room-key",
    );
    expect(screen.getByLabelText("Room code")).toHaveValue("room-id:room-key");
    expect(screen.getByRole("button", { name: "Start collaborating" })).toBeEnabled();
    expect(collab.createRoom).not.toHaveBeenCalled();
  });

  it("automatically requests a room and can retry from the empty state", async () => {
    const user = userEvent.setup();
    const collab = createCollab();

    renderDialog(collab);

    await waitFor(() => {
      expect(collab.createRoom).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.getByText("Create a room to get a shareable link."),
    ).toBeInTheDocument();

    const createSection = screen.getByRole("region", { name: "Create room" });
    await user.click(
      within(createSection).getByRole("button", { name: "Create room" }),
    );

    expect(collab.createRoom).toHaveBeenCalledTimes(2);
  });

  it("shows a base URL error and opens settings", async () => {
    const user = userEvent.setup();
    const collab = createCollab({
      errorKey: "collab.baseUrlMissing",
      roomUrl: "https://collab.example.com/r/room-id#key",
    });
    const { onOpenSettings } = renderDialog(collab);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "Set a collaboration server in Settings before creating or joining a room.",
    );

    await user.click(within(alert).getByRole("button", { name: "Open settings" }));

    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("shows other collaboration errors without the settings shortcut", () => {
    renderDialog(
      createCollab({
        errorKey: "collab.invalidRoom",
        roomUrl: "https://collab.example.com/r/room-id#key",
      }),
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "That room link or code is not valid. Check that the full link includes the key after #.",
    );
    expect(
      screen.queryByRole("button", { name: "Open settings" }),
    ).not.toBeInTheDocument();
  });

  it("copies the room link and code to the clipboard", async () => {
    renderDialog(
      createCollab({
        roomUrl: "https://collab.example.com/r/room-id#room-key",
        roomCode: "room-id:room-key",
      }),
    );

    const copyButtons = screen.getAllByRole("button", { name: "Copy" });
    expect(copyButtons).toHaveLength(2);

    fireEvent.click(copyButtons[0]!);

    await waitFor(() => {
      expect(clipboardWrite).toHaveBeenCalledWith(
        "https://collab.example.com/r/room-id#room-key",
      );
    });
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Copy" })[0]!);

    await waitFor(() => {
      expect(clipboardWrite).toHaveBeenCalledWith("room-id:room-key");
    });
  });

  it("reports a clipboard failure", async () => {
    clipboardWrite.mockRejectedValueOnce(new Error("denied"));
    renderDialog(
      createCollab({
        roomUrl: "https://collab.example.com/r/room-id#room-key",
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    expect(
      await screen.findByText(
        "Could not copy automatically. Select the text and copy it manually.",
      ),
    ).toBeInTheDocument();
  });

  it("starts and stops the collaboration session", async () => {
    const user = userEvent.setup();
    const start = vi.fn().mockResolvedValue(undefined);
    const stop = vi.fn();
    const { rerender } = renderDialog(
      createCollab({
        roomUrl: "https://collab.example.com/r/room-id#key",
        start,
        stop,
      }),
    );

    await user.click(screen.getByRole("button", { name: "Start collaborating" }));
    expect(start).toHaveBeenCalledTimes(1);

    rerender(
      <CollaborationDialog
        open
        onOpenChange={vi.fn()}
        collab={createCollab({
          phase: "connected",
          synced: true,
          roomUrl: "https://collab.example.com/r/room-id#key",
          start,
          stop,
        })}
        onOpenSettings={vi.fn()}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Synced with participants");
    await user.click(screen.getByRole("button", { name: "Stop collaborating" }));
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["connecting", false, "Connecting to relay…"],
    ["connected", false, "Connected. Waiting for participants…"],
    ["connected", true, "Synced with participants"],
    [
      "offline",
      false,
      "Relay or network offline. Changes stay local until the connection returns.",
    ],
  ] as const)("renders the %s status (synced: %s)", (phase, synced, label) => {
    renderDialog(
      createCollab({
        phase,
        synced,
        roomUrl: "https://collab.example.com/r/room-id#key",
      }),
    );

    expect(screen.getByRole("status")).toHaveTextContent(label);
  });

  it("shows signaling diagnostics without leaking the room key", () => {
    renderDialog(
      createCollab({
        phase: "connected",
        roomUrl: "https://collab.example.com/r/room-id#room-key",
        diagnostics: {
          roomId: "room-id",
          relayUrl: "wss://collab.example.com/sync/room-id",
          relay: "connected",
          signalingUrl: "wss://collab.example.com/sync/room-id",
          signaling: "connected",
          signal: "connected",
          peers: { relayPeers: ["peer-a"] },
          synced: false,
          error: null,
          online: true,
        },
      }),
    );

    const diagnostics = screen.getByTestId("collab-diagnostics");
    expect(diagnostics).toHaveTextContent("relay=connected");
    expect(diagnostics).toHaveTextContent("peers=1");
    expect(diagnostics).toHaveTextContent("synced=no");
    expect(diagnostics).not.toHaveTextContent("room-key");
  });

  it("shows signaling errors in the diagnostics detail", () => {
    renderDialog(
      createCollab({
        phase: "offline",
        roomUrl: "https://collab.example.com/r/room-id#room-key",
        diagnostics: {
          roomId: "room-id",
          relayUrl: "wss://collab.example.com/sync/room-id",
          relay: "error",
          signalingUrl: "wss://collab.example.com/sync/room-id",
          signaling: "error",
          signal: "error",
          peers: { relayPeers: [] },
          synced: false,
          error: "relay_socket_error",
          online: true,
        },
      }),
    );

    expect(screen.getByTestId("collab-diagnostics")).toHaveTextContent(
      "error=relay_socket_error",
    );
  });

  it("submits a room link or code from the join tab", async () => {
    const user = userEvent.setup();
    const joinRoom = vi.fn().mockResolvedValue(undefined);
    renderDialog(
      createCollab({
        joinRoom,
        roomUrl: "https://collab.example.com/r/room-id#key",
      }),
    );

    await user.click(screen.getByRole("button", { name: "Join room", pressed: false }));

    const joinSection = screen.getByRole("region", { name: "Join room" });
    const input = within(joinSection).getByLabelText("Room link or code");
    const submit = within(joinSection).getByRole("button", {
      name: "Join room",
    });
    expect(submit).toBeDisabled();

    await user.type(input, "room-id:room-key{Enter}");

    expect(joinRoom).toHaveBeenCalledWith("room-id:room-key");
  });

  it("does not submit an empty join form", async () => {
    const user = userEvent.setup();
    const joinRoom = vi.fn().mockResolvedValue(undefined);
    renderDialog(
      createCollab({
        joinRoom,
        roomUrl: "https://collab.example.com/r/room-id#key",
      }),
    );

    await user.click(screen.getByRole("button", { name: "Join room", pressed: false }));
    const joinSection = screen.getByRole("region", { name: "Join room" });
    const submit = within(joinSection).getByRole("button", {
      name: "Join room",
    });

    await user.click(submit);
    expect(joinRoom).not.toHaveBeenCalled();

    await user.type(within(joinSection).getByLabelText("Room link or code"), "   ");
    expect(submit).toBeDisabled();
  });

  it("lists participants, follows other users, and marks the local user", async () => {
    const user = userEvent.setup();
    const followParticipant = vi.fn();
    renderDialog(
      createCollab({
        phase: "connected",
        synced: true,
        roomUrl: "https://collab.example.com/r/room-id#key",
        followingName: "Alice",
        participants: [
          {
            id: "1",
            name: "Alice",
            color: "#ff0000",
            isSelf: false,
          },
          {
            id: "2",
            name: "You",
            color: null,
            isSelf: true,
          },
        ],
        followParticipant,
      }),
    );

    expect(
      screen.getByRole("heading", { name: "Participants (2)" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Following Alice")).toBeInTheDocument();

    const alice = screen.getByRole("button", { name: "Alice" });
    expect(alice).toHaveAttribute("title", "Follow Alice");
    await user.click(alice);

    expect(followParticipant).toHaveBeenCalledWith("1", "Alice");

    const self = screen.getByRole("button", { name: /You/ });
    expect(self).toBeDisabled();
  });

  it("closes from the footer button", async () => {
    const user = userEvent.setup();
    const { onOpenChange } = renderDialog(
      createCollab({
        roomUrl: "https://collab.example.com/r/room-id#key",
      }),
    );

    const closeButtons = screen.getAllByRole("button", { name: "Close" });
    await user.click(closeButtons[closeButtons.length - 1]!);

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("renders the collaboration UI in Spanish", async () => {
    await i18n.changeLanguage("es");
    renderDialog(
      createCollab({
        roomUrl: "https://collab.example.com/r/room-id#key",
        roomCode: "room-id:room-key",
      }),
    );

    expect(
      screen.getByRole("dialog", { name: "Colaboración en vivo" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Enlace de la sala")).toHaveValue(
      "https://collab.example.com/r/room-id#key",
    );
    expect(
      screen.getByRole("button", { name: "Empezar a colaborar" }),
    ).toBeInTheDocument();
  });
});
