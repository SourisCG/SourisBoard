import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as TauriModule from "@/shared/lib/tauri";
import type { VaultSummary } from "@/shared/lib/tauri";
import i18n from "@/i18n";
import { Onboarding } from "@/features/onboarding/Onboarding";
import type { OnboardingProps } from "@/features/onboarding/Onboarding";

const tauriState = vi.hoisted(() => ({ isTauri: true }));

vi.mock("@/shared/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof TauriModule>();

  return {
    ...actual,
    get isTauri() {
      return tauriState.isTauri;
    },
  };
});

const vaults: VaultSummary[] = [
  {
    id: "1",
    name: "Alpha",
    path: "/home/souris/Vaults/Alpha",
    lastOpenedAt: "2026-01-15T10:00:00.000Z",
  },
  {
    id: "2",
    name: "Beta",
    path: "/home/souris/Vaults/Beta",
    lastOpenedAt: "2026-01-14T10:00:00.000Z",
  },
  {
    id: "3",
    name: "Gamma",
    path: "/home/souris/Vaults/Gamma",
    lastOpenedAt: "2026-01-13T10:00:00.000Z",
  },
  {
    id: "4",
    name: "Delta",
    path: "/home/souris/Vaults/Delta",
    lastOpenedAt: "2026-01-12T10:00:00.000Z",
  },
  {
    id: "5",
    name: "Epsilon",
    path: "/home/souris/Vaults/Epsilon",
    lastOpenedAt: "2026-01-11T10:00:00.000Z",
  },
  {
    id: "6",
    name: "Zeta",
    path: "/home/souris/Vaults/Zeta",
    lastOpenedAt: "2026-01-10T10:00:00.000Z",
  },
];

function renderOnboarding(overrides: Partial<OnboardingProps> = {}) {
  const callbacks = {
    onCreateDefault: vi.fn(),
    onCreateCustom: vi.fn(),
    onOpenExisting: vi.fn(),
    onOpenVault: vi.fn(),
  };

  render(
    <Onboarding
      vaults={vaults}
      defaultPath="/home/souris/SourisBoard"
      busy={false}
      errorCode={null}
      {...callbacks}
      {...overrides}
    />,
  );

  return callbacks;
}

beforeEach(async () => {
  tauriState.isTauri = true;
  await i18n.changeLanguage("en");
});

describe("Onboarding", () => {
  it("renders the title, actions, default path and recent vaults", () => {
    renderOnboarding();

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "SourisBoard",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create default vault" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open vault" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create vault" })).toBeInTheDocument();
    expect(
      screen.getByText("It will be created at /home/souris/SourisBoard"),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Recent vaults" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Alpha/ })).toBeInTheDocument();
    expect(screen.getByText("/home/souris/Vaults/Alpha")).toBeInTheDocument();
  });

  it("only shows the five most recent vaults inline and opens the organized Vaults menu for all vaults", async () => {
    const user = userEvent.setup();
    renderOnboarding();

    expect(screen.getByText("Epsilon")).toBeInTheDocument();
    expect(screen.queryByText("Zeta")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "View all 6 vaults" }));
    const dialog = await screen.findByRole("dialog", { name: "Vaults" });
    expect(screen.getByText("Zeta")).toBeInTheDocument();
    expect(dialog).toBeInTheDocument();
  });

  it("shows an empty state when there are no recent vaults", () => {
    renderOnboarding({ vaults: [] });

    expect(screen.getByText("No recent vaults yet.")).toBeInTheDocument();
  });

  it("fires the create and open action callbacks", async () => {
    const user = userEvent.setup();
    const callbacks = renderOnboarding();

    await user.click(screen.getByRole("button", { name: "Create default vault" }));
    await user.click(screen.getByRole("button", { name: "Open vault" }));
    await user.click(screen.getByRole("button", { name: "Create vault" }));

    expect(callbacks.onCreateDefault).toHaveBeenCalledTimes(1);
    expect(callbacks.onOpenExisting).toHaveBeenCalledTimes(1);
    expect(callbacks.onCreateCustom).toHaveBeenCalledTimes(1);
  });

  it("opens a recent vault with its summary", async () => {
    const user = userEvent.setup();
    const callbacks = renderOnboarding();

    await user.click(screen.getByRole("button", { name: /Alpha/ }));

    expect(callbacks.onOpenVault).toHaveBeenCalledWith(vaults[0]);
  });

  it("disables the vault actions and warns outside Tauri", async () => {
    const user = userEvent.setup();
    tauriState.isTauri = false;
    const callbacks = renderOnboarding();

    expect(screen.getByRole("status")).toHaveTextContent(
      "This feature is only available in the desktop app.",
    );

    const createDefault = screen.getByRole("button", {
      name: "Create default vault",
    });
    const openExisting = screen.getByRole("button", { name: "Open vault" });
    const createCustom = screen.getByRole("button", { name: "Create vault" });

    expect(createDefault).toBeDisabled();
    expect(openExisting).toBeDisabled();
    expect(createCustom).toBeDisabled();

    await user.click(createDefault);
    await user.click(openExisting);
    await user.click(createCustom);

    expect(callbacks.onCreateDefault).not.toHaveBeenCalled();
    expect(callbacks.onOpenExisting).not.toHaveBeenCalled();
    expect(callbacks.onCreateCustom).not.toHaveBeenCalled();
  });

  it("shows loading and disables actions while busy", () => {
    renderOnboarding({ busy: true });

    const createDefault = screen.getByRole("button", {
      name: "Create default vault",
    });

    expect(createDefault).toBeDisabled();
    expect(createDefault).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Open vault" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Create vault" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Alpha/ })).toBeDisabled();
  });

  it("renders a translated error alert", () => {
    renderOnboarding({ errorCode: "vaultExists" });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "A vault already exists in that folder.",
    );
  });
});
