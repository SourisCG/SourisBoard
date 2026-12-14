import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Schema } from "@milkdown/kit/prose/model";
import { TextSelection } from "@milkdown/kit/prose/state";
import i18n from "@/i18n";
import { NoteEditor } from "@/features/notes/editor/NoteEditor";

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

interface SelectionListener {
  selectionUpdated(
    callback: (
      ctx: unknown,
      selection: unknown,
      previousSelection: unknown,
    ) => void,
  ): void;
}

interface ListenerApi extends MarkdownListener, SelectionListener {}

interface ListenerRegistration {
  (listener: ListenerApi): void;
}

const crepeMock = vi.hoisted(() => {
  class FakeCrepe {
    static instances: FakeCrepe[] = [];
    static failNextCreate = false;

    readonly options: CrepeOptions;
    destroyed = false;
    readonly editor = {
      action: vi.fn((action: (ctx: unknown) => unknown): unknown => action({})),
      ctx: {} as Record<string, unknown>,
    };
    private markdownUpdated?: (
      ctx: unknown,
      markdown: string,
      previous: string,
    ) => void;
    private selectionUpdated?: (
      ctx: unknown,
      selection: unknown,
      previousSelection: unknown,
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
        selectionUpdated: (callback) => {
          this.selectionUpdated = callback;
        },
      });
    }

    async create(): Promise<FakeCrepe["editor"]> {
      if (FakeCrepe.failNextCreate) {
        FakeCrepe.failNextCreate = false;
        throw new Error("editor init failed");
      }
      const editable = this.options.root.ownerDocument.createElement("div");
      editable.setAttribute("contenteditable", "true");
      editable.setAttribute("data-testid", "crepe-content");
      this.options.root.appendChild(editable);
      return this.editor;
    }

    async destroy(): Promise<void> {
      this.destroyed = true;
    }

    emitMarkdown(markdown: string, previous = ""): void {
      this.markdownUpdated?.(null, markdown, previous);
    }

    emitSelection(selection: unknown): void {
      this.selectionUpdated?.(this.editor.ctx, selection, null);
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

interface CommandStub {
  key: string;
  type: string;
}

const milkdownMocks = vi.hoisted(() => {
  const command = (key: string): CommandStub => ({ key, type: key });

  return {
    callCommand: vi.fn<(slice: unknown, payload?: unknown) => () => boolean>(
      () => () => true,
    ),
    insert: vi.fn<(markdown: string, inline?: boolean) => () => void>(
      () => () => undefined,
    ),
    replaceAll: vi.fn<(markdown: string, flush?: boolean) => () => void>(
      () => () => undefined,
    ),
    replaceRange: vi.fn<
      (markdown: string, range: { from: number; to: number }) => () => void
    >(() => () => undefined),
    commands: {
      toggleStrongCommand: command("toggleStrongCommand"),
      toggleEmphasisCommand: command("toggleEmphasisCommand"),
      wrapInHeadingCommand: command("wrapInHeadingCommand"),
      wrapInBulletListCommand: command("wrapInBulletListCommand"),
      wrapInOrderedListCommand: command("wrapInOrderedListCommand"),
      wrapInBlockquoteCommand: command("wrapInBlockquoteCommand"),
      createCodeBlockCommand: command("createCodeBlockCommand"),
      insertHrCommand: command("insertHrCommand"),
      toggleTaskListCommand: command("toggleTaskListCommand"),
      toggleInlineCodeCommand: command("toggleInlineCodeCommand"),
      toggleStrikethroughCommand: command("toggleStrikethroughCommand"),
      turnIntoTextCommand: command("turnIntoTextCommand"),
      liftListItemCommand: command("liftListItemCommand"),
      sinkListItemCommand: command("sinkListItemCommand"),
      insertTableCommand: command("insertTableCommand"),
      undoCommand: command("undoCommand"),
      redoCommand: command("redoCommand"),
    },
  };
});

vi.mock("@milkdown/kit/plugin/history", () => ({
  undoCommand: milkdownMocks.commands.undoCommand,
  redoCommand: milkdownMocks.commands.redoCommand,
}));

vi.mock("@milkdown/kit/utils", () => ({
  callCommand: milkdownMocks.callCommand,
  insert: milkdownMocks.insert,
  replaceAll: milkdownMocks.replaceAll,
  replaceRange: milkdownMocks.replaceRange,
}));

vi.mock("@milkdown/kit/preset/commonmark", () => ({
  toggleStrongCommand: milkdownMocks.commands.toggleStrongCommand,
  toggleEmphasisCommand: milkdownMocks.commands.toggleEmphasisCommand,
  wrapInHeadingCommand: milkdownMocks.commands.wrapInHeadingCommand,
  toggleTaskListCommand: milkdownMocks.commands.toggleTaskListCommand,
  toggleInlineCodeCommand: milkdownMocks.commands.toggleInlineCodeCommand,
  turnIntoTextCommand: milkdownMocks.commands.turnIntoTextCommand,
  wrapInBulletListCommand: milkdownMocks.commands.wrapInBulletListCommand,
  wrapInOrderedListCommand: milkdownMocks.commands.wrapInOrderedListCommand,
  wrapInBlockquoteCommand: milkdownMocks.commands.wrapInBlockquoteCommand,
  createCodeBlockCommand: milkdownMocks.commands.createCodeBlockCommand,
  insertHrCommand: milkdownMocks.commands.insertHrCommand,
  liftListItemCommand: milkdownMocks.commands.liftListItemCommand,
  sinkListItemCommand: milkdownMocks.commands.sinkListItemCommand,
  inlineCodeSchema: { extendSchema: vi.fn(() => () => undefined) },
  htmlSchema: { node: {} },
}));

vi.mock("@milkdown/kit/preset/gfm", () => ({
  toggleStrongCommand: milkdownMocks.commands.toggleStrongCommand,
  toggleEmphasisCommand: milkdownMocks.commands.toggleEmphasisCommand,
  wrapInHeadingCommand: milkdownMocks.commands.wrapInHeadingCommand,
  toggleTaskListCommand: milkdownMocks.commands.toggleTaskListCommand,
  toggleInlineCodeCommand: milkdownMocks.commands.toggleInlineCodeCommand,
  toggleStrikethroughCommand: milkdownMocks.commands.toggleStrikethroughCommand,
  insertTableCommand: milkdownMocks.commands.insertTableCommand,
  turnIntoTextCommand: milkdownMocks.commands.turnIntoTextCommand,
  wrapInBulletListCommand: milkdownMocks.commands.wrapInBulletListCommand,
  wrapInOrderedListCommand: milkdownMocks.commands.wrapInOrderedListCommand,
  wrapInBlockquoteCommand: milkdownMocks.commands.wrapInBlockquoteCommand,
  createCodeBlockCommand: milkdownMocks.commands.createCodeBlockCommand,
  insertHrCommand: milkdownMocks.commands.insertHrCommand,
}));

function commandKeyOf(value: unknown): unknown {
  if (value && typeof value === "object" && "key" in value) {
    return (value as { key: unknown }).key;
  }
  return value;
}

function expectCommandDispatched(
  command: CommandStub,
  payload?: unknown,
): void {
  const match = milkdownMocks.callCommand.mock.calls.find(
    ([slice, receivedPayload]) => {
      const keyMatches = commandKeyOf(slice) === command.key;
      const payloadMatches =
        payload === undefined || receivedPayload === payload;
      return keyMatches && payloadMatches;
    },
  );

  expect(match).toBeTruthy();
}

function selectionAfter(text: string, caretOffset: number): TextSelection {
  return selectionRange(text, caretOffset, caretOffset);
}

function selectionRange(text: string, from: number, to: number): TextSelection {
  const schema = new Schema({
    nodes: {
      doc: { content: "block+" },
      paragraph: { content: "inline*", group: "block" },
      text: { group: "inline" },
    },
    marks: {},
  });
  const doc = schema.node("doc", null, [
    schema.node("paragraph", null, [schema.text(text)]),
  ]);
  return TextSelection.create(doc, from + 1, to + 1);
}

function applyReplacement(
  text: string,
  inserted: string,
  range: { from: number; to: number },
): string {
  return text.slice(0, range.from - 1) + inserted + text.slice(range.to - 1);
}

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

function querySlashMenu(): HTMLElement | null {
  return (
    screen.queryByRole("listbox", { name: /slash|command/i }) ??
    screen.queryByRole("menu", { name: /slash|command/i }) ??
    screen.queryByRole("listbox") ??
    screen.queryByRole("menu")
  );
}

async function findSlashMenu(): Promise<HTMLElement> {
  return waitFor(() => {
    const menu = querySlashMenu();
    if (!menu) {
      throw new Error("Slash command menu was not found");
    }
    return menu;
  });
}

function slashItem(
  menu: HTMLElement,
  name: string | RegExp,
): HTMLElement {
  const scope = within(menu);
  return (
    scope.queryByRole("option", { name }) ??
    scope.queryByRole("menuitem", { name }) ??
    scope.getByRole("button", { name })
  );
}

beforeEach(async () => {
  crepeMock.FakeCrepe.instances.length = 0;
  crepeMock.FakeCrepe.failNextCreate = false;
  milkdownMocks.callCommand.mockClear();
  milkdownMocks.insert.mockClear();
  milkdownMocks.replaceAll.mockClear();
  milkdownMocks.replaceRange.mockClear();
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

  it("prevents the native context menu and opens a custom editor menu on right-click", async () => {
    render(<NoteEditor defaultValue="Hello" label="Note editor" onChange={vi.fn()} />);
    await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    const editable = await screen.findByTestId("crepe-content");
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 12,
      clientY: 24,
    });
    fireEvent(editable, event);

    expect(event.defaultPrevented).toBe(true);
    const menu = await screen.findByRole("menu");
    for (const name of [
      "Copy",
      "Cut",
      "Paste",
      "Bold",
      "Italic",
      /^(Code|Inline code)$/,
      "Heading",
      /^(Checklist|Task list)$/,
    ]) {
      expect(
        within(menu).getByRole("menuitem", { name }),
      ).toBeInTheDocument();
    }
  });

  it("dispatches the real Milkdown command for Bold instead of inserting literal markdown", async () => {
    const user = userEvent.setup();
    render(
      <NoteEditor
        defaultValue=""
        label="Note editor"
        showToolbar
        onChange={vi.fn()}
      />,
    );
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Bold" }));

    await waitFor(() => {
      expectCommandDispatched(milkdownMocks.commands.toggleStrongCommand);
    });
    expect(milkdownMocks.insert).not.toHaveBeenCalledWith("**text**");
    expect(instance.editor.action).toHaveBeenCalledWith(
      milkdownMocks.callCommand.mock.results.at(-1)?.value,
    );
  });

  it("dispatches the real Milkdown command for Italic instead of inserting literal markdown", async () => {
    const user = userEvent.setup();
    render(
      <NoteEditor
        defaultValue=""
        label="Note editor"
        showToolbar
        onChange={vi.fn()}
      />,
    );
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Italic" }));

    await waitFor(() => {
      expectCommandDispatched(milkdownMocks.commands.toggleEmphasisCommand);
    });
    expect(milkdownMocks.insert).not.toHaveBeenCalledWith("*text*");
    expect(instance.editor.action).toHaveBeenCalledWith(
      milkdownMocks.callCommand.mock.results.at(-1)?.value,
    );
  });

  it("dispatches the real Milkdown heading command instead of inserting literal hashes", async () => {
    const user = userEvent.setup();
    render(
      <NoteEditor
        defaultValue=""
        label="Note editor"
        showToolbar
        onChange={vi.fn()}
      />,
    );
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Heading" }));

    await waitFor(() => {
      expectCommandDispatched(milkdownMocks.commands.wrapInHeadingCommand, 2);
    });
    expect(milkdownMocks.insert).not.toHaveBeenCalledWith("\n## ");
    expect(instance.editor.action).toHaveBeenCalledWith(
      milkdownMocks.callCommand.mock.results.at(-1)?.value,
    );
  });

  it("dispatches the real Milkdown task-list command instead of inserting literal markdown", async () => {
    const user = userEvent.setup();
    render(
      <NoteEditor
        defaultValue=""
        label="Note editor"
        showToolbar
        onChange={vi.fn()}
      />,
    );
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Task list" }));

    await waitFor(() => {
      expectCommandDispatched(milkdownMocks.commands.toggleTaskListCommand);
    });
    expect(milkdownMocks.insert).not.toHaveBeenCalledWith("\n- [ ] ");
    expect(instance.editor.action).toHaveBeenCalledWith(
      milkdownMocks.callCommand.mock.results.at(-1)?.value,
    );
  });

  it("dispatches the real Milkdown inline-code command instead of inserting literal backticks", async () => {
    const user = userEvent.setup();
    render(
      <NoteEditor
        defaultValue=""
        label="Note editor"
        showToolbar
        onChange={vi.fn()}
      />,
    );
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Inline code" }));

    await waitFor(() => {
      expectCommandDispatched(milkdownMocks.commands.toggleInlineCodeCommand);
    });
    expect(milkdownMocks.insert).not.toHaveBeenCalledWith("`text`");
    expect(instance.editor.action).toHaveBeenCalledWith(
      milkdownMocks.callCommand.mock.results.at(-1)?.value,
    );
  });

  it("shows wikilink suggestions for the ProseMirror cursor in the middle of the document", async () => {
    const user = userEvent.setup();
    const text = "before [[ after";
    render(
      <NoteEditor
        defaultValue={text}
        label="Note editor"
        onChange={vi.fn()}
        suggestions={{ wikilinks: ["Alpha", "Beta"], tags: ["#task"] }}
      />,
    );
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    act(() => {
      instance.emitSelection(selectionAfter(text, "before [[".length));
    });

    const suggestions = await screen.findByRole("list", {
      name: "Suggestions",
    });
    expect(
      within(suggestions).getByRole("button", { name: /Alpha/ }),
    ).toBeInTheDocument();
    expect(
      within(suggestions).getByRole("button", { name: /Beta/ }),
    ).toBeInTheDocument();
    expect(
      within(suggestions).queryByRole("button", { name: /task/ }),
    ).not.toBeInTheDocument();

    await user.click(within(suggestions).getByRole("button", { name: /Alpha/ }));

    await waitFor(() => {
      expect(milkdownMocks.replaceRange).toHaveBeenCalled();
    });
    const call = milkdownMocks.replaceRange.mock.calls.at(-1);
    expect(call).toBeDefined();
    const [inserted, range] = call as [string, { from: number; to: number }];
    expect(applyReplacement(text, inserted, range)).toBe(
      "before [[Alpha]] after",
    );
    expect(range.to).toBe("before [[".length + 1);
  });

  it("filters wikilink suggestions as the user types and opens wikilinks on click", async () => {
    const user = userEvent.setup();
    const onOpenWikilink = vi.fn();
    const text = "See [[Al";
    render(
      <NoteEditor
        defaultValue={text}
        label="Note editor"
        onChange={vi.fn()}
        onOpenWikilink={onOpenWikilink}
        suggestions={{ wikilinks: ["Alpha", "Beta"], tags: ["#task"] }}
      />,
    );
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    act(() => {
      instance.emitSelection(selectionAfter(text, text.length));
    });

    const suggestions = await screen.findByRole("list", {
      name: "Suggestions",
    });
    expect(within(suggestions).getByRole("button", { name: /Alpha/ })).toBeInTheDocument();
    expect(within(suggestions).queryByRole("button", { name: /Beta/ })).not.toBeInTheDocument();

    await user.click(within(suggestions).getByRole("button", { name: /Alpha/ }));
    const [inserted, range] = milkdownMocks.replaceRange.mock.calls.at(-1) as [
      string,
      { from: number; to: number },
    ];
    expect(applyReplacement(text, inserted, range)).toBe("See [[Alpha]]");

    const editable = screen.getByTestId("crepe-content");
    const wikiSpan = document.createElement("span");
    wikiSpan.setAttribute("data-wikilink-target", "Alpha");
    wikiSpan.textContent = "[[Alpha]]";
    editable.appendChild(wikiSpan);
    await user.click(wikiSpan);
    expect(onOpenWikilink).toHaveBeenCalledWith("Alpha");
  });

  it("shows tag suggestions for the ProseMirror cursor and inserts at the cursor range", async () => {
    const user = userEvent.setup();
    const text = "Write #ta then more";
    render(
      <NoteEditor
        defaultValue={text}
        label="Note editor"
        onChange={vi.fn()}
        suggestions={{
          wikilinks: ["Alpha"],
          tags: ["#task", "#tagged", "#other"],
        }}
      />,
    );
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    act(() => {
      instance.emitSelection(selectionAfter(text, "Write #ta".length));
    });

    const suggestions = await screen.findByRole("list", {
      name: "Suggestions",
    });
    expect(
      within(suggestions).getByRole("button", { name: /task/ }),
    ).toBeInTheDocument();
    const tagged = within(suggestions).getByRole("button", {
      name: /tagged/,
    });
    expect(
      within(suggestions).queryByRole("button", { name: /other/ }),
    ).not.toBeInTheDocument();

    await user.click(tagged);

    await waitFor(() => {
      expect(milkdownMocks.replaceRange).toHaveBeenCalled();
    });
    const call = milkdownMocks.replaceRange.mock.calls.at(-1);
    expect(call).toBeDefined();
    const [inserted, range] = call as [string, { from: number; to: number }];
    expect(applyReplacement(text, inserted, range)).toBe(
      "Write #tagged then more",
    );
    expect(range.to).toBe("Write #ta".length + 1);
  });

  it("opens the slash menu at the start of a line and lists every block command", async () => {
    const text = "/head";
    render(<NoteEditor defaultValue={text} label="Note editor" onChange={vi.fn()} />);
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    act(() => {
      instance.emitSelection(selectionAfter(text, text.length));
    });

    const menu = await findSlashMenu();
    for (const name of [
      "Heading 1",
      "Heading 2",
      "Heading 3",
      "Checklist",
      "Bullet list",
      "Quote",
      "Code block",
      "Divider",
    ]) {
      expect(slashItem(menu, name)).toBeInTheDocument();
    }
  });

  it("opens the slash menu after whitespace", async () => {
    const text = "Some text /head";
    render(<NoteEditor defaultValue={text} label="Note editor" onChange={vi.fn()} />);
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    act(() => {
      instance.emitSelection(selectionAfter(text, text.length));
    });

    expect(await findSlashMenu()).toBeInTheDocument();
  });

  it("applies a slash command with the real Milkdown command and closes the menu", async () => {
    const user = userEvent.setup();
    const text = "/head";
    render(<NoteEditor defaultValue={text} label="Note editor" onChange={vi.fn()} />);
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    act(() => {
      instance.emitSelection(selectionAfter(text, text.length));
    });

    const menu = await findSlashMenu();
    await user.click(slashItem(menu, "Heading 1"));

    await waitFor(() => {
      expectCommandDispatched(milkdownMocks.commands.wrapInHeadingCommand, 1);
    });
    expect(milkdownMocks.replaceRange).toHaveBeenCalled();
    await waitFor(() => {
      expect(querySlashMenu()).not.toBeInTheDocument();
    });
  });

  it("applies the active slash command with Enter and closes the menu", async () => {
    const text = "/head";
    render(<NoteEditor defaultValue={text} label="Note editor" onChange={vi.fn()} />);
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    act(() => {
      instance.emitSelection(selectionAfter(text, text.length));
    });

    const menu = await findSlashMenu();
    fireEvent.keyDown(menu, { key: "Enter", code: "Enter" });

    await waitFor(() => {
      expect(milkdownMocks.callCommand).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(querySlashMenu()).not.toBeInTheDocument();
    });
  });

  it("renders a Google Docs-style formatting toolbar by default and preserves selection on mousedown", async () => {
    const text = "Hello world";
    render(<NoteEditor defaultValue={text} label="Note editor" onChange={vi.fn()} />);
    await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    const toolbar = screen.getByRole("toolbar", { name: "Formatting" });
    for (const name of [
      "Heading 1",
      "Heading",
      "Heading 3",
      "Bold",
      "Italic",
      "Inline code",
      "Bullet list",
      "Numbered list",
      "Task list",
      "Quote",
      "Code block",
      "Divider",
      "Wikilink",
      "Tag",
    ]) {
      expect(within(toolbar).getByRole("button", { name })).toBeInTheDocument();
    }

    const heading1Btn = within(toolbar).getByRole("button", { name: "Heading 1" });
    const mouseDownEvent = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    fireEvent(heading1Btn, mouseDownEvent);
    expect(mouseDownEvent.defaultPrevented).toBe(true);
  });

  it("reveals a floating toolbar for a text selection when static toolbar is disabled", async () => {
    const text = "Hello world";
    render(
      <NoteEditor
        defaultValue={text}
        label="Note editor"
        showToolbar={false}
        onChange={vi.fn()}
      />,
    );
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();

    act(() => {
      instance.emitSelection(selectionRange(text, 0, "Hello".length));
    });

    const toolbar = await screen.findByRole("toolbar");
    for (const name of [
      "Bold",
      "Italic",
      /^(Code|Inline code)$/,
      /^(Heading 2|Heading)$/,
      /^(Checklist|Task list)$/,
    ]) {
      expect(within(toolbar).getByRole("button", { name })).toBeInTheDocument();
    }

    act(() => {
      instance.emitSelection(selectionAfter(text, 2));
    });
    await waitFor(() => {
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    });
  });

  it("supports Google Docs toolbar actions, tables, collapsible sections, and media dialog", async () => {
    const user = userEvent.setup();
    render(<NoteEditor defaultValue="Hello" label="Note editor" onChange={vi.fn()} />);
    await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    const toolbar = screen.getByRole("toolbar", { name: "Formatting" });

    await user.click(within(toolbar).getByRole("button", { name: "Undo" }));
    expectCommandDispatched(milkdownMocks.commands.undoCommand);

    await user.click(within(toolbar).getByRole("button", { name: "Redo" }));
    expectCommandDispatched(milkdownMocks.commands.redoCommand);

    await user.click(within(toolbar).getByRole("button", { name: "Strikethrough" }));
    expectCommandDispatched(milkdownMocks.commands.toggleStrikethroughCommand);

    await user.click(within(toolbar).getByRole("button", { name: "Insert table" }));
    expect(milkdownMocks.callCommand).toHaveBeenCalledWith(
      milkdownMocks.commands.insertTableCommand.key,
      { row: 3, col: 3 },
    );

    await user.click(within(toolbar).getByRole("button", { name: "Collapsible section" }));
    expect(milkdownMocks.insert).toHaveBeenCalledWith(
      expect.stringContaining("<details open>"),
    );

    await user.click(within(toolbar).getByRole("button", { name: "Insert video" }));
    const dialog = await screen.findByRole("dialog", { name: "Insert video" });
    await user.type(
      within(dialog).getByLabelText("URL or vault path"),
      "https://youtu.be/dQw4w9WgXcQ",
    );
    await user.click(within(dialog).getByRole("button", { name: "Insert" }));

    expect(milkdownMocks.insert).toHaveBeenCalledWith(
      expect.stringContaining("```video"),
    );
  });

  it("offers Mermaid diagram and GeoJSON map in the slash menu", async () => {
    const user = userEvent.setup();
    render(<NoteEditor defaultValue="/" label="Note editor" onChange={vi.fn()} />);
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    act(() => {
      instance.emitSelection(selectionAfter("/", 1));
    });

    const menu = await screen.findByRole("listbox", { name: "Insert block" });
    await user.click(within(menu).getByRole("option", { name: "Mermaid diagram" }));
    expect(milkdownMocks.insert).toHaveBeenCalledWith(
      expect.stringContaining("```mermaid"),
    );

    act(() => {
      instance.emitSelection(selectionAfter("/", 1));
    });
    const menuAgain = await screen.findByRole("listbox", { name: "Insert block" });
    await user.click(within(menuAgain).getByRole("option", { name: "GeoJSON map" }));
    expect(milkdownMocks.insert).toHaveBeenCalledWith(
      expect.stringContaining("```geojson"),
    );
  });

  it("does not open wikilink autocomplete when the cursor is inside an already closed wikilink", async () => {
    const text = "See [[12 12 26]] here";
    render(
      <NoteEditor
        defaultValue={text}
        label="Note editor"
        onChange={vi.fn()}
        suggestions={{ wikilinks: ["Alpha", "Beta"], tags: [] }}
      />,
    );
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    act(() => {
      instance.emitSelection(selectionAfter(text, "See [[12 ".length));
    });

    expect(
      screen.queryByRole("list", { name: "Suggestions" }),
    ).not.toBeInTheDocument();
  });

  it("shows an empty-vault hint for [[ when no other notes exist and offers linking a new name when typed", async () => {
    render(
      <NoteEditor
        defaultValue="[["
        label="Note editor"
        onChange={vi.fn()}
        suggestions={{ wikilinks: [], tags: [] }}
      />,
    );
    const instance = await waitForInstance();
    await waitFor(() => {
      expect(screen.queryByText("Loading editor…")).not.toBeInTheDocument();
    });

    act(() => {
      instance.emitSelection(selectionAfter("[[", 2));
    });

    const list = await screen.findByRole("list", { name: "Suggestions" });
    expect(
      within(list).getByText("No other notes yet — type a note name"),
    ).toBeInTheDocument();

    act(() => {
      instance.emitSelection(selectionAfter("[[Nueva", "[[Nueva".length));
    });

    expect(
      await within(list).findByRole("button", { name: "Link “Nueva”" }),
    ).toBeInTheDocument();
  });
});
