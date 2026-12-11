import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IconButton } from "@/shared/ui/IconButton";
import styles from "@/shared/ui/IconButton.module.css";

describe("IconButton", () => {
  it("exposes an accessible name and tooltip title from the label", () => {
    render(<IconButton label="Delete note" icon={<span aria-hidden="true" />} />);

    const button = screen.getByRole("button", { name: "Delete note" });
    expect(button).toHaveAttribute("aria-label", "Delete note");
    expect(button).toHaveAttribute("title", "Delete note");
    expect(button).toHaveAttribute("type", "button");
  });

  it("applies size and tone classes", () => {
    render(
      <IconButton
        label="Remove"
        size="sm"
        tone="danger"
        icon={<span aria-hidden="true" />}
      />,
    );

    expect(screen.getByRole("button", { name: "Remove" })).toHaveClass(
      styles.button!,
      styles.sm!,
      styles.danger!,
    );
  });

  it("fires the click handler", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <IconButton
        label="Settings"
        icon={<span aria-hidden="true" />}
        onClick={onClick}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Settings" }));

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("forwards refs to the underlying button element", () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <IconButton ref={ref} label="Focus target" icon={<span aria-hidden="true" />} />,
    );

    const button = screen.getByRole("button", { name: "Focus target" });
    expect(ref.current).toBe(button);

    ref.current?.focus();
    expect(button).toHaveFocus();
  });

  it("does not fire while disabled", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <IconButton
        label="Settings"
        icon={<span aria-hidden="true" />}
        onClick={onClick}
        disabled
      />,
    );

    const button = screen.getByRole("button", { name: "Settings" });
    expect(button).toBeDisabled();

    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});
