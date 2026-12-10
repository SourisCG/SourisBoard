import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import type { ThemePreference } from "@/lib/theme";
import { SettingsDialog } from "./SettingsDialog";

function renderDialog(
  theme: ThemePreference,
  overrides: Partial<{
    onOpenChange: (open: boolean) => void;
    onThemeChange: (theme: ThemePreference) => void;
  }> = {},
) {
  const onOpenChange = overrides.onOpenChange ?? vi.fn();
  const onThemeChange = overrides.onThemeChange ?? vi.fn();

  const result = render(
    <SettingsDialog
      open
      onOpenChange={onOpenChange}
      theme={theme}
      onThemeChange={onThemeChange}
    />,
  );

  return { ...result, onOpenChange, onThemeChange };
}

beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await i18n.changeLanguage("en");
  localStorage.clear();
});

describe("SettingsDialog", () => {
  it("renders an accessible dialog with settings sections", () => {
    renderDialog("system");

    const dialog = screen.getByRole("dialog", { name: "Settings" });
    expect(dialog).toHaveAccessibleDescription("Appearance");
    expect(screen.getByRole("heading", { name: "Theme" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Language" })).toBeInTheDocument();
    expect(screen.getByText(/Version \d+\.\d+\.\d+/)).toBeInTheDocument();
  });

  it("reflects the current theme with aria-pressed and calls onThemeChange", async () => {
    const user = userEvent.setup();
    const { onThemeChange, rerender } = renderDialog("dark");

    expect(screen.getByRole("button", { name: "System" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Light" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(screen.getByRole("button", { name: "Light" }));
    expect(onThemeChange).toHaveBeenCalledWith("light");

    rerender(
      <SettingsDialog
        open
        onOpenChange={vi.fn()}
        theme="light"
        onThemeChange={onThemeChange}
      />,
    );

    expect(screen.getByRole("button", { name: "Light" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("changes the language and updates the pressed language button", async () => {
    const user = userEvent.setup();
    const changeLanguage = vi.spyOn(i18n, "changeLanguage");
    renderDialog("system");

    expect(screen.getByRole("button", { name: "English" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(screen.getByRole("button", { name: "Español" }));

    expect(changeLanguage).toHaveBeenCalledWith("es");
    expect(localStorage.getItem("sourisboard.language")).toBe("es");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Español" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    await user.click(screen.getByRole("button", { name: "English" }));

    expect(changeLanguage).toHaveBeenCalledWith("en");
    expect(localStorage.getItem("sourisboard.language")).toBe("en");
  });

  it("closes from the footer button", async () => {
    const user = userEvent.setup();
    const { onOpenChange } = renderDialog("system");

    await user.click(screen.getByRole("button", { name: "Close settings" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("saves a normalized collaboration server and clears it", async () => {
    const user = userEvent.setup();
    renderDialog("system");

    const input = screen.getByRole("textbox", {
      name: "Collaboration server",
    });
    await user.type(input, "https://collab.example.com/some/path");
    await user.click(screen.getByRole("button", { name: "Save server" }));

    expect(localStorage.getItem("sourisboard.collab.baseUrl")).toBe(
      "https://collab.example.com",
    );
    expect(input).toHaveValue("https://collab.example.com");
    expect(screen.getByRole("status")).toHaveTextContent("Collaboration server saved.");

    await user.clear(input);
    await user.click(screen.getByRole("button", { name: "Save server" }));

    expect(localStorage.getItem("sourisboard.collab.baseUrl")).toBeNull();
    expect(input).toHaveValue("");
    expect(screen.getByRole("status")).toHaveTextContent("Collaboration server saved.");
  });

  it("prefills the stored collaboration server", () => {
    localStorage.setItem("sourisboard.collab.baseUrl", "https://stored.example.com");
    renderDialog("system");

    expect(screen.getByRole("textbox", { name: "Collaboration server" })).toHaveValue(
      "https://stored.example.com",
    );
  });

  it("rejects insecure remote HTTP collaboration servers", async () => {
    const user = userEvent.setup();
    renderDialog("system");

    const input = screen.getByRole("textbox", {
      name: "Collaboration server",
    });
    await user.type(input, "http://collab.example.com");
    await user.click(screen.getByRole("button", { name: "Save server" }));

    expect(localStorage.getItem("sourisboard.collab.baseUrl")).toBeNull();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("rejects an invalid collaboration server without saving it", async () => {
    const user = userEvent.setup();
    renderDialog("system");

    const input = screen.getByRole("textbox", {
      name: "Collaboration server",
    });
    await user.type(input, "ftp://collab.example.com");
    await user.click(screen.getByRole("button", { name: "Save server" }));

    expect(localStorage.getItem("sourisboard.collab.baseUrl")).toBeNull();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter a valid https origin, for example https://collab.example.com. Plain http:// is only allowed for localhost development.",
    );
    expect(screen.queryByText("Collaboration server saved.")).not.toBeInTheDocument();
  });
});
