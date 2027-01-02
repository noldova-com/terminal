/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { EnvironmentInjector } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { TerminalCompletion, TerminalCompletionItem, TerminalCompletionKind, TerminalShellKind } from "@noldova/terminal.protocol";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandSuggestion } from "../../../src/app/services/command-suggestion.ts";
import { CompletionList } from "../../../src/app/services/completion-list.ts";
import { Resources } from "../../../src/resources.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";

const LIST_STYLE: string = `.${Resources.completionListClass} { position: absolute !important; display: block !important; width: 120px !important;
  max-height: 60px !important; padding: 0 !important; border: 0 !important; overflow-y: auto !important; }
.${Resources.completionClass} { display: block !important; height: 20px !important; min-height: 0 !important; padding: 0 !important; }`;

const ARIA_STATE: readonly string[] = ["aria-activedescendant", "aria-controls", "aria-expanded", "aria-autocomplete"];

class CompletionAsk {
  public readonly line: string;
  public readonly cursor: number;

  public constructor(line: string, cursor: number) {
    this.line = line;
    this.cursor = cursor;
  }
}

class ListLabels {
  public static of(host: HTMLElement): string[] {
    return [...host.querySelectorAll<HTMLElement>(`.${Resources.completionClass}`)]
      .map(t => t.querySelector(`.${Resources.completionLabelClass}`)?.textContent ?? String.empty);
  }
}

