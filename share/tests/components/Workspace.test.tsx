import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Doc } from "yjs";
import { Awareness } from "y-protocols/awareness";
import { translate } from "../../src/i18n";
import type { CollabSession } from "../../src/collab";
import type * as CollabModule from "../../src/collab";
import type * as ProfileModule from "../../src/profile";
import type { ValidShareLink } from "../../src/room";
import { Workspace } from "../../src/components/Workspace";

const mocks = vi.hoisted(() => ({
  createShareSession: vi.fn(),
  bindShareExcalidraw: vi.fn(() => ({
    onPointerUpdate: vi.fn(),
    followUser: vi.fn(),
    unfollowUser: vi.fn(),
    destroy: vi.fn(),
  })),
  storeName: vi.fn(),
}));

vi.mock("../../src/collab", async (importOriginal) => {
  const actual = await importOriginal<typeof CollabModule>();
  return {
    ...actual,
    createShareSession: mocks.createShareSession,
    bindShareExcalidraw: mocks.bindShareExcalidraw,
  };
});

vi.mock("../../src/profile", async (importOriginal) => {
  const actual = await importOriginal<typeof ProfileModule>();
  return { ...actual, storeName: mocks.storeName };
});

vi.mock("@excalidraw/excalidraw", () => ({
  Excalidraw: () => <div data-testid="excalidraw" />,
}));

const LINK: ValidShareLink = {
  status: "valid",
  room: { roomId: "A1b2C3d4E5f6G7h8", roomKey: "e2e-test-room-key" },
  roomId: "A1b2C3d4E5f6G7h8",
  canonicalUrl:
    "https://example.test/r/A1b2C3d4E5f6G7h8#e2e-test-room-key",
};

const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
  translate("en", key, vars);

interface RenderedWorkspace {
  session: CollabSession;
  awareness: Awareness;
}

function renderWorkspace(userName = "Alice"): RenderedWorkspace {
  const doc = new Doc();
  const awareness = new Awareness(doc);
  const session = {
    provider: {},
    awareness,
    synced: true,
    status: "connected",
    onSynced: () => () => {},
    onStatus: () => () => {},
    onPeers: () => () => {},
    onDiagnostics: () => () => {},
    getDiagnostics: vi.fn(),
    testSignaling: vi.fn(),
    destroy: vi.fn(),
  } as unknown as CollabSession;

  mocks.createShareSession.mockImplementation(
    async (options: { user: { id?: string; name: string; color?: string } }) => {
      awareness.setLocalStateField("user", {
        id: options.user.id,
        name: userName,
        color: options.user.color,
      });
      return session;
    },
  );

  render(
    <Workspace
      link={LINK}
      userName={userName}
      language="en"
      theme="light"
      t={t}
      onChangeLanguage={() => {}}
      onToggleTheme={() => {}}
      onLeave={() => {}}
      onEnd={() => {}}
    />,
  );

  return { session, awareness };
}

async function findNameChip(header: HTMLElement): Promise<HTMLElement> {
  return waitFor(
    () => {
      const chip = within(header)
        .getAllByRole("button")
        .find((button) =>
          /Alice/i.test(
            `${button.textContent ?? ""} ${button.getAttribute("aria-label") ?? ""}`,
          ),
        );
      if (!chip) {
        throw new Error("No editable display-name chip found in the room header");
      }
      return chip;
    },
    { timeout: 2_000 },
  );
}

async function openNameEditor(
  user: ReturnType<typeof userEvent.setup>,
): Promise<HTMLInputElement> {
  const header = await screen.findByRole("banner");
  await user.click(await findNameChip(header));
  const input = await within(header).findByRole("textbox");
  return input as HTMLInputElement;
}

describe("Workspace display name editing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it("shows the local display name as an editable chip in the room header", async () => {
    renderWorkspace("Alice");

    const header = await screen.findByRole("banner");
    const chip = await findNameChip(header);

    expect(chip).toBeVisible();
  });

  it("persists the name on Enter and updates awareness in place", async () => {
    const user = userEvent.setup();
    const { session, awareness } = renderWorkspace("Alice");

    const input = await openNameEditor(user);
    expect(input).toHaveValue("Alice");

    await user.clear(input);
    await user.type(input, "Alicia{Enter}");

    await waitFor(() => {
      expect(mocks.storeName).toHaveBeenCalledWith("Alicia");
    });
    await waitFor(() => {
      expect(awareness.getLocalState()?.user?.name).toBe("Alicia");
    });

    // Renaming must not tear down and recreate the collaboration session.
    expect(mocks.createShareSession).toHaveBeenCalledTimes(1);
    expect(session.destroy).not.toHaveBeenCalled();
  });

  it("persists the name on blur and updates awareness in place", async () => {
    const user = userEvent.setup();
    const { session, awareness } = renderWorkspace("Alice");

    const input = await openNameEditor(user);
    await user.clear(input);
    await user.type(input, "Alicia");
    await user.tab();

    await waitFor(() => {
      expect(mocks.storeName).toHaveBeenCalledWith("Alicia");
    });
    await waitFor(() => {
      expect(awareness.getLocalState()?.user?.name).toBe("Alicia");
    });

    expect(mocks.createShareSession).toHaveBeenCalledTimes(1);
    expect(session.destroy).not.toHaveBeenCalled();
  });
});
