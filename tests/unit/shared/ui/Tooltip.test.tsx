import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip, TooltipProvider } from "@/shared/ui/Tooltip";

describe("Tooltip", () => {
  it("shows content for a native button trigger on hover", async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <Tooltip content="Copy link">
          <button type="button">Copy</button>
        </Tooltip>
      </TooltipProvider>,
    );

    await user.hover(screen.getByRole("button", { name: "Copy" }));

    expect(await screen.findByRole("tooltip")).toHaveTextContent("Copy link");
  });

  it("shows content for an IconButton trigger on focus", async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <Tooltip content="Open settings">
          <IconButton label="Open settings" icon={<span aria-hidden="true" />} />
        </Tooltip>
      </TooltipProvider>,
    );

    await user.tab();

    expect(screen.getByRole("button", { name: "Open settings" })).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Open settings");
  });
});
