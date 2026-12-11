import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { NoteEditor } from "@/features/notes/NoteEditor";

interface CrepeOptions {
  root: HTMLElement;
  defaultValue: string;
  features: Record<string, boolean>;
  featureConfigs: Record<string, { text?: string }>;
}

interface MarkdownListener {
  markdownUpdated(
    callback: (ctx: unknown, markdown: string, previous: string) => void,
  ): void;
}

interface ListenerRegistration {
  (listener: MarkdownListener): void;
}

const crepeMock = vi.hoisted(() => {
  class FakeCrepe {
    static instances: FakeCrepe[] = [];
    static failNextCreate = false;

    readonly options: CrepeOptions;
    destroyed = false;
    private markdownUpdated?: (
      ctx: unknown,
      markdown: string,
      previous: string,
    ) => void;

    constructor(options: CrepeOptions) {
      this.options = options;
      FakeCrepe.instances.push(this);
    }

    on(register: ListenerRegistration): void {
      register({
        markdownUpdated: (callback) => {
          this.markdownUpdated = callback;
        },
      });
    }

    async create(): Promise<void> {
      if (FakeCrepe.failNextCreate) {
        FakeCrepe.failNextCreate = false;
        throw new Error("editor init failed");
      }
    }

    async destroy(): Promise<void> {
      this.destroyed = true;
    }

    emitMarkdown(markdown: string, previous = ""): void {
      this.markdownUpdated?.(null, markdown, previous);
    }
  }

  return {
    FakeCrepe,
    CrepeFeature: {
      AI: "ai",
      TopBar: "topBar",
      Cursor: "cursor",
      Placeholder: "placeholder",
    },
  };
});

vi.mock("@milkdown/crepe", () => ({
  Crepe: crepeMock.FakeCrepe,
  CrepeFeature: crepeMock.CrepeFeature,
}));

async function waitForInstance(): Promise<InstanceType<typeof crepeMock.FakeCrepe>> {
  await waitFor(() => {
    expect(crepeMock.FakeCrepe.instances.length).toBeGreaterThan(0);
  });
  const instance = crepeMock.FakeCrepe.instances.at(-1);
  if (!instance) {
    throw new Error("Crepe instance was not created");
  }
  return instance;
}

beforeEach(async () => {
  crepeMock.FakeCrepe.instances.length = 0;
  crepeMock.FakeCrepe.failNextCreate = false;
  await i18n.changeLanguage("en");
});

describe("NoteEditor", () => {
  it("creates Crepe with the initial content and placeholder, then becomes ready", async () => {
    render(
      <NoteEditor
        defaultValue="# Hello"
        label="Note editor"
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Loading editor…");

    const instance = await waitForInstance();

    expect(instance.options.defaultValue).toBe("# Hello");
    expect(instance.options.featureConfigs.placeholder).toEqual({
      text: "Start writing…",
    });
    expect(instance.options.features).toMatchObject({
      ai: false,
      topBar: false,
    });

    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });
    expect(screen.getByRole("group", { name: "Note editor" })).toBeInTheDocument();
  });

  it("emits markdown changes only when the content actually changed", async () => {
    const onChange = vi.fn();
    render(
      <NoteEditor defaultValue="Original" label="Note editor" onChange={onChange} />,
    );
    const instance = await waitForInstance();

    act(() => {
      instance.emitMarkdown("Updated", "Original");
    });
    expect(onChange).toHaveBeenCalledWith("Updated");

    act(() => {
      instance.emitMarkdown("Updated", "Updated");
    });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("shows an error state and retries the Crepe initialization", async () => {
    const user = userEvent.setup();
    crepeMock.FakeCrepe.failNextCreate = true;

    render(<NoteEditor defaultValue="" label="Note editor" onChange={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The editor could not be loaded.",
    );

    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(crepeMock.FakeCrepe.instances).toHaveLength(2);
    });
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("destroys the Crepe instance when unmounted", async () => {
    const { unmount } = render(
      <NoteEditor defaultValue="" label="Note editor" onChange={vi.fn()} />,
    );
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    unmount();

    await waitFor(() => {
      expect(instance.destroyed).toBe(true);
    });
  });
});
