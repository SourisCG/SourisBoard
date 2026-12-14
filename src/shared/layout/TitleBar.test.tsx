import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { TitleBar } from "@/shared/layout/TitleBar";

const windowControls = vi.hoisted(() => ({
  maximized: false,
  minimize: vi.fn(),
  toggleMaximize: vi.fn(),
  close: vi.fn(),
}));

vi.mock("@/shared/lib/window", () => ({
  useWindowControls: () => windowControls,
}));

beforeEach(async () => {
  windowControls.maximized = false;
  windowControls.minimize.mockClear();
  windowControls.toggleMaximize.mockClear();
  windowControls.close.mockClear();
  await i18n.changeLanguage("en");
});

describe("TitleBar", () => {
  it("renders the app name and the active vault name", () => {
    render(<TitleBar vaultName="Personal" />);

    expect(screen.getByText("SourisBoard")).toBeInTheDocument();
    expect(screen.getByText("Personal")).toBeInTheDocument();
  });

  it("renders the brand logo and app wordmark in the drag region", () => {
    render(<TitleBar vaultName="Personal" />);

    const wordmark = screen.getByText("SourisBoard");
    const dragRegion = wordmark.closest("[data-tauri-drag-region]");

    expect(dragRegion).not.toBeNull();
    expect(dragRegion).toHaveTextContent("SourisBoard");
    const logo = dragRegion?.querySelector("svg");
    expect(logo).not.toBeNull();
    expect(logo).toHaveAttribute("aria-hidden", "true");
  });

  it("exposes labelled window controls and wires their callbacks", async () => {
    const user = userEvent.setup();
    render(<TitleBar />);

    const minimize = screen.getByRole("button", { name: "Minimize" });
    const maximize = screen.getByRole("button", { name: "Maximize" });
    const close = screen.getByRole("button", { name: "Close" });

    for (const button of [minimize, maximize, close]) {
      expect(button).toHaveAttribute("aria-label");
    }

    await user.click(minimize);
    await user.click(maximize);
    await user.click(close);

    expect(windowControls.minimize).toHaveBeenCalledTimes(1);
    expect(windowControls.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(windowControls.close).toHaveBeenCalledTimes(1);
  });

  it("shows the restore label when the window is maximized", () => {
    windowControls.maximized = true;
    render(<TitleBar />);

    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Maximize" })).not.toBeInTheDocument();
  });

  it("renders a vaults menu button outside the drag region when onOpenVaults is provided", async () => {
    const user = userEvent.setup();
    const onOpenVaults = vi.fn();
    render(<TitleBar vaultName="Personal" onOpenVaults={onOpenVaults} vaultCount={12} />);

    const vaultsBtn = screen.getByRole("button", { name: "Open vaults menu" });
    expect(vaultsBtn).toHaveTextContent("Vaults");
    expect(vaultsBtn).toHaveTextContent("12");
    expect(vaultsBtn.closest("[data-tauri-drag-region]")).toBeNull();

    const dragRegion = screen.getByText("SourisBoard").closest("[data-tauri-drag-region]");
    expect(dragRegion?.querySelectorAll("svg")).toHaveLength(1);

    await user.click(vaultsBtn);
    expect(onOpenVaults).toHaveBeenCalledTimes(1);
  });

  it("renders the VS Code-style Drive sync indicator pill and menu actions", async () => {
    const user = userEvent.setup();
    const onSync = vi.fn();
    const onPull = vi.fn();
    const onPush = vi.fn();
    const onCheck = vi.fn();
    const onOpenDrive = vi.fn();

    render(
      <TitleBar
        vaultName="Personal"
        driveSync={{
          incoming: 2,
          outgoing: 1,
          conflicts: 0,
          syncing: false,
          checking: false,
          offline: false,
          onSync,
          onPull,
          onPush,
          onCheck,
          onOpenDrive,
        }}
      />,
    );

    const pill = screen.getByRole("button", {
      name: "Google Drive sync: 2 incoming, 1 outgoing",
    });
    expect(pill).toHaveTextContent("2↓ 1↑");
    expect(pill.closest("[data-tauri-drag-region]")).toBeNull();

    await user.click(pill);
    await user.click(await screen.findByRole("menuitem", { name: /Pull from Drive/ }));
    expect(onPull).toHaveBeenCalledTimes(1);

    await user.click(pill);
    await user.click(await screen.findByRole("menuitem", { name: /Push to Drive/ }));
    expect(onPush).toHaveBeenCalledTimes(1);

    await user.click(pill);
    await user.click(await screen.findByRole("menuitem", { name: /Sync \(Pull & Push\)/ }));
    expect(onSync).toHaveBeenCalledTimes(1);

    await user.click(pill);
    await user.click(await screen.findByRole("menuitem", { name: /Check changes/ }));
    expect(onCheck).toHaveBeenCalledTimes(1);

    await user.click(pill);
    await user.click(await screen.findByRole("menuitem", { name: /Open Google Drive/ }));
    expect(onOpenDrive).toHaveBeenCalledTimes(1);
  });

  it("marks the Drive sync pill as alert when hasError is true or conflicts exist", () => {
    const { rerender } = render(
      <TitleBar
        vaultName="Personal"
        driveSync={{
          incoming: 0,
          outgoing: 0,
          conflicts: 0,
          hasError: true,
          syncing: false,
          checking: false,
          offline: false,
          onSync: vi.fn(),
          onPull: vi.fn(),
          onPush: vi.fn(),
          onCheck: vi.fn(),
          onOpenDrive: vi.fn(),
        }}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Google Drive sync: 0 incoming, 0 outgoing" }),
    ).toHaveAttribute("data-state", "alert");

    rerender(
      <TitleBar
        vaultName="Personal"
        driveSync={{
          incoming: 0,
          outgoing: 0,
          conflicts: 1,
          hasError: false,
          syncing: false,
          checking: false,
          offline: false,
          onSync: vi.fn(),
          onPull: vi.fn(),
          onPush: vi.fn(),
          onCheck: vi.fn(),
          onOpenDrive: vi.fn(),
        }}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Google Drive sync: 0 incoming, 0 outgoing" }),
    ).toHaveAttribute("data-state", "alert");
  });
});
