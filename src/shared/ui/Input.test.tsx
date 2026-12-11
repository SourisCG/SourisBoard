import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Input } from "@/shared/ui/Input";
import styles from "@/shared/ui/Input.module.css";

describe("Input", () => {
  it("associates the label and hint with the input", () => {
    render(<Input label="Vault name" hint="Only letters and numbers" name="vault" />);

    const input = screen.getByRole("textbox", { name: "Vault name" });
    const hint = screen.getByText("Only letters and numbers");

    expect(input).toHaveAttribute("id", "vault");
    expect(input).toHaveAttribute("aria-describedby", "vault-hint");
    expect(input).toHaveAccessibleDescription("Only letters and numbers");
    expect(input).toHaveClass(styles.input!);
    expect(hint).toHaveAttribute("id", "vault-hint");
    expect(hint).toHaveClass(styles.hint!);
  });

  it("derives the hint id from an explicit input id", () => {
    render(
      <Input
        id="note-title"
        label="Title"
        hint="Keep it short"
        aria-describedby="external-hint"
      />,
    );

    // Consumer-provided aria-describedby wins over the generated hint link.
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveAttribute(
      "aria-describedby",
      "external-hint",
    );
    expect(screen.getByText("Keep it short")).toHaveAttribute("id", "note-title-hint");
  });

  it("prefers an explicit id and forwards typing", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Input
        id="note-title"
        name="title"
        label="Title"
        onChange={onChange}
        placeholder="A brilliant idea"
      />,
    );

    const input = screen.getByRole("textbox", { name: "Title" });
    expect(input).toHaveAttribute("id", "note-title");
    expect(input).toHaveAttribute("placeholder", "A brilliant idea");

    await user.type(input, "Hello");

    expect(input).toHaveValue("Hello");
    expect(onChange).toHaveBeenCalled();
  });

  it("renders without a label and omits aria-describedby when there is no hint", () => {
    render(<Input aria-label="Search" name="search" />);

    const input = screen.getByRole("textbox", { name: "Search" });
    expect(input).toHaveAttribute("id", "search");
    expect(input).not.toHaveAttribute("aria-describedby");
  });
});