describe("CompletionList", () => {
  const options: readonly TerminalCompletionItem[] = ["--all", "--almost-all", "--author", "--and", "--any"]
    .map(t => new TerminalCompletionItem(t, t, TerminalCompletionKind.Option));
  let host: HTMLElement;
  let style: HTMLStyleElement;
  let terminal: Terminal;
  let suggestion: CommandSuggestion;
  let list: CompletionList;
  let inputs: string[];
  let logs: string[];
  let asked: CompletionAsk[];
  let shellAsks: boolean[];
  let answerAsync: (line: string) => Promise<TerminalCompletion>;

  const writeAsync = (data: string): Promise<void> => new Promise<void>(resolve => terminal.write(data, resolve));
  const writeFakedAsync = async (data: string): Promise<void> => {
    const written: Promise<void> = writeAsync(data);
    await vi.advanceTimersByTimeAsync(0);
    await written;
  };
  const key = (name: string, init: KeyboardEventInit = {}, type: string = Resources.keyDownEvent): KeyboardEvent =>
    new KeyboardEvent(type, { key: name, cancelable: true, ...init });
  const listElement = (): HTMLElement | null => host.querySelector<HTMLElement>(`.${Resources.completionListClass}`);
  const rows = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(`.${Resources.completionClass}`)];
  const active = (): string | undefined => rows().find(t => t.ariaSelected === "true")?.querySelector(`.${Resources.completionLabelClass}`)?.textContent ?? undefined;

  async function openAsync(rowCount: number = 5, isOpened: boolean = true, line: string = "ls --a"): Promise<void> {
    terminal = new Terminal({ cols: 40, rows: rowCount, fontSize: 16, fontFamily: "monospace", allowProposedApi: true });
    if (isOpened)
      terminal.open(host);
    suggestion = new CommandSuggestion(terminal);
    list = new CompletionList(terminal, host, suggestion, t => logs.push(t), TestBed.inject(EnvironmentInjector));
    terminal.onData(t => inputs.push(t));
    list.setCompleter(async (line, cursor, asksShell) => {
      asked.push(new CompletionAsk(line, cursor));
      shellAsks.push(asksShell);
      return answerAsync(line);
    });
    await writeAsync("$ ");
    suggestion.startInput();
    await writeAsync(line);
  }

  async function listAsync(): Promise<HTMLElement> {
    expect(list.take(key("Tab"))).toBe(true);
    await vi.waitFor(() => expect(listElement()).not.toBeNull(), { timeout: SpecWait.milliseconds });
    return listElement() ?? host;
  }

  beforeEach(() => {
    host = document.createElement("div");
    host.style.position = "relative";
    host.style.width = "400px";
    host.style.height = "200px";
    document.body.append(host);
    style = document.createElement("style");
    style.textContent = LIST_STYLE;
    document.head.append(style);
    inputs = [];
    logs = [];
    asked = [];
    shellAsks = [];
    answerAsync = async line => new TerminalCompletion(line.length - 3, options);
  });

  afterEach(() => {
    vi.useRealTimers();
    list.dispose();
    suggestion.dispose();
    terminal.dispose();
    host.remove();
    style.remove();
  });

  it("asks for Tab with no modifier at a marked prompt, with the line up to the cursor, and lists the choices that start with the word", async () => {
    await openAsync();
    const tab: KeyboardEvent = key("Tab");

    expect(list.take(tab)).toBe(true);

    expect(tab.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(ListLabels.of(host)).toEqual(["--all", "--almost-all", "--author", "--and", "--any"]), { timeout: SpecWait.milliseconds });
    expect(asked).toEqual([new CompletionAsk("ls --a", 6)]);
    expect(active()).toBe("--all");
    expect([listElement()?.role, listElement()?.ariaLabel, ...ARIA_STATE.map(t => terminal.textarea?.getAttribute(t))])
      .toEqual(["listbox", "Completions", rows()[0]?.id, listElement()?.id, "true", "list"]);
    expect(rows()[0]?.id).toBe(`${listElement()?.id}-option-0`);
    expect(rows().map(t => [t.role, t.querySelector(`.${Resources.completionKindClass}`)?.textContent])).toEqual(Array(5).fill(["option", "Option"]));
  });

  it("leaves Tab to the shell with a modifier, outside a line, with the list turned off or before it has a completer, and asks once while a request waits", async () => {
    terminal = new Terminal({ cols: 40, rows: 5, allowProposedApi: true });
    terminal.open(host);
    suggestion = new CommandSuggestion(terminal);
    list = new CompletionList(terminal, host, suggestion, t => logs.push(t), TestBed.inject(EnvironmentInjector));
    await writeAsync("$ ");
    suggestion.startInput();
    expect(list.take(key("Tab"))).toBe(false);
    list.setCompleter(async (line, cursor) => {
      asked.push(new CompletionAsk(line, cursor));
      return new Promise<TerminalCompletion>(() => undefined);
    });
    suggestion.endInput();
    expect(list.take(key("Tab"))).toBe(false);
    suggestion.startInput();

    expect([list.take(key("Tab", { shiftKey: true })), list.take(key("Tab", { ctrlKey: true })), list.take(key("Tab", { altKey: true })),
      list.take(key("Tab", { metaKey: true })), list.take(key("a"))])
      .toEqual([false, false, false, false, false]);
    list.enable(false);
    expect(list.take(key("Tab"))).toBe(false);
    list.enable(true);
    expect(list.take(key("Tab", {}, "keyup"))).toBe(true);
    expect(asked).toEqual([]);
    expect([list.take(key("Tab")), list.take(key("Tab"))]).toEqual([true, true]);
    expect(asked).toEqual([new CompletionAsk(String.empty, 0)]);
  });

  it("leaves Tab to the shell for a line longer than a request takes", async () => {
    await openAsync();
    await writeAsync("x".repeat(4_091));

    expect(list.take(key("Tab"))).toBe(false);
    expect(asked).toEqual([]);
  });

  it("moves with ↑ and ↓, wrapping at either end and scrolling the active row into view, and inserts the rest of the active choice for Tab", async () => {
    await openAsync();
    const element: HTMLElement = await listAsync();

    expect(list.take(key("ArrowUp"))).toBe(true);
    TestBed.tick();
    expect(active()).toBe("--any");
    expect(element.scrollTop).toBe(40);
    expect(list.take(key("ArrowDown"))).toBe(true);
    TestBed.tick();
    expect([active(), element.scrollTop]).toEqual(["--all", 0]);
    expect(list.take(key("ArrowDown", {}, "keyup"))).toBe(true);
    expect(active()).toBe("--all");
    list.take(key("ArrowDown"));
    expect(terminal.textarea?.getAttribute("aria-activedescendant")).toBe(rows()[1]?.id);
    expect(list.take(key("Tab"))).toBe(true);

    expect(inputs).toEqual(["lmost-all"]);
    expect(listElement()).toBeNull();
    expect(terminal.textarea?.hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("inserts nothing for a choice that is the whole word, and erases the word and types the choice for Enter when its case differs", async () => {
    answerAsync = async () => new TerminalCompletion(3, [new TerminalCompletionItem("--a", "--a", TerminalCompletionKind.Option),
      new TerminalCompletionItem("--All", "--All", TerminalCompletionKind.Option)]);
    await openAsync();
    await listAsync();

    expect(list.take(key("Enter"))).toBe(true);
    expect([inputs, listElement()]).toEqual([[], null]);
    await listAsync();
    list.take(key("ArrowDown"));
    list.take(key("Enter"));

    expect(inputs).toEqual(["\u007f\u007f\u007f--All"]);
  });

  it.each([
    ["\"My Documents\\", "My Documents\\"],
    ["'My Documents\\", "My Documents\\"],
    ["'My`[1`]\\", "My[1]\\"]
  ])("keeps the quoted insertion %s beside a plain folder and inserts it intact", async (text, label) => {
    await openAsync(5, true, "cd My");
    answerAsync = async () => new TerminalCompletion(3, [
      new TerminalCompletionItem(text, label, TerminalCompletionKind.Folder),
      new TerminalCompletionItem("Myths\\", "Myths\\", TerminalCompletionKind.Folder)
    ]);
    await listAsync();
    expect(ListLabels.of(host)).toEqual([label, "Myths\\"]);
    list.take(key("Tab"));
    expect(inputs).toEqual([Resources.eraseInput.repeat(2) + text]);
  });

  it("narrows nested PowerShell paths past a wildcard and inserts the original spelling", async () => {
    const text: string = "'work\\My`[1`]\\";
    await openAsync(5, true, "cd work\\My");
    const path: TerminalCompletionItem = new TerminalCompletionItem(text, "My[1]\\", TerminalCompletionKind.Folder);
    answerAsync = async line => new TerminalCompletion(3, line.endsWith("[1") ? [path] :
      [path, new TerminalCompletionItem("work\\Myths\\", "Myths\\", TerminalCompletionKind.Folder)]);
    await listAsync();
    expect(ListLabels.of(host)).toEqual(["My[1]\\", "Myths\\"]);
    await writeAsync("[1");
    await vi.waitFor(() => expect(ListLabels.of(host)).toEqual(["My[1]\\"]), { timeout: SpecWait.milliseconds });
    expect(asked.map(t => t.line)).toEqual(["cd work\\My", "cd work\\My[1"]);
    rows()[0]?.click();
    expect(inputs).toEqual([Resources.eraseInput.repeat(9) + text]);
  });

  it.each(["カタカナ語", "e\u0301te\u0301"])("aligns the list with the first cell of %s", async word => {
    await openAsync(5, true, "cd " + word);
    answerAsync = async () => new TerminalCompletion(3, [word + "1", word + "2"].map(t =>
      new TerminalCompletionItem(t, t, TerminalCompletionKind.Folder)));
    const element: HTMLElement = await listAsync();
    const screen: DOMRect = host.querySelector(Resources.xtermScreenSelector)?.getBoundingClientRect() ?? new DOMRect();
    expect(element.getBoundingClientRect().left).toBeCloseTo(screen.left + 5 * screen.width / terminal.cols, 1);
  });

  it("ignores a click on a stale choice while the next word waits for its reply", async () => {
    const releases: (() => void)[] = [];
    await openAsync();
    await listAsync();
    answerAsync = () => new Promise<TerminalCompletion>(resolve =>
      releases.push(() => resolve(new TerminalCompletion(3, [new TerminalCompletionItem("--block-size", "--block-size", TerminalCompletionKind.Option)]))));
    await writeAsync("\b\u001b[Kb");
    await vi.waitFor(() => expect(asked).toHaveLength(2), { timeout: SpecWait.milliseconds });
    rows()[0]?.click();
    releases.shift()?.();
    expect(inputs).toEqual([]);
    await vi.waitFor(() => expect(ListLabels.of(host)).toEqual(["--block-size"]), { timeout: SpecWait.milliseconds });
    rows()[0]?.click();
    expect(inputs).toEqual(["lock-size"]);
  });

  it.each([
    [TerminalShellKind.Bash, "cd ", "😀", "'😀 Photos/", 1],
    [TerminalShellKind.PowerShell, "cd ", "\"My Documents\"\\su", "'My Documents\\sub\\", 17],
    [TerminalShellKind.CommandPrompt, "cd ", "\"My Documents\"\\su", "\"My Documents\\sub\\", 17],
    [TerminalShellKind.Bash, "cd ", "\"My Documents\"/su", "My\\ Documents/sub/", 17],
    [TerminalShellKind.PowerShell, "cd ", "My` D", "'My Documents\\", 5],
    [TerminalShellKind.PowerShell, "cd ", "'My[", "'My`[1`]\\", 4],
    [TerminalShellKind.PowerShell, "cd ", "it's", "'it''s here\\", 4],
    [TerminalShellKind.PowerShell, "cd ", "Bob’s", "'Bob’’s Files\\", 5],
    [TerminalShellKind.PowerShell, "", ".\\My", "& '.\\My App\\", 4]
  ] as const)("replaces the word in %s %s%s with %s", async (shell, prefix, word, text, count) => {
    await openAsync(5, true, prefix + word);
    suggestion.setShell(shell);
    answerAsync = async () => new TerminalCompletion(prefix.length, [new TerminalCompletionItem(text, text, TerminalCompletionKind.Folder)]);
    await listAsync();
    list.take(key("Tab"));
    expect(inputs).toEqual([Resources.eraseInput.repeat(count) + text]);
  });

  it("gives PowerShell a single Tab for a word with an emoji without erasing any part of it", async () => {
    await openAsync(5, true, "cd 😀");
    suggestion.setShell(TerminalShellKind.PowerShell);
    answerAsync = async () => new TerminalCompletion(3, [new TerminalCompletionItem("'😀 Photos\\", "😀 Photos\\", TerminalCompletionKind.Folder)]);
    list.take(key("Tab"));
    await vi.waitFor(() => expect(inputs).toEqual(["\t"]), { timeout: SpecWait.milliseconds });
    expect([inputs, listElement()]).toEqual([["\t"], null]);
  });

  it("never erases an emoji added in PowerShell while the list is open, even before its echo", async () => {
    await openAsync(5, true, "cd M");
    suggestion.setShell(TerminalShellKind.PowerShell);
    answerAsync = async () => new TerminalCompletion(3, [new TerminalCompletionItem("'M😀 Photos\\", "M😀 Photos\\", TerminalCompletionKind.Folder)]);
    await listAsync();
    terminal.input("😀");
    rows()[0]?.click();
    expect(inputs).toEqual(["😀"]);
    await writeAsync("😀");
    await vi.waitFor(() => expect(listElement()).toBeNull(), { timeout: SpecWait.milliseconds });
    expect(inputs).toEqual(["😀"]);
  });

  it.each(["'", "\""])("narrows folders quoted with %s locally and keeps the selected one", async quote => {
    await openAsync(5, true, "cd M");
    answerAsync = async () => new TerminalCompletion(3, ["Map", "My Art", "My Docs"].map(t =>
      new TerminalCompletionItem(quote + t + "\\", t, TerminalCompletionKind.Folder)));
    await listAsync();
    list.take(key("ArrowDown"));
    list.take(key("ArrowDown"));
    await writeAsync("y");
    await vi.waitFor(() => expect(ListLabels.of(host)).toEqual(["My Art", "My Docs"]), { timeout: SpecWait.milliseconds });
    expect([active(), asked.length]).toEqual(["My Docs", 1]);
    list.take(key("Enter"));
    expect(inputs).toEqual([Resources.eraseInput.repeat(2) + quote + "My Docs\\"]);
  });

  it.each([false, true])("keeps a selected quoted folder while narrowing, with Enter during the wait %s", async pressesEnter => {
    const releases: (() => void)[] = [];
    await openAsync(5, true, "cd \"M");
    const folders = (names: string[]): TerminalCompletion => new TerminalCompletion(3, names.map(t =>
      new TerminalCompletionItem("'" + t + "\\", t, TerminalCompletionKind.Folder)));
    answerAsync = async () => folders(["Map", "My Art", "My Docs"]);
    await listAsync();
    list.take(key("ArrowDown"));
    list.take(key("ArrowDown"));
    expect(active()).toBe("My Docs");
    answerAsync = () => new Promise<TerminalCompletion>(resolve => releases.push(() => resolve(folders(["My Art", "My Docs"]))));
    await writeAsync("y\"");
    await vi.waitFor(() => expect(asked).toHaveLength(2), { timeout: SpecWait.milliseconds });
    if (pressesEnter) {
      const enter: KeyboardEvent = key("Enter");
      expect([list.take(enter), enter.defaultPrevented, inputs]).toEqual([true, true, []]);
    }
    releases.shift()?.();
    await vi.waitFor(() => expect(ListLabels.of(host)).toEqual(["My Art", "My Docs"]), { timeout: SpecWait.milliseconds });
    expect(active()).toBe("My Docs");
  });

  it.each([
    [TerminalShellKind.PowerShell, "Map", "'Map 2'"],
    [TerminalShellKind.PowerShell, "“My File”", "'My File 2'"],
    [TerminalShellKind.PowerShell, "My` File", "'My File 2'"],
    [TerminalShellKind.Bash, "\"My File\"", "My\\ File\\ 2"],
    [TerminalShellKind.Zsh, "My\\ File", "My\\ File\\ 2"],
    [TerminalShellKind.CommandPrompt, "\"My File\"", "\"My File 2\""]
  ] as const)("closes on a space after %s word %s and leaves Enter to the shell", async (shell, word, text) => {
    await openAsync(5, true, "cat " + word);
    suggestion.setShell(shell);
    answerAsync = async line => new TerminalCompletion(line.endsWith(" ") ? line.length : 4,
      [new TerminalCompletionItem(text, text, TerminalCompletionKind.File)]);
    await listAsync();
    await writeAsync(" ");
    expect([Object.isNull(listElement()), asked.length, list.take(key("Enter")), inputs]).toEqual([true, 1, false, []]);
  });

  it.each([
    [TerminalShellKind.PowerShell, "'My", "'My File'"],
    [TerminalShellKind.PowerShell, "“My", "'My File'"],
    [TerminalShellKind.PowerShell, "My`", "'My File'"],
    [TerminalShellKind.Bash, "My\\", "My\\ File"],
    [TerminalShellKind.CommandPrompt, "\"My", "\"My File\""],
    [TerminalShellKind.CommandPrompt, "My^", "\"My File\""]
  ] as const)("keeps a quoted or escaped space in %s word %s", async (shell, word, text) => {
    await openAsync(5, true, "cat " + word);
    suggestion.setShell(shell);
    answerAsync = async () => new TerminalCompletion(4, [new TerminalCompletionItem(text, "My File", TerminalCompletionKind.File)]);
    await listAsync();
    terminal.input(" ");
    expect(ListLabels.of(host)).toEqual(["My File"]);
    await writeAsync(" ");
    expect(ListLabels.of(host)).toEqual(["My File"]);
  });

  it("leaves Enter to the shell even before the space ending a word echoes", async () => {
    await openAsync(5, true, "cat Map");
    suggestion.setShell(TerminalShellKind.PowerShell);
    answerAsync = async () => new TerminalCompletion(4, [new TerminalCompletionItem("'Map 2'", "Map 2", TerminalCompletionKind.File)]);
    await listAsync();
    terminal.input(" ");
    expect([list.take(key("Enter")), inputs]).toEqual([false, [" "]]);
  });

  it("ignores a click and Tab when a new character still waits for its echo", async () => {
    await openAsync();
    await listAsync();
    terminal.input("b");
    rows()[0]?.click();
    list.take(key("Tab"));
    expect(inputs).toEqual(["b"]);
  });

  it("waits for the shell to narrow an apostrophe and keeps the doubled quote on insertion", async () => {
    await openAsync(5, true, "cd it");
    const text: string = "'it''s here\\";
    const path: TerminalCompletionItem = new TerminalCompletionItem(text, "it's here\\", TerminalCompletionKind.Folder);
    answerAsync = async () => new TerminalCompletion(3, [path, new TerminalCompletionItem("item", "item", TerminalCompletionKind.File)]);
    await listAsync();
    const releases: (() => void)[] = [];
    answerAsync = () => new Promise<TerminalCompletion>(resolve => releases.push(() => resolve(new TerminalCompletion(3, [path]))));
    await writeAsync("'s");
    await vi.waitFor(() => expect(asked).toHaveLength(2), { timeout: SpecWait.milliseconds });
    rows()[0]?.click();
    expect(inputs).toEqual([]);
    releases.shift()?.();
    await vi.waitFor(() => expect(ListLabels.of(host)).toEqual(["it's here\\"]), { timeout: SpecWait.milliseconds });
    rows()[0]?.click();
    expect(inputs).toEqual([Resources.eraseInput.repeat(4) + text]);
  });

  it("ignores the release of a row that changed under the pointer", async () => {
    await openAsync();
    await listAsync();
    rows()[0]?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    await writeAsync("n");
    await vi.waitFor(() => expect(active()).toBe("--and"), { timeout: SpecWait.milliseconds });
    rows()[0]?.click();
    expect(inputs).toEqual([]);
  });

  it("inserts the choice clicked, and keeps the focus where it is", async () => {
    await openAsync();
    await listAsync();
    const down: MouseEvent = new MouseEvent("mousedown", { bubbles: true, cancelable: true });

    rows()[2]?.dispatchEvent(down);
    rows()[2]?.click();

    expect([down.defaultPrevented, inputs, listElement()]).toEqual([true, ["uthor"], null]);
  });

  it("inserts nothing while input other than text waits for its echo, and keeps the list", async () => {
    await openAsync();
    await listAsync();
    terminal.input("\u001b[D");

    expect(list.take(key("Tab"))).toBe(true);

    expect(inputs).toEqual(["\u001b[D"]);
    expect(listElement()).not.toBeNull();
  });

  it("narrows as the screen shows the word grow, keeping the active choice, and closes once none starts with it", async () => {
    await openAsync();
    await listAsync();
    list.take(key("ArrowUp"));

    await writeAsync("n");
    await vi.waitFor(() => expect([ListLabels.of(host), active()]).toEqual([["--and", "--any"], "--any"]), { timeout: SpecWait.milliseconds });
    await writeAsync("\b\u001b[Kl");
    await vi.waitFor(() => expect([ListLabels.of(host), active()]).toEqual([["--all", "--almost-all"], "--all"]), { timeout: SpecWait.milliseconds });
    await writeAsync("x");

    await vi.waitFor(() => expect(listElement()).toBeNull(), { timeout: SpecWait.milliseconds });
  });

  it("closes when the line no longer starts as it did, and when the shell leaves it", async () => {
    await openAsync();
    await listAsync();

    await writeAsync("\b\b\b\b");
    await vi.waitFor(() => expect(listElement()).toBeNull(), { timeout: SpecWait.milliseconds });
    await writeAsync("\u001b[K --a");
    await listAsync();
    suggestion.endInput();
    await writeAsync("\r\n");

    await vi.waitFor(() => expect(listElement()).toBeNull(), { timeout: SpecWait.milliseconds });
  });

  it("keeps the list for text and Backspace, which go to the shell, and closes it for any other key or with a modifier", async () => {
    await openAsync();
    await listAsync();

    expect([list.take(key("l")), list.take(key("L", { shiftKey: true })), list.take(key("Backspace")), list.take(key("ArrowLeft", {}, "keyup"))])
      .toEqual([false, false, false, false]);
    expect(listElement()).not.toBeNull();
    expect(list.take(key("Tab", { shiftKey: true }))).toBe(false);
    expect(listElement()).toBeNull();
    for (const init of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
      await listAsync();
      expect(list.take(key("l", init))).toBe(false);
      expect(listElement()).toBeNull();
    }
  });

  it("closes for Escape, sending nothing, and for a blur, a resize, a scroll, a new completer, turning off and its disposal", async () => {
    await openAsync();
    const closers: readonly (() => void | Promise<void>)[] = [
      () => void list.take(key("Escape")),
      () => void terminal.textarea?.dispatchEvent(new FocusEvent("blur")),
      () => terminal.resize(39, 5),
      () => writeAsync("\r\n".repeat(6)),
      () => list.setCompleter(async line => answerAsync(line)),
      () => list.enable(false)
    ];
    for (const close of closers) {
      list.enable(true);
      await writeAsync("\r\n$ ");
      suggestion.startInput();
      await writeAsync("ls --a");
      await listAsync();
      await close();
      await vi.waitFor(() => expect(listElement()).toBeNull(), { timeout: SpecWait.milliseconds });
      expect(ARIA_STATE.map(t => terminal.textarea?.getAttribute(t))).toEqual([null, null, null, null]);
    }
    list.enable(true);
    await listAsync();
    list.dispose();

    expect([listElement(), inputs]).toEqual([null, []]);
  });

  it("gives the shell its Tab when nothing can follow or the request fails, which it logs, and sends nothing after the runtime sent it", async () => {
    await openAsync();
    const answers: (() => Promise<TerminalCompletion>)[] = [
      async () => new TerminalCompletion(3, []),
      async () => {
        throw new Error("The runtime is gone.");
      },
      async () => new TerminalCompletion(6, [], true)
    ];
    answerAsync = () => (answers.shift() ?? (async () => new TerminalCompletion(6, [], true)))();
    vi.useFakeTimers({ toNotFake: ["requestIdleCallback", "cancelIdleCallback"] });

    list.take(key("Tab"));
    await vi.waitFor(() => expect(inputs).toEqual(["\t"]), { timeout: SpecWait.milliseconds });
    await writeFakedAsync("\u0007");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(suggestion.readLine()).toBe("ls --a");
    list.take(key("Tab"));
    await vi.waitFor(() => expect(inputs).toEqual(["\t", "\t"]), { timeout: SpecWait.milliseconds });
    await writeFakedAsync("\u0007");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(suggestion.readLine()).toBe("ls --a");
    list.take(key("Tab"));
    await vi.waitFor(() => expect(asked).toHaveLength(3), { timeout: SpecWait.milliseconds });
    await writeFakedAsync(String.empty);

    expect(logs).toEqual(["The terminal could not list completions, so it sent Tab to the shell: The runtime is gone."]);
    expect(inputs).toEqual(["\t", "\t"]);
    expect(listElement()).toBeNull();
  });

  it("ends a waiting request for a key that reaches the shell, so the next Tab asks for the line it made, and keeps it for a modifier or Tab", async () => {
    const releases: (() => void)[] = [];
    answerAsync = () => new Promise<TerminalCompletion>(resolve => releases.push(() => resolve(new TerminalCompletion(3, options))));
    await openAsync();

    list.take(key("Tab"));
    expect([list.take(key("Shift", { shiftKey: true })), list.take(key("Tab")), list.take(key("ArrowLeft", {}, "keyup"))]).toEqual([false, true, false]);
    expect(asked).toHaveLength(1);
    expect(list.take(key("l"))).toBe(false);
    await writeAsync("l");
    expect(list.take(key("Tab"))).toBe(true);
    releases.shift()?.();
    releases.shift()?.();

    await vi.waitFor(() => expect(ListLabels.of(host)).toEqual(["--all", "--almost-all"]), { timeout: SpecWait.milliseconds });
    expect(asked).toEqual([new CompletionAsk("ls --a", 6), new CompletionAsk("ls --al", 7)]);
    expect(inputs).toEqual([]);
  });

  it("asks again, without the shell, for the line once its word is shorter than the one asked for, keeping the list until the reply", async () => {
    const wider: readonly TerminalCompletionItem[] = [...options, new TerminalCompletionItem("--block-size", "--block-size", TerminalCompletionKind.Option)];
    const releases: (() => void)[] = [];
    await openAsync();
    await listAsync();
    answerAsync = () => new Promise<TerminalCompletion>(resolve => releases.push(() => resolve(new TerminalCompletion(3, wider))));

    await writeAsync("\b\u001b[K");
    await vi.waitFor(() => expect(asked).toEqual([new CompletionAsk("ls --a", 6), new CompletionAsk("ls --", 5)]), { timeout: SpecWait.milliseconds });
    expect([ListLabels.of(host), shellAsks]).toEqual([options.map(t => t.text), [true, false]]);
    releases.shift()?.();

    await vi.waitFor(() => expect(ListLabels.of(host)).toEqual(wider.map(t => t.text)), { timeout: SpecWait.milliseconds });
    expect([active(), inputs]).toEqual(["--all", []]);
  });

  it("keeps the list while a word none of its choices starts with waits for the reply for its line, then lists that reply's choices", async () => {
    const releases: (() => void)[] = [];
    await openAsync();
    await listAsync();
    answerAsync = () => new Promise<TerminalCompletion>(resolve =>
      releases.push(() => resolve(new TerminalCompletion(3, [new TerminalCompletionItem("--block-size", "--block-size", TerminalCompletionKind.Option)]))));

    await writeAsync("\b\u001b[Kb");
    await vi.waitFor(() => expect(asked).toEqual([new CompletionAsk("ls --a", 6), new CompletionAsk("ls --b", 6)]), { timeout: SpecWait.milliseconds });
    expect(ListLabels.of(host)).toEqual(options.map(t => t.text));
    releases.shift()?.();

    await vi.waitFor(() => expect(ListLabels.of(host)).toEqual(["--block-size"]), { timeout: SpecWait.milliseconds });
  });

  it("takes Enter without executing the line while none of the waiting choices fits", async () => {
    const releases: (() => void)[] = [];
    await openAsync();
    await listAsync();
    answerAsync = () => new Promise<TerminalCompletion>(resolve => releases.push(() => resolve(new TerminalCompletion(3, options))));
    await writeAsync("\b\u001b[Kb");
    await vi.waitFor(() => expect(asked).toHaveLength(2), { timeout: SpecWait.milliseconds });
    const enter: KeyboardEvent = key("Enter");
    const released: KeyboardEvent = key("Enter", {}, "keyup");

    expect([list.take(released), released.defaultPrevented, Object.isNull(listElement())]).toEqual([true, true, false]);
    expect([list.take(enter), enter.defaultPrevented, Object.isNull(listElement())]).toEqual([true, true, false]);
    releases.shift()?.();
    await writeAsync(String.empty);

    expect([listElement(), inputs]).toEqual([null, []]);
  });

  it("takes Tab and inserts nothing while the reply for its line waits and none of its choices starts with the word, then lists that reply's choices", async () => {
    const releases: (() => void)[] = [];
    await openAsync();
    await listAsync();
    answerAsync = () => new Promise<TerminalCompletion>(resolve =>
      releases.push(() => resolve(new TerminalCompletion(3, [new TerminalCompletionItem("--block-size", "--block-size", TerminalCompletionKind.Option)]))));
    await writeAsync("\b\u001b[Kb");
    await vi.waitFor(() => expect(asked).toHaveLength(2), { timeout: SpecWait.milliseconds });
    const tabs: readonly KeyboardEvent[] = [key("Tab"), key("Tab", {}, "keyup")];

    expect(tabs.map(t => [list.take(t), t.defaultPrevented])).toEqual([[true, true], [true, true]]);
    expect([Object.isNull(listElement()), inputs, asked]).toEqual([false, [], [new CompletionAsk("ls --a", 6), new CompletionAsk("ls --b", 6)]]);
    releases.shift()?.();
    await vi.waitFor(() => expect(ListLabels.of(host)).toEqual(["--block-size"]), { timeout: SpecWait.milliseconds });
    list.take(key("Enter"));

    expect(inputs).toEqual(["lock-size"]);
  });

  it("drops a reply for a shorter word once the word changed again or the list closed, and lists the reply for the line as it is", async () => {
    const releases: ((items: readonly TerminalCompletionItem[]) => void)[] = [];
    const later: TerminalCompletionItem = new TerminalCompletionItem("-l", "-l", TerminalCompletionKind.Option);
    await openAsync();
    await listAsync();
    answerAsync = () => new Promise<TerminalCompletion>(resolve => releases.push(items => resolve(new TerminalCompletion(3, items))));

    await writeAsync("\b\u001b[K");
    await vi.waitFor(() => expect(asked).toHaveLength(2), { timeout: SpecWait.milliseconds });
    await writeAsync("\b\u001b[K");
    await vi.waitFor(() => expect(asked).toHaveLength(3), { timeout: SpecWait.milliseconds });
    releases.shift()?.([new TerminalCompletionItem("--stale", "--stale", TerminalCompletionKind.Option)]);
    releases.shift()?.([...options, later]);
    await vi.waitFor(() => expect(ListLabels.of(host)).toEqual([...options, later].map(t => t.text)), { timeout: SpecWait.milliseconds });
    await writeAsync("\b\u001b[K");
    await vi.waitFor(() => expect(asked).toHaveLength(4), { timeout: SpecWait.milliseconds });
    list.take(key("Escape"));
    releases.shift()?.(options);
    await writeAsync(String.empty);

    expect([listElement(), inputs, asked.map(t => t.line)]).toEqual([null, [], ["ls --a", "ls --", "ls -", "ls "]]);
  });

  it("closes the list when the reply for a shorter word has nothing or the request fails, which it logs, and gives the shell no Tab", async () => {
    await openAsync();
    const answers: (() => Promise<TerminalCompletion>)[] = [
      async () => new TerminalCompletion(3, []),
      async () => {
        throw new Error("The runtime is gone.");
      }
    ];
    for (const answer of answers) {
      answerAsync = async () => new TerminalCompletion(3, options);
      await writeAsync("\r\n$ ");
      suggestion.startInput();
      await writeAsync("ls --a");
      await listAsync();
      answerAsync = answer;
      await writeAsync("\b\u001b[K");
      await vi.waitFor(() => expect(listElement()).toBeNull(), { timeout: SpecWait.milliseconds });
    }

    expect([logs, inputs]).toEqual([["The terminal could not list completions again for a shorter word, so it closed the list: The runtime is gone."], []]);
  });

  it("leaves the keys an input method composes with to it, with the list open or not", async () => {
    await openAsync();
    const composing: readonly KeyboardEvent[] = [key("Tab", { isComposing: true }), key("Process")];

    expect(composing.map(t => list.take(t))).toEqual([false, false]);
    expect(asked).toEqual([]);
    await listAsync();
    const keys: readonly KeyboardEvent[] = [key("Enter", { isComposing: true }), key("ArrowDown", { isComposing: true }), key("Process")];

    expect(keys.map(t => list.take(t))).toEqual([false, false, false]);
    expect(keys.map(t => t.defaultPrevented)).toEqual([false, false, false]);
    expect([Object.isNull(listElement()), active(), inputs]).toEqual([false, "--all", []]);
  });

  describe("with the last letters still on their way back from the shell", () => {
    const LONG: string = `${"x".repeat(34)} cd`;
    const folders: readonly TerminalCompletionItem[] = ["foam", "folder", "fork"].map(t => new TerminalCompletionItem(t, t, TerminalCompletionKind.Folder));

    beforeEach(() => {
      answerAsync = async line => new TerminalCompletion(line.lastIndexOf(" ") + 1, folders);
    });

    async function openAtAsync(row: number, line: string): Promise<void> {
      await openAsync(5, true, String.empty);
      await writeAsync(`${"\r\n".repeat(row)}\r$ `);
      suggestion.startInput();
      await writeAsync(line);
    }

    async function askAsync(): Promise<void> {
      const count: number = asked.length;
      expect(list.take(key("Tab"))).toBe(true);
      expect(asked).toHaveLength(count + 1);
      await answerAsync(String.empty);
      await Promise.resolve();
    }

    function placeOf(element: HTMLElement): readonly [number, number] {
      const screen: DOMRect = host.querySelector(Resources.xtermScreenSelector)?.getBoundingClientRect() ?? new DOMRect();
      const box: DOMRect = element.getBoundingClientRect();
      return [Math.round((box.left - screen.left) / (screen.width / terminal.cols) * 10) / 10, Math.round((box.top - screen.top) / (screen.height / terminal.rows) * 10) / 10];
    }

    it.each([
      ["the word and the blank before it", 0, "cd", " fo", 5, 1],
      ["a part of the word", 0, "cd f", "o", 5, 1],
      ["a wide and a combining character before the word", 0, "cd ", "\u754ce\u0301 fo", 9, 1],
      ["a word that wraps to the next row", 0, LONG, " fo", 0, 2],
      ["a wide character that doesn't fit its row", 0, LONG, "\u754c fo", 3, 2],
      ["a word that wraps on the last row, which scrolls the screen", 4, LONG, " fo", 0, 5]
    ])("opens at the word once the prompt shows %s, for choices that came before or after it, and inserts the rest of one", async (_name, row, drawn, typed, column, below) => {
      for (const isEarly of [true, false]) {
        let release: () => void = () => undefined;
        const released: Promise<void> = new Promise<void>(resolve => release = resolve);
        const line: string = drawn + typed;
        answerAsync = async () => {
          if (!isEarly)
            await released;
          return new TerminalCompletion(line.lastIndexOf(" ") + 1, folders);
        };
        await openAtAsync(row, drawn);
        terminal.input(typed);
        expect(list.take(key("Tab"))).toBe(true);
        await writeAsync("\u001b[?25h");
        const early: HTMLElement | null = listElement();
        await writeAsync(typed);
        release();
        await vi.waitFor(() => expect(ListLabels.of(host)).toEqual(["foam", "folder", "fork"]), { timeout: SpecWait.milliseconds });
        const place: readonly [number, number] = placeOf(listElement() ?? host);
        list.take(key("Tab"));

        expect([early, asked.splice(0), inputs.splice(0), listElement()]).toEqual([null, [new CompletionAsk(line, line.length)], [typed, "am"], null]);
        expect(place).toEqual([column, below]);
        list.dispose();
        suggestion.dispose();
        terminal.dispose();
      }
    });

    it("closes when the person scrolls away from the prompt, with the list open or its choices on their way", async () => {
      await openAtAsync(4, LONG);
      terminal.input(" fo");
      await writeAsync(" fo");
      await listAsync();
      terminal.scrollLines(-1);
      const open: HTMLElement | null = listElement();
      terminal.scrollToBottom();
      expect(list.take(key("Tab"))).toBe(true);
      terminal.scrollLines(-1);

      expect([open, list.take(key("Enter"))]).toEqual([null, false]);
    });

    it("drops the choices on their way when output that scrolls the screen ends the prompt", async () => {
      answerAsync = () => new Promise<TerminalCompletion>(() => undefined);
      await openAtAsync(4, "cd fo");
      expect([list.take(key("Tab")), list.take(key("Enter"))]).toEqual([true, true]);

      await writeAsync("\r\ndone\r\n");

      expect(list.take(key("Enter"))).toBe(false);
    });

    it("narrows for keys typed before the prompt shows the line the choices are for, and inserts the rest of one for the line with them", async () => {
      await openAsync(5, true, "cd");
      terminal.input(" fo");
      await askAsync();

      terminal.input("l");
      await writeAsync(" fo");
      const first: readonly string[] = ListLabels.of(host);
      await writeAsync("l");
      const narrowed: readonly string[] = ListLabels.of(host);
      terminal.input("d");
      list.take(key("Tab"));

      expect([first, narrowed]).toEqual([["foam", "folder", "fork"], ["folder"]]);
      expect([asked.length, inputs, listElement()]).toEqual([1, [" fo", "l", "d", "er"], null]);
    });

    it("inserts nothing for a word a Backspace on its way shortens, however long the shell is quiet after the letters", async () => {
      await openAsync(5, true, "cd");
      terminal.input(" fo");
      await askAsync();
      vi.useFakeTimers();

      terminal.input("\u007f");
      await writeFakedAsync(" fo");
      await vi.advanceTimersByTimeAsync(Resources.inputQuietMilliseconds * 3);
      const quiet: readonly unknown[] = [listElement(), list.take(key("Tab")), list.take(key("Enter"))];
      await writeFakedAsync("\b\u001b[K");
      await vi.advanceTimersByTimeAsync(Resources.inputQuietMilliseconds);
      const taken: boolean = list.take(key("Tab"));
      vi.useRealTimers();
      await vi.waitFor(() => expect(listElement()).not.toBeNull(), { timeout: SpecWait.milliseconds });
      list.take(key("Tab"));

      expect([quiet, taken]).toEqual([[null, false, false], true]);
      expect([asked.map(t => t.line), inputs]).toEqual([["cd fo", "cd f"], [" fo", "\u007f", "oam"]]);
    });

    it.each([
      ["with them", String.empty, " fo\b\u001b[Ka"],
      ["after a part of them", " f", "o\b\u001b[Ka"],
      ["after them", " fo", "\b\u001b[Ka"]
    ])("asks again for a word corrected before the prompt showed its letters, once the shell draws the correction %s and goes quiet", async (_name, letters, correction) => {
      await openAsync(5, true, "cd");
      terminal.input(" fo");
      await askAsync();
      vi.useFakeTimers();

      terminal.input("\u007f");
      terminal.input("a");
      await writeFakedAsync(`\u001b[?25h${letters}`);
      await vi.advanceTimersByTimeAsync(Resources.inputQuietMilliseconds * 3);
      const early: boolean = list.take(key("Tab"));
      await writeFakedAsync(correction);
      const drawn: boolean = list.take(key("Tab"));
      await vi.advanceTimersByTimeAsync(Resources.inputQuietMilliseconds);
      const quiet: boolean = list.take(key("Tab"));
      vi.useRealTimers();

      expect([early, drawn, quiet]).toEqual([false, false, true]);
      expect([asked.map(t => t.line), inputs]).toEqual([["cd fo", "cd fa"], [" fo", "\u007f", "a"]]);
    });

    it("closes an open list for a Backspace that follows a letter the prompt doesn't show yet", async () => {
      await openAsync(5, true, "cd fo");
      await listAsync();

      terminal.input("l");
      const typed: boolean = Object.isNull(listElement());
      terminal.input("\u007f");

      expect([typed, listElement()]).toEqual([false, null]);
    });

    it("drops the waiting choices for a key that is neither text nor a modifier, which goes to the shell, and asks again for Tab", async () => {
      await openAsync(5, true, "cd");
      terminal.input(" fo");
      await askAsync();

      list.take(key("Shift"));
      await askAsync();
      const enter: boolean = list.take(key("Enter"));
      await writeAsync(" fo");

      expect([enter, asked.length, listElement(), inputs]).toEqual([false, 2, null, [" fo"]]);
    });
  });

  it("drops a reply that comes after the line changed, or after the list closed meanwhile", async () => {
    const releases: (() => void)[] = [];
    answerAsync = line => new Promise<TerminalCompletion>(resolve => releases.push(() => resolve(new TerminalCompletion(line.length - 3, options))));
    await openAsync();

    list.take(key("Tab"));
    terminal.input("l");
    releases.shift()?.();
    await writeAsync("l");
    await vi.waitFor(() => {
      list.take(key("Tab"));
      expect(asked).toHaveLength(2);
    }, { timeout: SpecWait.milliseconds });
    list.close();
    releases.shift()?.();
    await writeAsync(String.empty);

    expect([listElement(), inputs, asked]).toEqual([null, ["l"], [new CompletionAsk("ls --a", 6), new CompletionAsk("ls --al", 7)]]);
  });

  it("opens under the word's first cell, above the cursor's row when it doesn't fit below and there is more room above, and inside the pane", async () => {
    await openAsync(10);
    const screen: DOMRect = host.querySelector(Resources.xtermScreenSelector)?.getBoundingClientRect() ?? new DOMRect();
    const box: DOMRect = host.getBoundingClientRect();
    const cellWidth: number = screen.width / 40;
    const cellHeight: number = screen.height / 10;

    let element: HTMLElement = await listAsync();
    expect(element.getBoundingClientRect().left - box.left).toBeCloseTo(screen.left - box.left + 5 * cellWidth, 1);
    expect(element.getBoundingClientRect().top - box.top).toBeCloseTo(screen.top - box.top + cellHeight, 1);
    list.close();
    await writeAsync(`${"\r\n".repeat(9)}$ `);
    suggestion.startInput();
    await writeAsync(`${" ".repeat(32)}--a`);
    element = await listAsync();

    expect(element.getBoundingClientRect().bottom - box.top).toBeCloseTo(screen.top - box.top + 9 * cellHeight, 1);
    expect(element.getBoundingClientRect().right - box.left).toBeLessThanOrEqual(box.width + 0.01);
  });

  it("opens below the cursor's row when it fits neither way and there is no more room above", async () => {
    host.style.height = "48px";
    await openAsync(2);
    const screen: DOMRect = host.querySelector(Resources.xtermScreenSelector)?.getBoundingClientRect() ?? new DOMRect();

    const element: HTMLElement = await listAsync();

    expect(element.getBoundingClientRect().top - host.getBoundingClientRect().top)
      .toBeCloseTo(screen.top - host.getBoundingClientRect().top + screen.height / 2, 1);
  });

  it("works on a terminal that isn't open yet, which has no input or screen to place it by", async () => {
    await openAsync(5, false);

    await listAsync();
    list.take(key("ArrowDown"));
    list.take(key("Escape"));

    expect([listElement(), inputs]).toEqual([null, []]);
  });
});
