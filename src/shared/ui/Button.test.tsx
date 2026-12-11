import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Button } from "@/shared/ui/Button";
import styles from "@/shared/ui/Button.module.css";

describe("Button", () => {
  it("renders the default variant, size and type", () => {
    render(<Button>Save</Button>);

    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toHaveClass(styles.button!, styles.primary!, styles.md!);
    expect(button).toHaveAttribute("type", "button");
    expect(button).not.toHaveAttribute("aria-busy");
  });

  it.each(["primary", "secondary", "ghost", "danger"] as const)(
    "applies the %s variant class",
    (variant) => {
      render(<Button variant={variant}>Action</Button>);

      expect(screen.getByRole("button", { name: "Action" })).toHaveClass(
        styles[variant]!,
      );
    },
  );

  it.each(["sm", "md", "lg"] as const)("applies the %s size class", (size) => {
    render(<Button size={size}>Action</Button>);

    expect(screen.getByRole("button", { name: "Action" })).toHaveClass(styles[size]!);
  });

  it("applies the full width class", () => {
    render(<Button fullWidth>Wide</Button>);

    expect(screen.getByRole("button", { name: "Wide" })).toHaveClass(styles.fullWidth!);
  });

  it("fires the click handler", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Click me</Button>);

    await user.click(screen.getByRole("button", { name: "Click me" }));

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("disables and marks itself busy while loading", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Saving
      </Button>,
    );

    const button = screen.getByRole("button", { name: "Saving" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button.querySelector(`.${styles.spinner!}`)).not.toBeNull();

    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("keeps custom disabled state and swaps the icon for a spinner", () => {
    const { rerender } = render(
      <Button icon={<span data-testid="icon" />}>Idle</Button>,
    );

    expect(screen.getByTestId("icon")).toBeInTheDocument();

    rerender(
      <Button loading icon={<span data-testid="icon" />}>
        Idle
      </Button>,
    );

    expect(screen.queryByTestId("icon")).not.toBeInTheDocument();

    rerender(<Button disabled>Idle</Button>);
    expect(screen.getByRole("button", { name: "Idle" })).toBeDisabled();
  });
});
