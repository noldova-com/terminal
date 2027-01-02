/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { LiveAnnouncer } from "@angular/cdk/a11y";
import { ErrorHandler, type Provider } from "@angular/core";
import { TestBed, type ComponentFixture } from "@angular/core/testing";
import type { SettingEntry } from "@noldova/desktop.protocol";
import { LinkPlace, type IInAppBrowser, type ISelectionSource } from "@noldova/desktop.window";
import {
  EndedBy, Resources as ProtocolResources, TerminalAckParams, TerminalCompletion, TerminalCompletionItem, TerminalCompletionKind, TerminalExit, TerminalInputEdge, TerminalInputMark, TerminalInputStart,
  TerminalLine, TerminalLineRange, TerminalMissingCommands, TerminalNames, TerminalPaneReference, TerminalResizeParams, TerminalShellKind, TerminalSize, TerminalTextRun,
  TerminalVisibilityParams, WindowsPty
} from "@noldova/terminal.protocol";
import { LinkGesture } from "@noldova/ui.components.angular";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { cdp } from "vitest/browser";

import { TerminalPaneComponent } from "../../../../src/app/components/terminal-pane/terminal-pane.component.ts";
import { CommandColoring } from "../../../../src/app/services/command-coloring.ts";
import { CommandSuggestion } from "../../../../src/app/services/command-suggestion.ts";
import { PaneActions } from "../../../../src/app/services/pane-actions.ts";
import { PaneSelection } from "../../../../src/app/services/pane-selection.ts";
import { SessionSizing } from "../../../../src/app/services/session-sizing.ts";
import { TerminalFocus } from "../../../../src/app/services/terminal-focus.ts";
import { TerminalConnection } from "../../../../src/app/services/terminal-connection.ts";
import { TerminalPager } from "../../../../src/app/services/terminal-pager.ts";
import { Resources } from "../../../../src/resources.ts";
import { BoundKeys } from "../../../fixtures/bound-keys.fixture.ts";
import { Contrast } from "../../../fixtures/contrast.fixture.ts";
import { EmulatedMediaFixture } from "../../../fixtures/emulated-media.fixture.ts";
import { ErrorRecorder } from "../../../fixtures/error-recorder.fixture.ts";
import { FakeRuntime } from "../../../fixtures/fake-runtime.fixture.ts";
import { KeyBinding } from "../../../fixtures/key-binding.fixture.ts";
import { PaneHost } from "../../../fixtures/pane-host.fixture.ts";
import { ReachedKey } from "../../../fixtures/reached-key.fixture.ts";
import { SpecWait } from "../../../fixtures/spec-wait.fixture.ts";

const COPY: KeyboardEventInit = PaneHost.isMac ? { key: "c", metaKey: true } : { key: "C", ctrlKey: true, shiftKey: true };
const OPEN: MouseEventInit = PaneHost.isMac ? { metaKey: true } : { ctrlKey: true };
class ScrollPlace {
  public readonly top: number;
  public readonly rows: number;

  public constructor(top: number, rows: number) {
    this.top = top;
    this.rows = rows;
  }
}

class SelectionRead {
  public readonly hasSelection: boolean;
  public readonly text: string;

  public constructor(hasSelection: boolean, text: string) {
    this.hasSelection = hasSelection;
    this.text = text;
  }

  public static of(source: ISelectionSource): SelectionRead {
    return new SelectionRead(source.hasSelection(), source.readSelection());
  }
}

class TwoPanes {
  public readonly wide: PaneHost<TerminalPaneComponent>;
  public readonly narrow: ComponentFixture<TerminalPaneComponent>;
  public readonly element: HTMLElement;
  public readonly drawnBy: (offset: number) => number;

  public constructor(wide: PaneHost<TerminalPaneComponent>, narrow: ComponentFixture<TerminalPaneComponent>, element: HTMLElement,
    drawnBy: (offset: number) => number) {
    this.wide = wide;
    this.narrow = narrow;
    this.element = element;
    this.drawnBy = drawnBy;
  }
}

const IN_APP_BROWSER: IInAppBrowser = { placeFor: () => LinkPlace.InApp, openAsync: async () => undefined };
const SYSTEM_ON_MODIFIED_BROWSER: IInAppBrowser = {
  placeFor: (_url: string, gesture: LinkGesture) => gesture === LinkGesture.Modified ? LinkPlace.System : LinkPlace.InApp,
  openAsync: async () => undefined
};

function createPane(isShown: boolean = false, runtime: FakeRuntime = new FakeRuntime(), providers: readonly Provider[] = []): PaneHost<TerminalPaneComponent> {
  return new PaneHost(TerminalPaneComponent, isShown, { sessionId: "s1" }, runtime, providers);
}

/** A shown pane then draws its rows as elements, whose text a spec can read. */
function refuseWebGl(): void {
  const getContext: HTMLCanvasElement["getContext"] = HTMLCanvasElement.prototype.getContext;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockImplementation(function (this: HTMLCanvasElement, kind: string, options?: unknown): RenderingContext | null {
      return kind === "webgl2" ? null : getContext.call(this, kind, options);
    });
}

async function refontAsync(host: PaneHost<TerminalPaneComponent>, family: string): Promise<void> {
  document.documentElement.style.setProperty("--nol-font-mono", family);
  await vi.waitFor(() => expect(getComputedStyle(host.element.querySelector(".xterm-rows") ?? host.element).fontFamily).toBe(family), { timeout: SpecWait.milliseconds });
}

async function emulateAsync(query: string, name: string, value: string): Promise<void> {
  const media: MediaQueryList = matchMedia(query);
  if (media.matches)
    throw new Error(`${query} already matches here, so turning on ${name}: ${value} changes nothing; run the spec where it doesn't match.`);
  const changed: Promise<void> = new Promise<void>(resolve => {
    media.onchange = () => resolve();
  });
  await EmulatedMediaFixture.emulateAsync(name, value);
  await changed;
}

function sessionsOf(sent: readonly unknown[]): readonly string[] {
  return sent.map(t => TerminalPaneReference.fromJson(t).sessionId);
}

function rowsOf(host: PaneHost<TerminalPaneComponent>): number {
  return host.element.querySelectorAll(".xterm-rows > div").length;
}

function scrolled(host: PaneHost<TerminalPaneComponent>): ScrollPlace {
  const bar: HTMLElement = PaneHost.find(host.element, ".nol-terminal-pane-scrollbar", HTMLElement);
  const range: HTMLElement = PaneHost.find(bar, ":scope > *", HTMLElement);
  const row: number = bar.clientHeight / rowsOf(host);
  return new ScrollPlace(Math.round(bar.scrollTop / row), Math.round(range.getBoundingClientRect().height / row));
}

function pageUp(host: PaneHost<TerminalPaneComponent>, times: number): void {
  for (let index = 0; index < times; index++)
    host.press({ key: "PageUp", code: "PageUp", keyCode: 33, shiftKey: true });
}

function storeLines(host: PaneHost<TerminalPaneComponent>): void {
  host.runtime.snapshot = Array.from({ length: 40 }, (_t, index) => `row ${index + 1}`).join("\r\n");
  host.runtime.offset = host.runtime.snapshot.length;
  host.runtime.storedLines = Array.from({ length: 300 }, (_t, index) => `stored ${index}`)
    .map(t => new TerminalLine(t, false, [new TerminalTextRun(t.length, -1, -1, 0)]));
  host.runtime.stored = new TerminalLineRange(0, 300);
}

async function pageStoredInAsync(host: PaneHost<TerminalPaneComponent>): Promise<void> {
  await vi.waitFor(() => expect(host.text).toContain("row 40"), { timeout: SpecWait.milliseconds });
  await vi.waitFor(() => expect(scrolled(host)).toEqual(new ScrollPlace(40 - rowsOf(host), 40)), { timeout: SpecWait.milliseconds });
  host.runtime.size = TerminalResizeParams.fromJson(host.runtime.context.sent(TerminalNames.resizeMethod).at(-1) ?? null).size;
  pageUp(host, Math.ceil(scrolled(host).top / (rowsOf(host) - 1)));
  await vi.waitFor(() => expect(scrolled(host)).toEqual(new ScrollPlace(300, 340)), { timeout: SpecWait.milliseconds });
}

async function openTypedAsync(host: PaneHost<TerminalPaneComponent>): Promise<void> {
  host.runtime.commands = ["git status"];
  host.runtime.snapshot = "$ git st";
  host.runtime.offset = 8;
  host.runtime.input = new TerminalInputStart(0, 2);
  await host.attachedAsync();
  await vi.waitFor(() => expect(host.text).toContain("$ git st"), { timeout: SpecWait.milliseconds });
}

function addField(): HTMLInputElement {
  const field: HTMLInputElement = document.body.appendChild(document.createElement("input"));
  onTestFinished(() => field.remove());
  return field;
}

class ShownCompletions {
  public static async openAsync(): Promise<PaneHost<TerminalPaneComponent>> {
    const style: HTMLStyleElement = document.createElement("style");
    style.textContent = `.${Resources.completionListClass} { position: absolute; }`;
    document.head.append(style);
    onTestFinished(() => style.remove());
    const host: PaneHost<TerminalPaneComponent> = createPane(true);
    host.runtime.context.handlers.set(TerminalNames.completeMethod, async () => new TerminalCompletion(4, [
      new TerminalCompletionItem("stash", "stash", TerminalCompletionKind.Command),
      new TerminalCompletionItem("status", "status", TerminalCompletionKind.Command)
    ])
      .toJson());
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.element.querySelector(".xterm-screen canvas")).not.toBeNull(), { timeout: SpecWait.milliseconds });
    await vi.waitFor(() => expect(PaneHost.lastSize(host.runtime)).not.toBe(""), { timeout: SpecWait.milliseconds });
    host.runtime.output("s1", 0, "$ ", [new TerminalInputMark(2, TerminalInputEdge.Start)]);
    host.runtime.output("s1", 2, "git st");
    await vi.waitFor(() => expect(host.runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: 8 }), { timeout: SpecWait.milliseconds });
    host.textarea.focus();
    host.press({ key: "Tab", code: "Tab", keyCode: 9 });
    await vi.waitFor(() => expect(host.element.querySelectorAll(`.${Resources.completionClass}`)).toHaveLength(2), { timeout: SpecWait.milliseconds });
    return host;
  }
}

class CellColor {
  public static of(element: HTMLElement, text: string): string {
    const cell: Element | undefined = [...element.querySelectorAll(".xterm-rows span")].find(t => t.textContent === text);
    return Object.isUndefined(cell) ? String.empty : getComputedStyle(cell).color;
  }
}

describe("TerminalPaneComponent", () => {
  afterEach(async () => {
    await EmulatedMediaFixture.resetAsync();
    vi.restoreAllMocks();
    document.documentElement.style.removeProperty("--nol-text-terminal");
    document.documentElement.style.removeProperty("--nol-font-mono");
    document.documentElement.style.removeProperty("font-size");
  });

  it("shows the session's snapshot, then its output, and acknowledges what it drew", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.snapshot = "hello";
    host.runtime.offset = 5;

    await host.startAsync();
    await vi.waitFor(() => expect(host.text).toContain("hello"), { timeout: SpecWait.milliseconds });
    host.runtime.output("s1", 5, " world");

    await vi.waitFor(() => expect(host.text).toContain("hello world"), { timeout: SpecWait.milliseconds });
    await vi.waitFor(() => expect(host.runtime.context.sent(TerminalNames.ackMethod)).toEqual([{ sessionId: "s1", paneId: expect.any(String), offset: 11 }]),
      { timeout: SpecWait.milliseconds });
  });

  it("keeps the prompt on the cursor's row when a Windows pane grows after output, as ConPTY moves the cursor and repaints nothing", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.windowsPty = new WindowsPty(26_100);
    host.runtime.snapshot = Array.from({ length: 60 }, (_t, index) => String(index + 1)).join("\r\n") + "\r\n$ ";
    host.runtime.offset = host.runtime.snapshot.length;
    host.fixture.detectChanges();
    PaneHost.fill(host.element);
    host.element.style.blockSize = "30rem";
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.text).toContain("60"), { timeout: SpecWait.milliseconds });
    const tall: number = rowsOf(host);
    host.element.style.blockSize = "15rem";
    await vi.waitFor(() => expect(rowsOf(host)).toBeLessThan(tall), { timeout: SpecWait.milliseconds });
    host.element.style.blockSize = "30rem";
    await vi.waitFor(() => expect(rowsOf(host)).toBe(tall), { timeout: SpecWait.milliseconds });

    host.runtime.output("s1", host.runtime.offset, `\u001b[${String(tall)};3Hls`);

    await vi.waitFor(() => expect(host.text).toContain("ls"), { timeout: SpecWait.milliseconds });
    const rows: readonly string[] = Array.from(host.element.querySelectorAll(".xterm-rows > div"), t => t.textContent.trimEnd());
    expect([rows.at(-2), rows.at(-1), rows.filter(t => t.startsWith("$")).length]).toEqual(["60", "$ ls", 1]);
  });

  it("draws with WebGL and reports itself visible while shown, and gives both up while hidden and off the screen", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane(true);
    host.runtime.windowsPty = new WindowsPty(19_045);

    await host.attachedAsync();
    await vi.waitFor(() => expect(host.element.querySelector(".xterm-screen canvas")).not.toBeNull(), { timeout: SpecWait.milliseconds });
    host.element.style.visibility = "hidden";
    host.shown.set(false);
    await host.settleAsync();

    expect(host.element.querySelector(".xterm-screen canvas")).toBeNull();
    await vi.waitFor(() => expect(host.runtime.context.sent(TerminalNames.visibilityMethod).map(t => TerminalVisibilityParams.fromJson(t).isVisible))
      .toEqual([true, false]),
      { timeout: SpecWait.milliseconds });
  });

  it("draws with the DOM renderer and logs why when WebGL can't load", async () => {
    refuseWebGl();
    const host: PaneHost<TerminalPaneComponent> = createPane(true);
    host.runtime.snapshot = "still drawn";

    await host.attachedAsync();

    await vi.waitFor(() => expect(host.text).toContain("still drawn"), { timeout: SpecWait.milliseconds });
    expect(host.runtime.context.logs.filter(t => t.startsWith("The terminal draws with the DOM renderer, since WebGL failed: "))).toHaveLength(1);
  });

  it("starts the shell at its own size from a pane hidden in a collapsed dock, and resizes it to the pane once the dock shows", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane(false);
    host.element.style.display = "none";

    await host.attachedAsync();
    await vi.waitFor(() => expect(PaneHost.lastSize(host.runtime)).toBe("80x24"), { timeout: SpecWait.milliseconds });
    host.show();
    await host.settleAsync();

    await vi.waitFor(() => expect(PaneHost.lastSize(host.runtime)).not.toBe("80x24"), { timeout: SpecWait.milliseconds });
    const size: TerminalSize | null = host.fixture.componentInstance.size;
    expect([PaneHost.lastSize(host.runtime), host.runtime.context.sent(TerminalNames.resizeMethod).length]).toEqual([`${size?.columns}x${size?.rows}`, 2]);
  });

  it("tells the size it has room for once it shows, though a terminal that attached out of view has that size already", async () => {
    const probe: PaneHost<TerminalPaneComponent> = createPane(true);
    await probe.attachedAsync();
    await vi.waitFor(() => expect(PaneHost.lastSize(probe.runtime)).not.toBe(String.empty), { timeout: SpecWait.milliseconds });
    const size: TerminalSize = probe.fixture.componentInstance.size ?? new TerminalSize(80, 24);
    probe.fixture.destroy();
    TestBed.resetTestingModule();
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.size = size;
    const host: PaneHost<TerminalPaneComponent> = createPane(false, runtime);
    const fitted: TerminalSize[] = [];
    host.fixture.componentInstance.fitted.subscribe(t => fitted.push(t));
    host.element.style.display = "none";
    await host.attachedAsync();
    await vi.waitFor(() => expect(PaneHost.lastSize(runtime)).toBe(`${size.columns}x${size.rows}`), { timeout: SpecWait.milliseconds });
    const hidden: number = fitted.length;

    host.show();

    await vi.waitFor(() => expect(fitted.at(-1)).toEqual(size), { timeout: SpecWait.milliseconds });
    expect([hidden, runtime.context.sent(TerminalNames.resizeMethod).length]).toEqual([0, 1]);
  });

  it("sends no size from a shown pane with no box yet, as in a minimized window, and fits the shell to the pane once the window shows", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane(true);
    host.element.style.display = "none";

    await host.attachedAsync();
    await host.settleAsync();
    const hidden: readonly unknown[] = [...host.runtime.context.sent(TerminalNames.resizeMethod)];
    host.element.style.display = "block";

    await vi.waitFor(() => expect(host.runtime.context.sent(TerminalNames.resizeMethod)).toHaveLength(1), { timeout: SpecWait.milliseconds });
    const size: TerminalSize | null = host.fixture.componentInstance.size;
    expect([hidden, PaneHost.lastSize(host.runtime)]).toEqual([[], `${size?.columns}x${size?.rows}`]);
    expect(PaneHost.lastSize(host.runtime)).not.toBe("80x24");
  });

  it("starts the shell at one row from a shown pane too small for one, and fits it to the pane as the window grows", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane(true);
    host.element.style.blockSize = "1px";
    host.fixture.detectChanges();
    PaneHost.fill(host.element);

    await host.attachedAsync();
    await vi.waitFor(() => expect(PaneHost.lastSize(host.runtime)).toMatch(/^\d+x1$/u), { timeout: SpecWait.milliseconds });
    host.element.style.blockSize = "20rem";

    await vi.waitFor(() => expect(PaneHost.lastSize(host.runtime)).not.toMatch(/x1$/u), { timeout: SpecWait.milliseconds });
    const size: TerminalSize | null = host.fixture.componentInstance.size;
    expect(PaneHost.lastSize(host.runtime)).toBe(`${size?.columns}x${size?.rows}`);
  });

  it("fits the shell to the pane", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane(true);

    await host.startAsync();

    await vi.waitFor(() => expect(host.runtime.context.sent(TerminalNames.resizeMethod).length).toBeGreaterThan(0), { timeout: SpecWait.milliseconds });
    expect(host.runtime.context.sent(TerminalNames.resizeMethod).at(-1)).not.toEqual({ sessionId: "s1", size: { cols: 80, rows: 24 } });
  });

  it("lets one pane size a session's shell in the window, the one focused last, and draws the other at its size", async () => {
    const wide: PaneHost<TerminalPaneComponent> = createPane(true);
    const sent = (): string => PaneHost.lastSize(wide.runtime);
    const drawn = (pane: TerminalPaneComponent): string => `${pane.size?.columns}x${pane.size?.rows}`;
    wide.fixture.detectChanges();
    PaneHost.fill(wide.element);
    await wide.startAsync();
    await vi.waitFor(() => expect(sent()).not.toBe(String.empty), { timeout: SpecWait.milliseconds });
    const wideSize: string = sent();
    const narrow: ComponentFixture<TerminalPaneComponent> = TestBed.createComponent(TerminalPaneComponent);
    document.body.append(wide.element);
    const element: HTMLElement = PaneHost.hostOf(narrow);
    element.style.inlineSize = "20rem";
    element.style.blockSize = "10rem";
    narrow.componentRef.setInput("sessionId", "s1");
    narrow.detectChanges();
    PaneHost.fill(element);
    await narrow.whenStable();
    await vi.waitFor(() => expect(element.querySelector("textarea")).not.toBeNull(), { timeout: SpecWait.milliseconds });
    wide.textarea.blur();
    PaneHost.find(element, "textarea", HTMLTextAreaElement).focus();

    await vi.waitFor(() => expect([sent(), drawn(wide.fixture.componentInstance)]).toEqual([drawn(narrow.componentInstance), drawn(narrow.componentInstance)]),
      { timeout: SpecWait.milliseconds });
    const narrowSize: string = sent();
    expect(narrowSize).not.toBe(wideSize);
    wide.textarea.focus();
    await vi.waitFor(() => expect([sent(), drawn(narrow.componentInstance)]).toEqual([wideSize, wideSize]), { timeout: SpecWait.milliseconds });
    const resizes: number = wide.runtime.context.sent(TerminalNames.resizeMethod).length;
    const asked = vi.spyOn(SessionSizing, "isSizing");
    element.style.inlineSize = "15rem";
    await vi.waitFor(() => expect(asked.mock.results.map(t => t.value)).toContain(false), { timeout: SpecWait.milliseconds });
    expect(wide.runtime.context.sent(TerminalNames.resizeMethod)).toHaveLength(resizes);
    wide.fixture.destroy();

    await vi.waitFor(() => expect(narrow.componentInstance.size?.columns).toBeLessThan(Number(narrowSize.split("x")[0])), { timeout: SpecWait.milliseconds });
    expect(sent()).toBe(drawn(narrow.componentInstance));
    narrow.destroy();
  });

  it("gives the shell its keys and keeps the window's command keys", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.attachedAsync();

    host.press({ key: "k", code: "KeyK", ctrlKey: !PaneHost.isMac, shiftKey: !PaneHost.isMac, metaKey: PaneHost.isMac });
    host.press({ key: "Enter", code: "Enter", keyCode: 13 });

    await vi.waitFor(() => expect(host.inputs).toEqual(["\r"]), { timeout: SpecWait.milliseconds });
  });

  it("leaves Toggle Terminal's and New Terminal's keys, Ctrl+` and Ctrl+Shift+`, to the window", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.attachedAsync();
    const reached: KeyboardEvent[] = [];
    const listener = (event: KeyboardEvent): void => {
      if (event.code === "Backquote")
        reached.push(event);
    };
    document.addEventListener("keydown", listener);

    host.press({ key: "`", code: "Backquote", keyCode: 192, ctrlKey: true });
    host.press({ key: "~", code: "Backquote", keyCode: 192, ctrlKey: true, shiftKey: true });
    host.press({ key: "Enter", code: "Enter", keyCode: 13 });
    document.removeEventListener("keydown", listener);

    await vi.waitFor(() => expect(host.inputs).toEqual(["\r"]), { timeout: SpecWait.milliseconds });
    expect(reached.map(t => ReachedKey.of(t))).toEqual([new ReachedKey("`", false), new ReachedKey("~", false)]);
  });

  it("marks its screen as keeping Ctrl keys, so the window reads Ctrl+Shift+key there as its Ctrl+key shortcut", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.attachedAsync();

    expect(host.element.querySelector(".nol-terminal-pane-screen")?.hasAttribute("data-nol-keeps-ctrl-keys")).toBe(true);
  });

  it("leaves a key the person bound to one of the module's commands to the window, and gives the shell the window's other Ctrl keys, which never reach the window", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.attachedAsync();
    host.runtime.context.answer("findWindowCommand", t => t.code === "KeyJ" ? "terminal.toggle" : t.code === "KeyK" ? "chats.find" : null);

    const reached: readonly ReachedKey[] = host.pressAll([{ key: "j", code: "KeyJ", keyCode: 74, ctrlKey: true }, { key: "k", code: "KeyK", keyCode: 75, ctrlKey: true }]);

    await vi.waitFor(() => expect(host.inputs).toEqual([String.fromCharCode(11)]), { timeout: SpecWait.milliseconds });
    expect(reached).toEqual([new ReachedKey("j", false)]);
  });

  it("leaves the keys of the window commands the Window commands setting names to the window, and gives the shell others, following the setting, which names none when it isn't a list", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.attachedAsync();
    host.runtime.context.changeSetting(Resources.windowCommandsSetting, ["chats.find", 3]);
    host.runtime.context.answer("findWindowCommand", t => t.code === "KeyK" ? "chats.find" : t.code === "KeyL" ? "chats.list" : null);
    const find: KeyboardEventInit = { key: "k", code: "KeyK", keyCode: 75, ctrlKey: true };

    const listed: readonly ReachedKey[] = host.pressAll([find, { key: "l", code: "KeyL", keyCode: 76, ctrlKey: true }]);
    host.runtime.context.changeSetting(Resources.windowCommandsSetting, "chats.find");
    const reached: readonly ReachedKey[] = [...listed, ...host.pressAll([find])];

    await vi.waitFor(() => expect(host.inputs).toEqual(["\u000c", "\u000b"]), { timeout: SpecWait.milliseconds });
    expect(reached).toEqual([new ReachedKey("k", false)]);
  });

  it("logs a Window commands setting it can't read, and gives the shell every other key", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.answer("readSettingAsync", () => Promise.reject(new Error("no settings")));
    const host: PaneHost<TerminalPaneComponent> = createPane(false, runtime);
    await host.attachedAsync();
    host.runtime.context.answer("findWindowCommand", t => t.code === "KeyK" ? "chats.find" : null);

    await vi.waitFor(() => expect(host.runtime.context.logs).toContain(Resources.formatWindowCommandsUnread(new Error("no settings"))), { timeout: SpecWait.milliseconds });
    host.press({ key: "k", code: "KeyK", keyCode: 75, ctrlKey: true });
    await vi.waitFor(() => expect(host.inputs).toEqual([String.fromCharCode(11)]), { timeout: SpecWait.milliseconds });
  });

  it("leaves Esc to the window only while its dock is maximized, and gives the shell Esc otherwise", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.attachedAsync();
    const escape: KeyboardEventInit = { key: "Escape", code: "Escape", keyCode: 27 };

    const docked: readonly ReachedKey[] = host.pressAll([escape]);
    host.fixture.componentRef.setInput("isDockMaximized", true);
    host.fixture.detectChanges();
    const maximized: readonly ReachedKey[] = host.pressAll([escape]);
    host.fixture.componentRef.setInput("isDockMaximized", false);
    host.fixture.detectChanges();
    const reached: readonly ReachedKey[] = [...docked, ...maximized, ...host.pressAll([escape])];

    await vi.waitFor(() => expect(host.inputs).toEqual(["\u001b", "\u001b"]), { timeout: SpecWait.milliseconds });
    expect(reached).toEqual([new ReachedKey("Escape", false)]);
  });

  it("gives the shell Esc in a maximized dock while a full-screen program runs on the alternate screen", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.snapshot = "\u001b[?1049hfull";
    host.runtime.offset = host.runtime.snapshot.length;
    await host.attachedAsync();
    host.fixture.componentRef.setInput("isDockMaximized", true);
    host.fixture.detectChanges();
    await vi.waitFor(() => expect(host.text).toContain("full"), { timeout: SpecWait.milliseconds });

    host.press({ key: "Escape", code: "Escape", keyCode: 27 });

    await vi.waitFor(() => expect(host.inputs).toEqual(["\u001b"]), { timeout: SpecWait.milliseconds });
  });

  it("leaves the keys of each of Noldova Desktop's shell commands to the window, and gives the shell Ctrl+A, Ctrl+E and the keys of its undo and close tab", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.attachedAsync();
    const windowKeys: readonly KeyBinding[] = [
      new KeyBinding({ key: "k", code: "KeyK", keyCode: 75, ctrlKey: true }, "desktop.search"),
      new KeyBinding({ key: "P", code: "KeyP", keyCode: 80, ctrlKey: true, shiftKey: true }, "desktop.showCommands"),
      new KeyBinding({ key: "Tab", code: "Tab", keyCode: 9, ctrlKey: true }, "desktop.nextTab"),
      new KeyBinding({ key: "Tab", code: "Tab", keyCode: 9, ctrlKey: true, shiftKey: true }, "desktop.previousTab"),
      new KeyBinding({ key: "b", code: "KeyB", keyCode: 66, ctrlKey: true }, "desktop.toggleLeftDock"),
      new KeyBinding({ key: "j", code: "KeyJ", keyCode: 74, ctrlKey: true }, "desktop.toggleBottomDock"),
      new KeyBinding({ key: "b", code: "KeyB", keyCode: 66, ctrlKey: true, altKey: true }, "desktop.toggleRightDock"),
      new KeyBinding({ key: "\"", code: "Quote", keyCode: 222, ctrlKey: true, shiftKey: true }, "desktop.maximizeDock"),
      new KeyBinding({ key: "F6", code: "F6", keyCode: 117 }, "desktop.focusNextRegion"),
      new KeyBinding({ key: "F6", code: "F6", keyCode: 117, shiftKey: true }, "desktop.focusPreviousRegion"),
      new KeyBinding({ key: "PageDown", code: "PageDown", keyCode: 34, ctrlKey: true, altKey: true }, "desktop.focusNextGroup"),
      new KeyBinding({ key: "PageUp", code: "PageUp", keyCode: 33, ctrlKey: true, altKey: true }, "desktop.focusPreviousGroup"),
      new KeyBinding({ key: "F10", code: "F10", keyCode: 121, altKey: true }, "desktop.focusToolbars"),
      new KeyBinding({ key: ",", code: "Comma", keyCode: 188, ctrlKey: true }, "desktop.openSettings"),
      new KeyBinding({ key: "/", code: "Slash", keyCode: 191, ctrlKey: true }, "desktop.showShortcuts")
    ];
    const undo: KeyboardEventInit = { key: "z", code: "KeyZ", keyCode: 90, ctrlKey: true };
    const closeTab: KeyboardEventInit = { key: "w", code: "KeyW", keyCode: 87, ctrlKey: true };
    const bound: BoundKeys = new BoundKeys([...windowKeys, new KeyBinding(undo, "desktop.undo"), new KeyBinding(closeTab, "desktop.closeTab")]);
    host.runtime.context.answer("findWindowCommand", t => bound.commandOf(t));

    const reached: readonly ReachedKey[] = host.pressAll([
      ...windowKeys.map(t => t.key),
      { key: "a", code: "KeyA", keyCode: 65, ctrlKey: true },
      undo,
      closeTab,
      { key: "e", code: "KeyE", keyCode: 69, ctrlKey: true }
    ]);

    await vi.waitFor(() => expect(host.inputs.join(String.empty)).toBe(String.fromCharCode(1, 26, 23, 5)), { timeout: SpecWait.milliseconds });
    expect(reached).toEqual(windowKeys.map(t => new ReachedKey(t.key.key ?? String.empty, false)));
    expect(new Set(windowKeys.map(t => t.command))).toEqual(Resources.desktopShellCommands);
  });

  it("leaves a key the person bound to one of Noldova Desktop's shell commands to the window, and gives the shell that command's default key once it's unbound", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.attachedAsync();
    const search: KeyboardEventInit = { key: "s", code: "KeyS", keyCode: 83, altKey: true };
    const bound: BoundKeys = new BoundKeys([new KeyBinding(search, "desktop.search")]);
    host.runtime.context.answer("findWindowCommand", t => bound.commandOf(t));

    const reached: readonly ReachedKey[] = host.pressAll([search, { key: "k", code: "KeyK", keyCode: 75, ctrlKey: true }]);

    await vi.waitFor(() => expect(host.inputs).toEqual([String.fromCharCode(11)]), { timeout: SpecWait.milliseconds });
    expect(reached).toEqual([new ReachedKey("s", false)]);
  });

  it("sends what an input method composes once, when the composition ends", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.attachedAsync();
    host.textarea.focus();

    await cdp().send("Input.imeSetComposition", { text: "にほん", selectionStart: 3, selectionEnd: 3 });
    await cdp().send("Input.imeSetComposition", { text: "日本", selectionStart: 2, selectionEnd: 2 });
    expect(host.inputs).toEqual([]);
    await cdp().send("Input.insertText", { text: "日本" });

    await vi.waitFor(() => expect(host.inputs).toEqual(["日本"]), { timeout: SpecWait.milliseconds });
  });

  it("gives the shell the program's mouse reports", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.snapshot = "\u001b[?1000h";
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.element.querySelector(".xterm.enable-mouse-events")).not.toBeNull(), { timeout: SpecWait.milliseconds });

    host.pointAt("mousedown", 2, 1, { button: 0 });
    host.pointAt("mouseup", 2, 1, { button: 0 });

    await vi.waitFor(() => expect(host.inputs[0]).toMatch(/^\u001b\[M /u), { timeout: SpecWait.milliseconds });
  });

  it("copies the selection with the copy keys through Noldova Desktop's clipboard writer, and logs a write it refuses or that fails", async () => {
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.snapshot = "copy me";
    await host.startAsync();
    await vi.waitFor(() => expect(host.text).toContain("copy me"), { timeout: SpecWait.milliseconds });

    host.press(COPY);
    host.pointAt("mousedown", 2, 1, { detail: 3, button: 0 });
    host.pointAt("mouseup", 2, 1, { detail: 3, button: 0 });
    host.press(COPY);
    await vi.waitFor(() => expect(host.clipboard.texts).toEqual(["copy me"]), { timeout: SpecWait.milliseconds });
    host.clipboard.answer = async () => false;
    host.press(COPY);
    await vi.waitFor(() => expect(host.runtime.context.logs).toContain("Copying the selection failed: the clipboard refused the text."), { timeout: SpecWait.milliseconds });
    host.clipboard.answer = () => Promise.reject(new Error("The main process is gone."));
    host.press(COPY);

    await vi.waitFor(() => expect(host.runtime.context.logs).toContain("Copying the selection failed: The main process is gone."), { timeout: SpecWait.milliseconds });
    expect(host.clipboard.texts).toEqual(["copy me", "copy me", "copy me"]);
    expect(host.runtime.context.logs.some(t => t.includes("copy me"))).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
    expect(host.inputs).toEqual([]);
  });

  it("copies selected text whose lines are gone with the next Ctrl+C on Windows, which interrupts only after that, or after another key", async () => {
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    onTestFinished(() => platform.mockRestore());
    refuseWebGl();
    const host: PaneHost<TerminalPaneComponent> = createPane(true);
    host.runtime.snapshot = "copy me";
    await host.attachedAsync();
    const interrupt: KeyboardEventInit = { key: "c", code: "KeyC", keyCode: 67, ctrlKey: true };
    const loseAsync = async (shown: string, next: string): Promise<void> => {
      await vi.waitFor(() => expect(host.text).toContain(shown), { timeout: SpecWait.milliseconds });
      host.pointAt("mousedown", 2, 1, { detail: 3, button: 0 });
      host.pointAt("mouseup", 2, 1, { detail: 3, button: 0 });
      host.runtime.snapshot = next;
      TerminalConnection.reattachAll();
      await vi.waitFor(() => expect(host.text).toContain(next), { timeout: SpecWait.milliseconds });
    };

    await loseAsync("copy me", "other text");
    host.press({ key: "Control", code: "ControlLeft", keyCode: 17, ctrlKey: true });
    host.press(interrupt);
    await vi.waitFor(() => expect(host.clipboard.texts).toEqual(["copy me"]), { timeout: SpecWait.milliseconds });
    const typed: number = host.inputs.length;
    host.press(interrupt);
    await vi.waitFor(() => expect(host.inputs).toEqual(["\u0003"]), { timeout: SpecWait.milliseconds });
    await loseAsync("other text", "third text");
    host.press({ key: "ArrowUp", code: "ArrowUp", keyCode: 38 });
    host.press(interrupt);

    await vi.waitFor(() => expect(host.inputs).toEqual(["\u0003", "\u001b[A", "\u0003"]), { timeout: SpecWait.milliseconds });
    expect([typed, host.clipboard.texts]).toEqual([0, ["copy me"]]);
  });

  it("copies selected text with Ctrl+C on Windows while the lines are drawn, and lets go of it once the pane shows another session", async () => {
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    onTestFinished(() => platform.mockRestore());
    refuseWebGl();
    const host: PaneHost<TerminalPaneComponent> = createPane(true);
    host.runtime.snapshot = "copy me";
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.text).toContain("copy me"), { timeout: SpecWait.milliseconds });
    const select = (): void => {
      host.pointAt("mousedown", 2, 1, { detail: 3, button: 0 });
      host.pointAt("mouseup", 2, 1, { detail: 3, button: 0 });
    };
    const source: ISelectionSource | undefined = host.runtime.context.selectionSources.get(host.element);
    const during = vi.spyOn(PaneSelection.prototype, "restore").mockImplementationOnce(() => host.press({ key: "c", code: "KeyC", keyCode: 67, ctrlKey: true }));
    onTestFinished(() => during.mockRestore());

    select();
    TerminalConnection.reattachAll();
    await vi.waitFor(() => expect(host.clipboard.texts).toEqual(["copy me"]), { timeout: SpecWait.milliseconds });
    select();
    const before: boolean | undefined = source?.hasSelection();
    host.fixture.componentRef.setInput("sessionId", "s2");
    host.fixture.detectChanges();

    expect([host.inputs, before, source?.hasSelection()]).toEqual([[], true, false]);
  });

  it("gives the window's Copy the terminal's selection while the pane is open, and takes it back once the pane closes", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.snapshot = "copy me";
    await host.startAsync();
    await vi.waitFor(() => expect(host.text).toContain("copy me"), { timeout: SpecWait.milliseconds });
    const source: ISelectionSource | undefined = host.runtime.context.selectionSources.get(host.element);
    const unselected: SelectionRead | undefined = Object.isUndefined(source) ? undefined : SelectionRead.of(source);

    host.pointAt("mousedown", 2, 1, { detail: 3, button: 0 });
    host.pointAt("mouseup", 2, 1, { detail: 3, button: 0 });
    const selected: SelectionRead | undefined = Object.isUndefined(source) ? undefined : SelectionRead.of(source);
    host.fixture.destroy();

    expect(unselected).toEqual(new SelectionRead(false, String.empty));
    expect(selected).toEqual(new SelectionRead(true, "copy me"));
    expect(host.runtime.context.selectionSources.size).toBe(0);
  });

  it("logs a selection Noldova Desktop's clipboard refuses, such as one over its limit, as refused, without its text", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.snapshot = "y".repeat(4_000);
    host.clipboard.answer = async () => false;
    await host.startAsync();
    await vi.waitFor(() => expect(host.text).toContain("yyy"), { timeout: SpecWait.milliseconds });

    host.pointAt("mousedown", 2, 1, { detail: 3, button: 0 });
    host.pointAt("mouseup", 2, 1, { detail: 3, button: 0 });
    host.press(COPY);

    await vi.waitFor(() => expect(host.runtime.context.logs).toContain("Copying the selection failed: the clipboard refused the text."), { timeout: SpecWait.milliseconds });
    expect(host.clipboard.texts.map(t => t.length)).toEqual([4_000]);
    expect(host.runtime.context.logs.some(t => t.includes("yyy"))).toBe(false);
  });

  it("pastes without escapes, bracketed when the program asks for it", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.snapshot = "\u001b[?2004hready";
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.text).toContain("ready"), { timeout: SpecWait.milliseconds });
    const data: DataTransfer = new DataTransfer();
    data.setData("text/plain", "echo hi\u001b[201~x");

    host.textarea.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
    host.textarea.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true }));

    await vi.waitFor(() => expect(host.inputs[0]).toBe("\u001b[200~echo hi[201~x\u001b[201~"), { timeout: SpecWait.milliseconds });
    expect(host.inputs).toEqual(["\u001b[200~echo hi[201~x\u001b[201~"]);
  });

  it("holds a paste made while it attaches, and the keys after it, until the snapshot's modes are back, then sends them in order, the paste bracketed as the program asked", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.snapshot = "ready\u001b[?2004h";
    host.runtime.holdAttaches();
    await host.startAsync();
    const paste = (text: string): void => {
      const data: DataTransfer = new DataTransfer();
      data.setData("text/plain", text);
      host.textarea.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
    };

    host.press({ key: "Enter", code: "Enter", keyCode: 13 });
    paste("echo a");
    host.press({ key: "Enter", code: "Enter", keyCode: 13 });
    paste("echo b");
    const held: readonly string[] = [...host.inputs];
    host.runtime.releaseAttaches();

    await vi.waitFor(() => expect(host.inputs).toEqual(["\r", "\u001b[200~echo a\u001b[201~", "\r", "\u001b[200~echo b\u001b[201~"]), { timeout: SpecWait.milliseconds });
    expect(held).toEqual(["\r"]);
    await vi.waitFor(() => expect(host.text).toContain("ready"), { timeout: SpecWait.milliseconds });
  });

  it("leaves status and attribute queries to the runtime", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.attachedAsync();

    host.runtime.output("s1", 0, "\u001b[6n\u001b[?6n\u001b[c\u001b[>c\u001b[=c\u001b[4$p\u001b[?1$p\u001bP$qm\u001b\\ready");

    await vi.waitFor(() => expect(host.text).toContain("ready"), { timeout: SpecWait.milliseconds });
    expect(host.inputs).toEqual([]);
  });

  async function twoPanesAsync(): Promise<TwoPanes> {
    const wide: PaneHost<TerminalPaneComponent> = createPane(true);
    wide.fixture.detectChanges();
    PaneHost.fill(wide.element);
    await wide.attachedAsync();
    const narrow: ComponentFixture<TerminalPaneComponent> = TestBed.createComponent(TerminalPaneComponent);
    document.body.append(wide.element);
    const element: HTMLElement = PaneHost.hostOf(narrow);
    narrow.componentRef.setInput("sessionId", "s1");
    narrow.detectChanges();
    PaneHost.fill(element);
    await narrow.whenStable();
    await vi.waitFor(() => expect([!Object.isNull(element.querySelector("textarea")), wide.runtime.context.sent(TerminalNames.visibilityMethod).length >= 2])
      .toEqual([true, true]),
      { timeout: SpecWait.milliseconds });
    const drawnBy = (offset: number): number => new Set(wide.runtime.context
      .sent(TerminalNames.ackMethod)
      .map(t => TerminalAckParams.fromJson(t))
      .filter(t => t.offset === offset)
      .map(t => t.paneId)).size;
    return new TwoPanes(wide, narrow, element, drawnBy);
  }

  it("answers a color query once for a session in two panes, from the pane that sizes it, as the sizing moves", async () => {
    const { wide, narrow, element, drawnBy } = await twoPanesAsync();
    const answers = (): number => wide.inputs.filter(t => t.startsWith("\u001b]11;rgb:")).length;

    wide.runtime.output("s1", 0, "\u001b]11;?\u0007one");
    await vi.waitFor(() => expect([drawnBy(10), answers() >= 1]).toEqual([2, true]), { timeout: SpecWait.milliseconds });
    const first: number = answers();
    PaneHost.find(element, "textarea", HTMLTextAreaElement).focus();
    wide.runtime.output("s1", 10, "\u001b]11;?\u0007two");
    await vi.waitFor(() => expect([drawnBy(20), answers() >= 2]).toEqual([2, true]), { timeout: SpecWait.milliseconds });
    const second: number = answers();
    wide.textarea.focus();
    wide.runtime.output("s1", 20, "\u001b]11;?\u0007three");
    await vi.waitFor(() => expect([drawnBy(32), answers() >= 3]).toEqual([2, true]), { timeout: SpecWait.milliseconds });

    expect([first, second, answers()]).toEqual([1, 2, 3]);
    narrow.destroy();
  });

  it("sets a color a sequence sets and queries at once in every pane, so the pane the sizing moves to answers with it", async () => {
    const { wide, narrow, element, drawnBy } = await twoPanesAsync();
    const reports = (): readonly string[] => wide.inputs.filter(t => t.startsWith("\u001b]4;1;"));
    wide.textarea.focus();

    wide.runtime.output("s1", 0, "\u001b]4;1;#ff0000;1;?\u0007");
    await vi.waitFor(() => expect([drawnBy(18), reports().length >= 1]).toEqual([2, true]), { timeout: SpecWait.milliseconds });
    PaneHost.find(element, "textarea", HTMLTextAreaElement).focus();
    wide.runtime.output("s1", 18, "\u001b]4;1;?\u0007");
    await vi.waitFor(() => expect([drawnBy(26), reports().length >= 2]).toEqual([2, true]), { timeout: SpecWait.milliseconds });

    expect(reports()).toEqual(["\u001b]4;1;rgb:ffff/0000/0000\u001b\\", "\u001b]4;1;rgb:ffff/0000/0000\u001b\\"]);
    narrow.destroy();
  });

  it.each(["https://noldova.com/docs", "https://example.org/page_(one)", "http://[::1]"])(
    "shows %s on hover and opens it only on a modified left click", async url => {
      const host: PaneHost<TerminalPaneComponent> = createPane();
      host.runtime.context.inAppBrowser = IN_APP_BROWSER;
      host.runtime.snapshot = url;
      await host.startAsync();
      await vi.waitFor(() => expect(host.text).toContain(url), { timeout: SpecWait.milliseconds });
      await vi.waitFor(() => expect(PaneHost.lastSize(host.runtime)).not.toBe(String.empty), { timeout: SpecWait.milliseconds });

      host.pointAt("mousemove", 3, 1);
      await vi.waitFor(() => expect(host.element.getAttribute("title")).toBe(url), { timeout: SpecWait.milliseconds });
      host.pointAt("mousedown", 3, 1, { button: 0 });
      host.pointAt("mouseup", 3, 1, { button: 0 });
      host.pointAt("mousedown", 3, 1, { button: 1, ...OPEN });
      host.pointAt("mouseup", 3, 1, { button: 1, ...OPEN });
      host.pointAt("mousedown", 3, 1, { button: 2, ...OPEN });
      host.pointAt("mouseup", 3, 1, { button: 2, ...OPEN });
      host.pointAt("mousedown", 3, 1, { button: 0, ...OPEN });
      host.pointAt("mouseup", 3, 1, { button: 0, ...OPEN });
      await vi.waitFor(() => expect(host.runtime.context.links).toEqual([url]), { timeout: SpecWait.milliseconds });
      expect([host.runtime.context.linkGestures, host.runtime.context.linkPlaces]).toEqual([[LinkGesture.Modified], [LinkPlace.System]]);
      host.pointAt("mousemove", 60, 10);

      await vi.waitFor(() => expect(host.element.getAttribute("title")).toBeNull(), { timeout: SpecWait.milliseconds });
    });

  it("opens a clicked link in the app's browser when the person chose it, even where the window's Links settings send a Ctrl+click to the system", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.context.settings.set("terminal.linkClick", "InApp");
    host.runtime.context.inAppBrowser = SYSTEM_ON_MODIFIED_BROWSER;
    host.runtime.snapshot = "https://noldova.com/docs";
    await host.startAsync();
    await vi.waitFor(() => expect(host.text).toContain("noldova"), { timeout: SpecWait.milliseconds });
    await vi.waitFor(() => expect(PaneHost.lastSize(host.runtime)).not.toBe(String.empty), { timeout: SpecWait.milliseconds });

    host.pointAt("mousemove", 3, 1);
    await vi.waitFor(() => expect(host.element.getAttribute("title")).toBe("https://noldova.com/docs"), { timeout: SpecWait.milliseconds });
    host.pointAt("mousedown", 3, 1, { button: 0, ...OPEN });
    host.pointAt("mouseup", 3, 1, { button: 0, ...OPEN });

    await vi.waitFor(() => expect(host.runtime.context.links).toEqual(["https://noldova.com/docs"]), { timeout: SpecWait.milliseconds });
    expect([host.runtime.context.linkGestures, host.runtime.context.linkPlaces]).toEqual([[LinkGesture.Modified], [LinkPlace.InApp]]);
  });

  it("opens an OSC 8 link only when its target is allowed, and logs a link the window can't open", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.snapshot = "\u001b]8;;https://a.example/\u0007alpha\u001b]8;;\u0007 \u001b]8;;file:///etc/passwd\u0007beta\u001b]8;;\u0007";
    host.runtime.context.linkFailure = new Error("no browser");
    host.runtime.context.inAppBrowser = IN_APP_BROWSER;
    await host.startAsync();
    await vi.waitFor(() => expect(host.text).toContain("alpha beta"), { timeout: SpecWait.milliseconds });
    await vi.waitFor(() => expect(PaneHost.lastSize(host.runtime)).not.toBe(String.empty), { timeout: SpecWait.milliseconds });

    host.pointAt("mousemove", 2, 1);
    await vi.waitFor(() => expect(host.element.getAttribute("title")).toBe("https://a.example/"), { timeout: SpecWait.milliseconds });
    host.pointAt("mousedown", 2, 1, { button: 0, ...OPEN });
    host.pointAt("mouseup", 2, 1, { button: 0, ...OPEN });
    host.pointAt("mousemove", 8, 1);
    await vi.waitFor(() => expect(host.element.getAttribute("title")).toBe("file:///etc/passwd"), { timeout: SpecWait.milliseconds });
    host.pointAt("mousedown", 8, 1, { button: 0, ...OPEN });
    host.pointAt("mouseup", 8, 1, { button: 0, ...OPEN });
    host.pointAt("mousemove", 60, 10);

    await vi.waitFor(() => expect(host.runtime.context.logs).toContain("Opening the link failed: no browser"), { timeout: SpecWait.milliseconds });
    await vi.waitFor(() => expect(host.element.getAttribute("title")).toBeNull(), { timeout: SpecWait.milliseconds });
    expect([host.runtime.context.links, host.runtime.context.linkGestures, host.runtime.context.linkPlaces])
      .toEqual([["https://a.example/"], [LinkGesture.Modified], [LinkPlace.System]]);
  });

  it("draws a color too faint for its background at a contrast of at least 4.5", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.element.style.backgroundColor = "rgb(255, 255, 255)";
    host.runtime.snapshot = "\u001b[38;2;250;250;250mfaint\u001b[0m";
    host.runtime.offset = host.runtime.snapshot.length;

    await host.startAsync();
    await vi.waitFor(() => expect(host.text).toContain("faint"), { timeout: SpecWait.milliseconds });
    const faint: Element | undefined = [...host.element.querySelectorAll(".xterm-rows span")].find(t => t.textContent === "faint");

    expect(faint).not.toBeUndefined();
    expect(Contrast.of(getComputedStyle(faint ?? host.element).color, "rgb(255, 255, 255)")).toBeGreaterThanOrEqual(4.5);
  });

  it("raises a color just under a contrast of 4.5 with its background, its cell's own included, and draws one just over it as given", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.element.style.backgroundColor = "rgb(255, 255, 255)";
    host.runtime.snapshot = "\u001b[38;2;119;119;119munder\u001b[0m \u001b[38;2;118;118;118mover\u001b[0m \u001b[38;2;0;0;238;48;2;0;128;0mcell\u001b[0m";
    host.runtime.offset = host.runtime.snapshot.length;

    await host.startAsync();
    await vi.waitFor(() => expect(host.text).toContain("cell"), { timeout: SpecWait.milliseconds });
    const colorOf: (text: string) => string = text =>
      getComputedStyle([...host.element.querySelectorAll(".xterm-rows span")].find(t => t.textContent === text) ?? host.element).color;

    expect([Contrast.of("rgb(119, 119, 119)", "rgb(255, 255, 255)"), Contrast.of("rgb(118, 118, 118)", "rgb(255, 255, 255)")].map(t => t.toFixed(2)))
      .toEqual(["4.48", "4.54"]);
    expect(Contrast.of(colorOf("under"), "rgb(255, 255, 255)")).toBeGreaterThanOrEqual(4.5);
    expect(colorOf("over")).toBe("rgb(118, 118, 118)");
    expect(Contrast.of(colorOf("cell"), "rgb(0, 128, 0)")).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps an ended shell's screen read-only with a strip that offers to restart it", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.snapshot = "last words";
    host.runtime.exit = new TerminalExit(2, EndedBy.Exit);
    const restarts: TerminalSize[] = [];
    host.fixture.componentInstance.restartRequested.subscribe(t => restarts.push(t));
    await host.startAsync();
    PaneHost.fill(host.element);
    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended")?.textContent).toContain("The shell exited with code 2."),
      { timeout: SpecWait.milliseconds });
    const rows: number = host.fixture.componentInstance.size?.rows ?? 0;

    host.press({ key: "Enter", code: "Enter", keyCode: 13 });
    host.element.style.blockSize = "10rem";
    await vi.waitFor(() => expect(host.fixture.componentInstance.size?.rows).toBeLessThan(rows), { timeout: SpecWait.milliseconds });
    host.element.querySelector<HTMLButtonElement>(".nol-terminal-pane-ended button")?.click();

    expect(host.element.querySelector(".nol-terminal-pane-ended button")?.textContent?.trim()).toBe("Restart");
    expect(host.element.querySelector(".nol-terminal-pane-ended button.nol-button-text")).not.toBeNull();
    expect(host.element.querySelector(".nol-terminal-pane-ended button.nol-button-secondary")).toBeNull();
    expect(restarts).toEqual([expect.any(TerminalSize)]);
    expect(host.inputs).toEqual([]);
    expect(PaneHost.lastSize(host.runtime)).toBe(`${host.fixture.componentInstance.size?.columns}x${host.fixture.componentInstance.size?.rows}`);
    expect(host.text).toContain("last words");
  });

  it("takes typing again when its shell restarts, keeps its screen and gives the shell the size it took while ended", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.snapshot = "last words";
    host.runtime.exit = new TerminalExit(0, EndedBy.Exit);
    await host.startAsync();
    PaneHost.fill(host.element);
    await vi.waitFor(() => expect([Object.isNull(host.element.querySelector(".nol-terminal-pane-ended")), host.text])
      .toEqual([false, expect.stringContaining("last words")]),
      { timeout: SpecWait.milliseconds });
    const resizes: number = host.runtime.context.sent(TerminalNames.resizeMethod).length;
    const rows: number = host.fixture.componentInstance.size?.rows ?? 0;
    host.element.style.blockSize = "10rem";
    await vi.waitFor(() => expect(host.fixture.componentInstance.size?.rows).toBeLessThan(rows), { timeout: SpecWait.milliseconds });
    // The runtime keeps the size of an ended terminal's pane for the next run.
    const whileEnded: number = host.runtime.context.sent(TerminalNames.resizeMethod).length;
    expect([whileEnded > resizes, PaneHost.lastSize(host.runtime)]).toEqual([true, `${host.fixture.componentInstance.size?.columns}x${host.fixture.componentInstance.size?.rows}`]);

    host.runtime.restartSession("s1");
    await host.settleAsync();
    host.press({ key: "Enter", code: "Enter", keyCode: 13 });

    expect(host.element.querySelector(".nol-terminal-pane-ended")).toBeNull();
    expect(host.inputs).toEqual(["\r"]);
    expect(host.runtime.context.sent(TerminalNames.resizeMethod).slice(whileEnded))
      .toEqual([{ sessionId: "s1", size: { cols: expect.any(Number), rows: expect.any(Number) } }]);
    expect([host.text, host.runtime.attachCount]).toEqual([expect.stringContaining("last words"), 1]);
  });

  async function focusAfterRestartAsync(field: HTMLElement | null): Promise<string> {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.exit = new TerminalExit(0, EndedBy.Exit);
    await host.startAsync();
    PaneHost.fill(host.element);
    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended button")).not.toBeNull(), { timeout: SpecWait.milliseconds });
    (field ?? host.element.querySelector<HTMLElement>(".nol-terminal-pane-ended button"))?.focus();
    const before: string | undefined = document.activeElement?.tagName;
    host.runtime.restartSession("s1");
    await host.settleAsync();
    const isOnShell: boolean = host.element.querySelector(".nol-terminal-pane-screen")?.contains(document.activeElement) === true;
    return `${before} to ${isOnShell ? "the shell" : document.activeElement?.tagName}`;
  }

  it("moves the focus from the ended strip's Restart to the shell when its shell restarts", async () => {
    expect(await focusAfterRestartAsync(null)).toBe("BUTTON to the shell");
  });

  it("leaves a focus outside the pane where it is when its shell restarts", async () => {
    const field: HTMLInputElement = document.createElement("input");
    document.body.append(field);
    onTestFinished(() => field.remove());

    expect(await focusAfterRestartAsync(field)).toBe("INPUT to INPUT");
  });

  it("asks to start again at the size it grew to while ended, so the restarted shell's line feeds scroll its whole old screen away", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.snapshot = "\r\n".repeat(3) + "last words";
    host.runtime.offset = host.runtime.snapshot.length;
    host.runtime.exit = new TerminalExit(0, EndedBy.Exit);
    const restarts: TerminalSize[] = [];
    host.fixture.componentInstance.restartRequested.subscribe(t => restarts.push(t));
    await host.startAsync();
    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended button")).not.toBeNull(), { timeout: SpecWait.milliseconds });
    host.element.querySelector<HTMLElement>(".nol-terminal-pane-screen")?.style.setProperty("block-size", "60rem");
    await vi.waitFor(() => expect(host.element.querySelectorAll(".xterm-rows > div").length).toBeGreaterThan(host.runtime.size.rows + 3), { timeout: SpecWait.milliseconds });

    host.element.querySelector<HTMLButtonElement>(".nol-terminal-pane-ended button")?.click();
    const size: TerminalSize = restarts[0] ?? host.runtime.size;
    host.runtime.restartSession("s1");
    host.runtime.output("s1", host.runtime.offset, "\r" + "\n".repeat(size.rows) + "\u001b[H" + "new prompt$ ");
    await host.settleAsync();

    expect(size.rows).toBeGreaterThan(host.runtime.size.rows + 3);
    await vi.waitFor(() => expect(host.text).toContain("new prompt$"), { timeout: SpecWait.milliseconds });
    expect(host.text).not.toContain("last words");
  });

  it("pages the session's stored lines in when Shift+PageUp scrolls above its scrollback, keeping the top line in place", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    storeLines(host);
    host.fixture.detectChanges();
    PaneHost.fill(host.element);
    await host.attachedAsync();

    await pageStoredInAsync(host);
    expect(host.runtime.context.sent(TerminalNames.linesMethod)).toEqual([{ sessionId: "s1", start: 0, limit: 300 }]);
    await vi.waitFor(() => expect(host.text).toMatch(/^row 1(?!\d)/u), { timeout: SpecWait.milliseconds });
    pageUp(host, Math.ceil(300 / (rowsOf(host) - 1)));

    await vi.waitFor(() => expect(host.text).toMatch(/^stored 0(?!\d)/u), { timeout: SpecWait.milliseconds });
    expect(scrolled(host)).toEqual(new ScrollPlace(0, 340));
    expect(host.runtime.context.sent(TerminalNames.linesMethod)).toHaveLength(1);
  });

  it("says the terminal was closed when its session is gone", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.attachFailure = FakeRuntime.gone("unknown session");

    await host.startAsync();

    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended")?.textContent).toContain("The terminal was closed."), { timeout: SpecWait.milliseconds });
  });

  it("passes the program's title on, cut to the tab's length", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    const titles: string[] = [];
    host.fixture.componentInstance.titleChanged.subscribe(t => titles.push(t));
    await host.startAsync();
    await vi.waitFor(() => expect(titles).toEqual([String.empty]), { timeout: SpecWait.milliseconds });

    host.runtime.retitle("s1", "x".repeat(300));

    expect(titles[1]).toHaveLength(200);
  });

  it("passes the shell's working folder on, from the attach and as it changes", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    const folders: string[] = [];
    host.fixture.componentInstance.cwdChanged.subscribe(t => folders.push(t));
    host.runtime.cwd = "/work";
    await host.startAsync();
    await vi.waitFor(() => expect(folders).toEqual(["/work"]), { timeout: SpecWait.milliseconds });

    host.runtime.changeCwd("s1", "/work/src");

    expect(folders).toEqual(["/work", "/work/src"]);
  });

  it("moves to another session when its input changes, and clears the ended strip", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.exit = new TerminalExit(0, EndedBy.Exit);
    await host.startAsync();
    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended")).not.toBeNull(), { timeout: SpecWait.milliseconds });

    host.runtime.exit = null;
    host.fixture.componentRef.setInput("sessionId", "s2");
    await host.settleAsync();

    await vi.waitFor(() => expect(sessionsOf(host.runtime.context.sent(TerminalNames.attachMethod))).toEqual(["s1", "s2"]), { timeout: SpecWait.milliseconds });
    expect(sessionsOf(host.runtime.context.sent(TerminalNames.detachMethod))).toEqual(["s1"]);
    await vi.waitFor(() => expect(host.element.querySelector(".nol-terminal-pane-ended")).toBeNull(), { timeout: SpecWait.milliseconds });
  });

  it("suggests an earlier command's rest from a prompt's input mark, sends it to the shell for →, and stops at the line's end mark", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.commands = ["git status", "git stash"];
    await host.attachedAsync();

    host.runtime.output("s1", 0, "$ ", [new TerminalInputMark(2, TerminalInputEdge.Start)]);
    host.runtime.output("s1", 2, "git st");
    await vi.waitFor(() => expect(host.text).toContain("$ git st"), { timeout: SpecWait.milliseconds });
    host.press({ key: "ArrowRight", code: "ArrowRight", keyCode: 39 });

    expect(host.inputs.at(-1)).toBe("atus");
    host.runtime.output("s1", 8, "a", [new TerminalInputMark(9, TerminalInputEdge.End)]);
    await vi.waitFor(() => expect(host.text).toContain("$ git sta"), { timeout: SpecWait.milliseconds });
    host.press({ key: "End", code: "End", keyCode: 35 });
    await vi.waitFor(() => expect(host.inputs.at(-1)).toBe("\u001b[F"), { timeout: SpecWait.milliseconds });
  });

  it("follows no continuation prompt's mark while the pane shows stored pages instead of its live screen", async () => {
    const continued = vi.spyOn(CommandColoring.prototype, "continueInput");
    const ended = vi.spyOn(CommandColoring.prototype, "endInput");
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.attachedAsync();
    host.runtime.output("s1", 0, "$ ", [new TerminalInputMark(2, TerminalInputEdge.Start)]);
    await vi.waitFor(() => expect(host.text).toContain("$"), { timeout: SpecWait.milliseconds });
    vi.spyOn(TerminalPager.prototype, "isLive", "get").mockReturnValue(false);
    const endings: number = ended.mock.calls.length;

    host.runtime.output("s1", 2, "echo 'a\r\n> ", [new TerminalInputMark(13, TerminalInputEdge.Continuation)]);

    await vi.waitFor(() => expect(host.runtime.context.sent(TerminalNames.ackMethod).at(-1))
      .toEqual({ sessionId: "s1", paneId: expect.any(String), offset: 13 }),
      { timeout: SpecWait.milliseconds });
    expect(continued).not.toHaveBeenCalled();
    expect(ended.mock.calls.length).toBe(endings);
  });

  it("goes on with the typed line's colors after a continuation prompt's mark, and suggests nothing there", async () => {
    const continued = vi.spyOn(CommandColoring.prototype, "continueInput");
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.commands = ["echo 'a b'"];
    await host.attachedAsync();

    host.runtime.output("s1", 0, "$ ", [new TerminalInputMark(2, TerminalInputEdge.Start)]);
    host.runtime.output("s1", 2, "echo 'a\r\n> ", [new TerminalInputMark(13, TerminalInputEdge.Continuation)]);
    host.runtime.output("s1", 13, "b");

    await vi.waitFor(() => expect(host.text).toContain("> b"), { timeout: SpecWait.milliseconds });
    expect(continued).toHaveBeenCalledTimes(1);
    expect(host.element.querySelector(`.${Resources.suggestionClass}`)).toBeNull();
  });

  it("suggests before a right prompt from the shell's mark of where it starts, and from the column an attach gives", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.commands = ["git status"];
    host.runtime.snapshot = "$ git st\u001b[14G~/work\u001b[9G";
    host.runtime.offset = 23;
    host.runtime.input = new TerminalInputStart(0, 2, 13);
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.text).toContain("$ git st     ~/work"), { timeout: SpecWait.milliseconds });

    await vi.waitFor(() => expect(host.element.querySelector(`.${Resources.suggestionClass}`)?.textContent).toBe("atus"), { timeout: SpecWait.milliseconds });
    host.runtime.output("s1", 23, "\r\n$ ", [new TerminalInputMark(27, TerminalInputEdge.Start)]);
    host.runtime.output("s1", 27, "\u001b[14G", [new TerminalInputMark(32, TerminalInputEdge.RightPrompt)]);
    host.runtime.output("s1", 32, "~/work\u001b[3Ggit st");
    await vi.waitFor(() => expect(host.text.split("git st")).toHaveLength(3), { timeout: SpecWait.milliseconds });
    await vi.waitFor(() => expect(host.element.querySelector(`.${Resources.suggestionClass}`)?.textContent).toBe("atus"), { timeout: SpecWait.milliseconds });
    host.press({ key: "ArrowRight", code: "ArrowRight", keyCode: 39 });

    expect(host.inputs.at(-1)).toBe("atus");
  });

  it("starts the line where the attach says, suggests for End there, and puts a command the shell ran since first", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await openTypedAsync(host);

    host.press({ key: "End", code: "End", keyCode: 35 });
    expect(host.inputs.at(-1)).toBe("atus");
    host.runtime.output("s1", 8, "atus");
    await vi.waitFor(() => expect(host.text).toContain("$ git status"), { timeout: SpecWait.milliseconds });
    host.runtime.addCommand("s1", "git status --short");
    host.press({ key: "End", code: "End", keyCode: 35 });

    expect(host.inputs.at(-1)).toBe(" --short");
  });

  it("takes no rest for → while echoes of input are still on their way, and suggests again once the line shows all of it", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await openTypedAsync(host);
    const paste = (text: string): void => {
      const data: DataTransfer = new DataTransfer();
      data.setData("text/plain", text);
      host.textarea.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
    };

    paste("a");
    paste("t");
    host.runtime.output("s1", 8, "a");
    await vi.waitFor(() => expect(host.text).toContain("$ git sta"), { timeout: SpecWait.milliseconds });
    host.press({ key: "ArrowRight", code: "ArrowRight", keyCode: 39 });
    await vi.waitFor(() => expect(host.inputs.slice(-3)).toEqual(["a", "t", "\u001b[C"]), { timeout: SpecWait.milliseconds });
    host.runtime.output("s1", 9, "t");
    await vi.waitFor(() => expect(host.element.querySelector(`.${Resources.suggestionClass}`)?.textContent).toBe("us"), { timeout: SpecWait.milliseconds });
    host.press({ key: "End", code: "End", keyCode: 35 });

    expect(host.inputs.at(-1)).toBe("us");
  });

  it("suggests nothing in a pane that starts with the Suggestions setting off, and once it is on only what was started since", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.context.settings.set(ProtocolResources.suggestionsSetting, false);
    await openTypedAsync(host);

    host.press({ key: "ArrowRight", code: "ArrowRight", keyCode: 39 });
    await vi.waitFor(() => expect(host.inputs.at(-1)).toBe("\u001b[C"), { timeout: SpecWait.milliseconds });
    host.runtime.output("s1", 8, "a");
    await vi.waitFor(() => expect(host.text).toContain("$ git sta"), { timeout: SpecWait.milliseconds });
    host.runtime.context.changeSetting(ProtocolResources.suggestionsSetting, true);
    host.press({ key: "End", code: "End", keyCode: 35 });
    const old: string | undefined = host.inputs.at(-1);
    host.runtime.output("s1", 9, "\u0007");
    host.runtime.addCommand("s1", "git stage");
    await vi.waitFor(() => expect(host.element.querySelector(`.${Resources.suggestionClass}`)?.textContent).toBe("ge"), { timeout: SpecWait.milliseconds });
    host.press({ key: "ArrowRight", code: "ArrowRight", keyCode: 39 });

    expect([old, host.inputs.at(-1)]).toEqual(["\u001b[F", "ge"]);
  });

  it("suggests no earlier command that comes after the Suggestions setting was turned off, also when it is on again by then", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.holdAttaches();
    const opening: Promise<void> = openTypedAsync(host);
    try {
      await vi.waitFor(() => expect(host.runtime.context.sent(TerminalNames.attachMethod)).toHaveLength(1), { timeout: SpecWait.milliseconds });
      host.runtime.context.changeSetting(ProtocolResources.suggestionsSetting, false);
      host.runtime.context.changeSetting(ProtocolResources.suggestionsSetting, true);
    }
    finally {
      host.runtime.releaseAttaches();
      await opening;
    }
    host.press({ key: "End", code: "End", keyCode: 35 });
    const old: string | undefined = host.inputs.at(-1);
    host.runtime.output("s1", 8, "a");
    host.runtime.addCommand("s1", "git stage");
    await vi.waitFor(() => expect(host.element.querySelector(`.${Resources.suggestionClass}`)?.textContent).toBe("ge"), { timeout: SpecWait.milliseconds });

    expect(old).toBe("\u001b[F");
  });

  it("keeps a Suggestions change that came before its setting was read over the read's older value", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.answer("readSettingAsync", async name => {
      await Promise.resolve();
      runtime.context.changeSetting(ProtocolResources.suggestionsSetting, false);
      runtime.context.settings.set(ProtocolResources.suggestionsSetting, true);
      return runtime.context.entryOf(name);
    });
    const host: PaneHost<TerminalPaneComponent> = createPane(false, runtime);
    await openTypedAsync(host);

    host.press({ key: "ArrowRight", code: "ArrowRight", keyCode: 39 });

    await vi.waitFor(() => expect(host.inputs.at(-1)).toBe("\u001b[C"), { timeout: SpecWait.milliseconds });
  });

  it("turns typed command colors on and off with the Command colors setting", async () => {
    const enabled = vi.spyOn(CommandColoring.prototype, "enable");
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.context.settings.set(Resources.commandColorsSetting, true);
    await openTypedAsync(host);

    await vi.waitFor(() => expect(enabled.mock.calls.at(-1)).toEqual([true]), { timeout: SpecWait.milliseconds });
    host.runtime.context.changeSetting(Resources.commandColorsSetting, false);

    expect(enabled.mock.calls.at(-1)).toEqual([false]);
  });

  it("colors a line and suggests in Command Prompt from where the runtime found the line, and asks the runtime about its name", async () => {
    const started = vi.spyOn(CommandColoring.prototype, "startInputAt");
    const suggested = vi.spyOn(CommandSuggestion.prototype, "startInputAt");
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.context.settings.set(Resources.commandColorsSetting, true);
    host.runtime.shellKind = TerminalShellKind.CommandPrompt;
    await host.attachedAsync();

    host.runtime.output("s1", 0, "C:\\>d");
    host.runtime.output("s1", 5, "i", [new TerminalInputMark(5, TerminalInputEdge.Start, new TerminalInputStart(0, 4))]);

    await vi.waitFor(() => expect([started.mock.calls, suggested.mock.calls]).toEqual([[[0, 4, null]], [[0, 4, null]]]), { timeout: SpecWait.milliseconds });
    await vi.waitFor(() => expect(host.runtime.context.sent(TerminalNames.findCommandsMethod).length).toBeGreaterThan(0), { timeout: SpecWait.milliseconds });
  });

  it("asks the runtime which typed command names its terminal's shell would find nowhere, while command colors are on", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.context.settings.set(Resources.commandColorsSetting, true);
    host.runtime.context.handlers.set(TerminalNames.findCommandsMethod, async () => new TerminalMissingCommands(["gti"]).toJson());
    host.runtime.shellKind = TerminalShellKind.Bash;
    await host.attachedAsync();

    host.runtime.output("s1", 0, "$ ", [new TerminalInputMark(2, TerminalInputEdge.Start)]);
    host.runtime.output("s1", 2, "gti");

    await vi.waitFor(() => expect(host.runtime.context.sent(TerminalNames.findCommandsMethod)).toEqual([{ sessionId: "s1", names: ["gti"] }]), { timeout: SpecWait.milliseconds });
  });

  it("logs a lookup of typed command names the runtime fails", async () => {
    const failure: Error = new Error("no lookup");
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.context.settings.set(Resources.commandColorsSetting, true);
    host.runtime.context.handlers.set(TerminalNames.findCommandsMethod, () => Promise.reject(failure));
    host.runtime.shellKind = TerminalShellKind.Bash;
    await host.attachedAsync();

    host.runtime.output("s1", 0, "$ ", [new TerminalInputMark(2, TerminalInputEdge.Start)]);
    host.runtime.output("s1", 2, "gti");

    await vi.waitFor(() => expect(host.runtime.context.logs).toContain(Resources.formatCommandLookupFailed(failure)), { timeout: SpecWait.milliseconds });
  });

  it("asks again about typed command names once it attaches again after a failed lookup", async () => {
    const failure: Error = new Error("no lookup");
    const host: PaneHost<TerminalPaneComponent> = createPane(true);
    host.runtime.context.settings.set(Resources.commandColorsSetting, true);
    host.runtime.context.handlers.set(TerminalNames.findCommandsMethod, () => Promise.reject(failure));
    host.runtime.shellKind = TerminalShellKind.Bash;
    await host.attachedAsync();
    host.runtime.output("s1", 0, "$ ", [new TerminalInputMark(2, TerminalInputEdge.Start)]);
    host.runtime.output("s1", 2, "gti");
    await vi.waitFor(() => expect(host.runtime.context.logs).toContain(Resources.formatCommandLookupFailed(failure)), { timeout: SpecWait.milliseconds });
    host.runtime.context.handlers.set(TerminalNames.findCommandsMethod, async () => new TerminalMissingCommands([]).toJson());
    host.runtime.snapshot = "$ gti";
    host.runtime.offset = 5;

    TerminalConnection.reattachAll();
    await vi.waitFor(() => expect(host.runtime.attachCount).toBe(2), { timeout: SpecWait.milliseconds });
    host.runtime.output("s1", 5, "\r\n$ ", [new TerminalInputMark(9, TerminalInputEdge.Start)]);
    host.runtime.output("s1", 9, "gtx");

    await vi.waitFor(() => expect(host.runtime.context.sent(TerminalNames.findCommandsMethod).at(-1)).toEqual({ sessionId: "s1", names: ["gtx"] }),
      { timeout: SpecWait.milliseconds });
  });

  it("keeps a Command colors change that came before its setting was read over the read's older value", async () => {
    const enabled = vi.spyOn(CommandColoring.prototype, "enable");
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.answer("readSettingAsync", async name => {
      await Promise.resolve();
      runtime.context.changeSetting(Resources.commandColorsSetting, true);
      runtime.context.settings.set(Resources.commandColorsSetting, false);
      return runtime.context.entryOf(name);
    });
    const host: PaneHost<TerminalPaneComponent> = createPane(false, runtime);
    await openTypedAsync(host);

    await vi.waitFor(() => expect(enabled.mock.calls.at(-1)).toEqual([true]), { timeout: SpecWait.milliseconds });
  });

  it("logs a Suggestions setting it can't read, and suggests", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.answer("readSettingAsync", () => Promise.reject(new Error("no settings")));
    const host: PaneHost<TerminalPaneComponent> = createPane(false, runtime);
    await openTypedAsync(host);

    await vi.waitFor(() => expect(host.runtime.context.logs).toContain(Resources.formatSuggestionsUnread(new Error("no settings"))), { timeout: SpecWait.milliseconds });
    host.press({ key: "End", code: "End", keyCode: 35 });

    expect(host.inputs.at(-1)).toBe("atus");
  });

  it("asks the runtime for the completions of its session for Tab, asking the shell too, and inserts the choice for Enter", async () => {
    const style: HTMLStyleElement = document.createElement("style");
    style.textContent = `.${Resources.completionListClass} { position: absolute; }`;
    document.head.append(style);
    onTestFinished(() => style.remove());
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.context.handlers.set(TerminalNames.completeMethod, async () => new TerminalCompletion(4, [
      new TerminalCompletionItem("stash", "stash", TerminalCompletionKind.Command),
      new TerminalCompletionItem("status", "status", TerminalCompletionKind.Command)
    ])
      .toJson());
    await openTypedAsync(host);

    host.press({ key: "Tab", code: "Tab", keyCode: 9 });
    await vi.waitFor(() => expect(host.element.querySelectorAll(`.${Resources.completionClass}`)).toHaveLength(2), { timeout: SpecWait.milliseconds });
    host.press({ key: "ArrowDown", code: "ArrowDown", keyCode: 40 });
    host.press({ key: "Enter", code: "Enter", keyCode: 13 });

    expect(host.runtime.context.sent(TerminalNames.completeMethod)).toEqual([{ sessionId: "s1", line: "git st", cursor: 6, asksShell: true }]);
    expect(host.inputs.at(-1)).toBe("atus");
    expect(host.element.querySelector(`.${Resources.completionListClass}`)).toBeNull();
  });

  it("has closed its completions once a key that switches the tab was pressed, before anything hides it", async () => {
    const host: PaneHost<TerminalPaneComponent> = await ShownCompletions.openAsync();

    host.press({ key: "PageDown", code: "PageDown", keyCode: 34, ctrlKey: true });

    expect(host.element.querySelector(`.${Resources.completionListClass}`)).toBeNull();
    expect(document.activeElement).toBe(host.textarea);
  });

  it("closes its completions without typing or running any when a program hides it, and has its focus again once it is back", async () => {
    const host: PaneHost<TerminalPaneComponent> = await ShownCompletions.openAsync();
    const typed: readonly string[] = [...host.inputs];

    host.shown.set(false);
    await host.settleAsync();

    expect(host.element.querySelector(`.${Resources.completionListClass}`)).toBeNull();
    expect(document.activeElement).toBe(host.textarea);
    host.textarea.blur();
    host.fixture.componentInstance.focusWhenShown();
    host.shown.set(true);
    await host.settleAsync();
    await vi.waitFor(() => expect(document.activeElement).toBe(host.textarea), { timeout: SpecWait.milliseconds });
    expect(host.element.querySelector(".xterm")?.classList.contains("focus")).toBe(true);
    expect(host.inputs).toEqual(typed);
  });

  it("asks the runtime again, without the shell, for the line once the shell erased part of the word it asked for", async () => {
    const style: HTMLStyleElement = document.createElement("style");
    style.textContent = `.${Resources.completionListClass} { position: absolute; }`;
    document.head.append(style);
    onTestFinished(() => style.remove());
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.context.handlers.set(TerminalNames.completeMethod, async () => new TerminalCompletion(4, [
      new TerminalCompletionItem("stash", "stash", TerminalCompletionKind.Command),
      new TerminalCompletionItem("status", "status", TerminalCompletionKind.Command)
    ])
      .toJson());
    await openTypedAsync(host);
    host.press({ key: "Tab", code: "Tab", keyCode: 9 });
    await vi.waitFor(() => expect(host.element.querySelectorAll(`.${Resources.completionClass}`)).toHaveLength(2), { timeout: SpecWait.milliseconds });

    host.runtime.output("s1", host.runtime.offset, "\b\u001b[K");

    await vi.waitFor(() => expect(host.runtime.context.sent(TerminalNames.completeMethod)).toEqual([
      { sessionId: "s1", line: "git st", cursor: 6, asksShell: true },
      { sessionId: "s1", line: "git s", cursor: 5, asksShell: false }
    ]), { timeout: SpecWait.milliseconds });
  });

  it("logs a Complete with a list setting it can't read, and lists", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.answer("readSettingAsync", () => Promise.reject(new Error("no settings")));
    const host: PaneHost<TerminalPaneComponent> = createPane(false, runtime);
    await openTypedAsync(host);

    await vi.waitFor(() => expect(host.runtime.context.logs).toContain(Resources.formatCompletionListUnread(new Error("no settings"))), { timeout: SpecWait.milliseconds });
    host.press({ key: "Tab", code: "Tab", keyCode: 9 });

    await vi.waitFor(() => expect(host.runtime.context.sent(TerminalNames.completeMethod)).toHaveLength(1), { timeout: SpecWait.milliseconds });
  });

  it("gives Tab to the shell while Complete with a list is off, keeping a change that came before its setting was read over the read's older value", async () => {
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.answer("readSettingAsync", async name => {
      await Promise.resolve();
      runtime.context.changeSetting(Resources.completionListSetting, false);
      runtime.context.settings.set(Resources.completionListSetting, true);
      return runtime.context.entryOf(name);
    });
    const host: PaneHost<TerminalPaneComponent> = createPane(false, runtime);
    await openTypedAsync(host);

    host.press({ key: "Tab", code: "Tab", keyCode: 9 });

    await vi.waitFor(() => expect(host.inputs.at(-1)).toBe("\t"), { timeout: SpecWait.milliseconds });
    expect(host.runtime.context.sent(TerminalNames.completeMethod)).toEqual([]);
  });

  it("draws at the Font size setting's default 12 pixels while it is unset, whatever the kit's terminal text size or the panel text size", async () => {
    document.documentElement.style.fontSize = "20px";
    document.documentElement.style.setProperty("--nol-text-terminal", "0.8125rem");
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.startAsync();
    const size = (): string => getComputedStyle(host.element.querySelector(".xterm-rows") ?? host.element).fontSize;

    await vi.waitFor(() => expect(size()).toBe("12px"), { timeout: SpecWait.milliseconds });
    document.documentElement.style.setProperty("--nol-text-terminal", "21px");
    await refontAsync(host, "\"Courier New\", monospace");
    expect(size()).toBe("12px");
  });

  it("draws at the Font size setting's size while it is set, over the terminal text size, and at its default 12 pixels once it is reset", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.context.settings.set(Resources.fontSizeSetting, 17);
    await host.startAsync();
    const size = (): string => getComputedStyle(host.element.querySelector(".xterm-rows") ?? host.element).fontSize;

    await vi.waitFor(() => expect(size()).toBe("17px"), { timeout: SpecWait.milliseconds });
    host.runtime.context.changeSetting(Resources.fontSizeSetting, 19);
    await vi.waitFor(() => expect(size()).toBe("19px"), { timeout: SpecWait.milliseconds });
    document.documentElement.style.setProperty("--nol-text-terminal", "21px");
    await refontAsync(host, "\"Courier New\", monospace");
    expect(size()).toBe("19px");
    host.runtime.context.changeSetting(Resources.fontSizeSetting, undefined);
    await vi.waitFor(() => expect(size()).toBe("12px"), { timeout: SpecWait.milliseconds });
  });

  it("keeps a color a program set when only the font size changes, and takes the theme's once the theme changes", async () => {
    const root: CSSStyleDeclaration = document.documentElement.style;
    onTestFinished(() => void root.removeProperty("--nol-terminal-ansi-yellow"));
    root.setProperty("--nol-terminal-ansi-yellow", "#806000");
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.startAsync();
    const size = (): string => getComputedStyle(host.element.querySelector(".xterm-rows") ?? host.element).fontSize;
    const color = (): string => getComputedStyle(host.element.querySelector(".xterm-bg-3") ?? host.element).backgroundColor;
    const drawn: string = "\u001b[43mcolor\u001b[0m ";
    host.runtime.output("s1", 0, drawn);
    await vi.waitFor(() => expect(color()).toBe("rgb(128, 96, 0)"), { timeout: SpecWait.milliseconds });
    host.runtime.output("s1", drawn.length, "\u001b]4;3;#12ab34\u0007");
    await vi.waitFor(() => expect(color()).toBe("rgb(18, 171, 52)"), { timeout: SpecWait.milliseconds });

    host.runtime.context.changeSetting(Resources.fontSizeSetting, 19);
    await vi.waitFor(() => expect(size()).toBe("19px"), { timeout: SpecWait.milliseconds });
    const kept: string = color();
    root.setProperty("--nol-terminal-ansi-yellow", "#604000");

    await vi.waitFor(() => expect(color()).toBe("rgb(96, 64, 0)"), { timeout: SpecWait.milliseconds });
    expect(kept).toBe("rgb(18, 171, 52)");
  });

  it("draws at its default 12 pixels when the Font size setting isn't a number", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.context.settings.set(Resources.fontSizeSetting, 17);
    await host.startAsync();
    const size = (): string => getComputedStyle(host.element.querySelector(".xterm-rows") ?? host.element).fontSize;
    await vi.waitFor(() => expect(size()).toBe("17px"), { timeout: SpecWait.milliseconds });

    host.runtime.context.changeSetting(Resources.fontSizeSetting, "large");

    await vi.waitFor(() => expect(size()).toBe("12px"), { timeout: SpecWait.milliseconds });
  });

  it("keeps a Font size change that came before its setting was read over the read's older size", async () => {
    const answers: (() => void)[] = [];
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.answer("readSettingAsync", name => new Promise<SettingEntry>(resolve => {
      answers.push(() => resolve(runtime.context.entryOf(name)));
    }));
    const reads = vi.spyOn(runtime.context, "readSettingAsync");
    const host: PaneHost<TerminalPaneComponent> = createPane(false, runtime);
    await host.startAsync();

    host.runtime.context.changeSetting(Resources.fontSizeSetting, 19);
    host.runtime.context.settings.set(Resources.fontSizeSetting, 17);
    for (const answer of answers)
      answer();
    await Promise.all(reads.mock.results.map(t => t.value));
    await refontAsync(host, "\"Courier New\", monospace");

    expect(getComputedStyle(host.element.querySelector(".xterm-rows") ?? host.element).fontSize).toBe("19px");
  });

  it("logs a Font size setting it can't read, and draws at its default 12 pixels", async () => {
    document.documentElement.style.setProperty("--nol-text-terminal", "21px");
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.answer("readSettingAsync", () => Promise.reject(new Error("no settings")));
    const host: PaneHost<TerminalPaneComponent> = createPane(false, runtime);
    await host.startAsync();

    await vi.waitFor(() => expect(host.runtime.context.logs).toContain(Resources.formatFontSizeUnread(new Error("no settings"))), { timeout: SpecWait.milliseconds });
    expect(getComputedStyle(host.element.querySelector(".xterm-rows") ?? host.element).fontSize).toBe("12px");
  });

  it("follows a code font that changed while its font was loading", async () => {
    const loads: ((faces: FontFace[]) => void)[] = [];
    vi.spyOn(document.fonts, "load").mockImplementation(() => new Promise<FontFace[]>(resolve => loads.push(resolve)));
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.fixture.detectChanges();
    await vi.waitFor(() => expect(loads).toHaveLength(1), { timeout: SpecWait.milliseconds });

    document.documentElement.style.setProperty("--nol-font-mono", "\"Courier New\", monospace");
    loads[0]?.([]);
    await host.startAsync();

    await vi.waitFor(() => expect(getComputedStyle(host.element.querySelector(".xterm-rows") ?? host.element).fontFamily).toBe("\"Courier New\", monospace"),
      { timeout: SpecWait.milliseconds });
  });

  it("takes the focus when it opens in view", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane(true);

    await host.startAsync();

    await vi.waitFor(() => expect(document.activeElement).toBe(host.textarea), { timeout: SpecWait.milliseconds });
  });

  it("leaves the focus where the person put it while its font was loading", async () => {
    const loads: ((faces: FontFace[]) => void)[] = [];
    vi.spyOn(document.fonts, "load").mockImplementation(() => new Promise<FontFace[]>(resolve => loads.push(resolve)));
    const field: HTMLInputElement = addField();
    const host: PaneHost<TerminalPaneComponent> = createPane(true);
    host.fixture.detectChanges();
    await vi.waitFor(() => expect(loads).toHaveLength(1), { timeout: SpecWait.milliseconds });

    field.focus();
    loads[0]?.([]);
    await host.startAsync();

    expect(document.activeElement).toBe(field);
  });

  it("leaves the focus in another field when the window opened its tab unasked, as for an agent's terminal, and takes it when asked", async () => {
    const field: HTMLInputElement = addField();
    field.focus();
    TerminalFocus.openUnasked("s1");
    const host: PaneHost<TerminalPaneComponent> = createPane(true);

    await host.startAsync();
    await host.settleAsync();

    expect(document.activeElement).toBe(field);
    expect(TerminalFocus.takeUnasked("s1")).toBe(false);
    host.fixture.componentInstance.focusWhenShown();
    expect(document.activeElement).toBe(host.textarea);
  });

  it("takes the focus when the focus fell back to the page while its font was loading", async () => {
    const loads: ((faces: FontFace[]) => void)[] = [];
    vi.spyOn(document.fonts, "load").mockImplementation(() => new Promise<FontFace[]>(resolve => loads.push(resolve)));
    const field: HTMLInputElement = addField();
    field.focus();
    const host: PaneHost<TerminalPaneComponent> = createPane(true);
    host.fixture.detectChanges();
    await vi.waitFor(() => expect(loads).toHaveLength(1), { timeout: SpecWait.milliseconds });

    field.remove();
    loads[0]?.([]);
    await host.startAsync();

    await vi.waitFor(() => expect(document.activeElement).toBe(host.textarea), { timeout: SpecWait.milliseconds });
  });

  it("takes the focus asked for while it is hidden once it shows, and at once while it shows", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.attachedAsync();
    const field: HTMLInputElement = addField();
    field.focus();

    host.fixture.componentInstance.focusWhenShown();
    expect(document.activeElement).toBe(field);
    host.shown.set(true);
    await host.settleAsync();

    await vi.waitFor(() => expect(document.activeElement).toBe(host.textarea), { timeout: SpecWait.milliseconds });
    field.focus();
    host.fixture.componentInstance.focusWhenShown();
    expect(document.activeElement).toBe(host.textarea);
  });

  it("leaves the focus where it is when it shows after a focus asked for while hidden, as Restart from a background tab's menu asks", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    await host.attachedAsync();
    const field: HTMLInputElement = addField();
    field.focus();

    host.fixture.componentInstance.focus();
    expect(document.activeElement).toBe(field);
    host.shown.set(true);
    await host.settleAsync();

    expect(document.activeElement).toBe(field);
  });

  it("takes the focus asked for while its font was loading, even when the person moved the focus meanwhile", async () => {
    const loads: ((faces: FontFace[]) => void)[] = [];
    vi.spyOn(document.fonts, "load").mockImplementation(() => new Promise<FontFace[]>(resolve => loads.push(resolve)));
    const field: HTMLInputElement = addField();
    const host: PaneHost<TerminalPaneComponent> = createPane(true);
    host.fixture.detectChanges();
    await vi.waitFor(() => expect(loads).toHaveLength(1), { timeout: SpecWait.milliseconds });

    field.focus();
    host.fixture.componentInstance.focusWhenShown();
    loads[0]?.([]);
    await host.startAsync();

    await vi.waitFor(() => expect(document.activeElement).toBe(host.textarea), { timeout: SpecWait.milliseconds });
  });

  it("draws a solid blinking cursor while it has focus and a hollow one without it, and keeps it still under reduced motion", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    const cursor = (): string[] => [...host.element.querySelector(".xterm-cursor")?.classList ?? []].filter(t => t.startsWith("xterm-cursor-")).sort();
    await host.attachedAsync();
    host.runtime.output("s1", 0, "$ ");

    host.textarea.focus();
    await vi.waitFor(() => expect(cursor()).toEqual(["xterm-cursor-blink", "xterm-cursor-block"]), { timeout: SpecWait.milliseconds });
    await emulateAsync(Resources.reducedMotionQuery, "prefers-reduced-motion", "reduce");
    await vi.waitFor(() => expect(cursor()).toEqual(["xterm-cursor-block"]), { timeout: SpecWait.milliseconds });
    host.textarea.blur();
    await vi.waitFor(() => expect(cursor()).toEqual(["xterm-cursor-outline"]), { timeout: SpecWait.milliseconds });
  });

  it("reads its look again when it is shown after its Font size changed while it was hidden out of the page, and refits its shell", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane(true);
    const columns = (): number => {
      const sent: unknown = host.runtime.context.sent(TerminalNames.resizeMethod).at(-1);
      return Object.isUndefined(sent) ? 0 : TerminalResizeParams.fromJson(sent).size.columns;
    };
    await host.startAsync();
    await vi.waitFor(() => expect(columns()).toBeGreaterThan(0), { timeout: SpecWait.milliseconds });
    const before: number = columns();
    const parent: HTMLElement | null = host.element.parentElement;

    host.shown.set(false);
    await host.settleAsync();
    host.element.remove();
    host.runtime.context.changeSetting(Resources.fontSizeSetting, 21);
    parent?.append(host.element);
    host.shown.set(true);
    await host.settleAsync();

    await vi.waitFor(() => expect(columns()).toBeLessThan(before), { timeout: SpecWait.milliseconds });
  });

  it("clears its background at once while the window is see-through, keeps its text solid, and is as before once the window is solid again", async () => {
    document.body.style.backgroundColor = "white";
    onTestFinished(() => void document.body.style.removeProperty("background-color"));
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.snapshot = "$ ls";
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.text).toContain("$ ls"), { timeout: SpecWait.milliseconds });
    const drawn = (): readonly string[] => [".xterm-rows", ".xterm-scrollable-element"].map((t, index) => {
      const style: CSSStyleDeclaration = getComputedStyle(host.element.querySelector(t) ?? host.element);
      return index === 0 ? style.color : style.backgroundColor;
    });
    const [text, background] = drawn();

    host.runtime.context.translucent.set(true);
    await vi.waitFor(() => expect(drawn()).toEqual([text, expect.stringMatching(/, 0\)$/u)]), { timeout: SpecWait.milliseconds });
    host.runtime.context.translucent.set(false);
    await vi.waitFor(() => expect(drawn()).toEqual([text, background]), { timeout: SpecWait.milliseconds });

    expect([text, background]).toEqual([expect.stringMatching(/^rgb\(/u), expect.stringMatching(/^rgb\(/u)]);
  });

  it("raises a pale color to the same one in a see-through window as in a solid one, also where the view surface is fully clear", async () => {
    const box: HTMLElement = document.createElement("div");
    box.style.cssText = "background-color: white; color: black; --nol-terminal-background: #ffffff; --nol-view-surface: color-mix(in srgb, #ffffff 0%, transparent)";
    document.body.append(box);
    onTestFinished(() => box.remove());
    const host: PaneHost<TerminalPaneComponent> = createPane();
    box.append(host.element);
    host.runtime.snapshot = "\u001b[38;2;200;200;200mpale\u001b[0m";
    host.runtime.offset = host.runtime.snapshot.length;
    await host.startAsync();
    await vi.waitFor(() => expect(Contrast.of(CellColor.of(host.element, "pale"), "rgb(255, 255, 255)")).toBeGreaterThanOrEqual(4.5), { timeout: SpecWait.milliseconds });
    const solid: string = CellColor.of(host.element, "pale");

    host.runtime.context.translucent.set(true);
    await vi.waitFor(() => expect(getComputedStyle(host.element.querySelector(".xterm-scrollable-element") ?? host.element).backgroundColor).toBe("rgba(255, 255, 255, 0)"),
      { timeout: SpecWait.milliseconds });

    expect(CellColor.of(host.element, "pale")).toBe(solid);
  });

  it.each([
    ["dark", "light", "#f8f8f8", "rgb(31, 31, 31)", "200;200;200", "rgb(200, 200, 200)"],
    ["light", "dark", "#181818", "rgb(255, 255, 255)", "60;60;60", "rgb(60, 60, 60)"]
  ])("keeps a readable color as the program sends it in a solid %s box in a see-through %s panel", async (_box, _panel, panel, box, sent, expected) => {
    const group: HTMLElement = document.createElement("div");
    group.style.cssText = `background-color: var(--nol-view-surface); --nol-view-surface: color-mix(in srgb, ${panel} 60%, transparent)`;
    const boxed: HTMLElement = document.createElement("div");
    boxed.style.backgroundColor = box;
    group.append(boxed);
    document.body.append(group);
    onTestFinished(() => group.remove());
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.runtime.context.translucent.set(true);
    boxed.append(host.element);
    host.runtime.snapshot = `\u001b[38;2;${sent}mtext\u001b[0m`;
    host.runtime.offset = host.runtime.snapshot.length;

    await host.startAsync();
    await vi.waitFor(() => expect(CellColor.of(host.element, "text")).not.toBe(String.empty), { timeout: SpecWait.milliseconds });

    expect(getComputedStyle(host.element.querySelector(".xterm-scrollable-element") ?? host.element).backgroundColor).toBe(box.replace("rgb(", "rgba(").replace(")", ", 0)"));
    expect(CellColor.of(host.element, "text")).toBe(expected);
  });

  it("draws on its host's background, and takes another host's when it moves there", async () => {
    const hosts: HTMLElement[] = [["rgb(255, 255, 255)", "rgb(0, 0, 0)"], ["rgb(0, 0, 0)", "rgb(255, 255, 255)"]].map(([background, text]) => {
      const element: HTMLElement = document.createElement("div");
      element.style.backgroundColor = background ?? String.empty;
      element.style.color = text ?? String.empty;
      document.body.append(element);
      return element;
    });
    const host: PaneHost<TerminalPaneComponent> = createPane();
    hosts[0]?.append(host.element);
    host.runtime.snapshot = "\u001b[38;2;200;200;200mpale\u001b[0m";
    host.runtime.offset = host.runtime.snapshot.length;

    await host.startAsync();
    await vi.waitFor(() => expect(Contrast.of(CellColor.of(host.element, "pale"), "rgb(255, 255, 255)")).toBeGreaterThanOrEqual(4.5), { timeout: SpecWait.milliseconds });
    await PaneHost.takeOutAsync(host.element);
    hosts[1]?.append(host.element);

    await vi.waitFor(() => expect(CellColor.of(host.element, "pale")).toBe("rgb(200, 200, 200)"), { timeout: SpecWait.milliseconds });
    host.fixture.destroy();
    for (const element of hosts)
      element.remove();
  });

  it.each([
    [Resources.forcedColorsQuery, "forced-colors", "active"],
    [Resources.darkPaletteQuery, "prefers-color-scheme", "dark"]
  ])("reads its colors again when %s turns on, and stops listening once it is gone", async (query, name, value) => {
    const added = vi.spyOn(MediaQueryList.prototype, "addEventListener");
    const removed = vi.spyOn(MediaQueryList.prototype, "removeEventListener");
    const listenersOf = (spy: typeof added | typeof removed): readonly unknown[][] => spy.mock.calls
      .filter((_t, index) => {
        const media: unknown = spy.mock.contexts[index];
        return media instanceof MediaQueryList && media.media === query;
      })
      .map(t => [t[0], t[1]]);
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.element.style.setProperty("forced-color-adjust", "none");
    await host.startAsync();
    const color = (): string => getComputedStyle(host.element.querySelector(".xterm-rows") ?? host.element).color;

    host.element.style.color = "rgb(1, 2, 3)";
    expect(color()).not.toBe("rgb(1, 2, 3)");
    await emulateAsync(query, name, value);

    await vi.waitFor(() => expect(color()).toBe("rgb(1, 2, 3)"), { timeout: SpecWait.milliseconds });
    host.fixture.destroy();
    expect(listenersOf(added).map(t => t[0])).toEqual([Resources.changeEvent]);
    expect(listenersOf(removed)).toEqual(listenersOf(added));
  });

  it("logs a code font that can't load and draws with what it has", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.element.style.setProperty("--nol-font-mono", ",");

    await host.startAsync();

    expect(host.runtime.context.logs[0]).toMatch(/^The terminal's font did not load, so it measures the font it has: /u);
  });

  it("does nothing when it is gone before its font loads", async () => {
    const loads: ((faces: FontFace[]) => void)[] = [];
    vi.spyOn(document.fonts, "load").mockImplementation(() => new Promise<FontFace[]>(resolve => loads.push(resolve)));
    const host: PaneHost<TerminalPaneComponent> = createPane();
    host.fixture.detectChanges();
    await vi.waitFor(() => expect(loads).toHaveLength(1), { timeout: SpecWait.milliseconds });
    const later: ComponentFixture<TerminalPaneComponent> = TestBed.createComponent(TerminalPaneComponent);
    later.componentRef.setInput("sessionId", "s2");
    later.detectChanges();
    await vi.waitFor(() => expect(loads).toHaveLength(2), { timeout: SpecWait.milliseconds });

    host.fixture.destroy();
    for (const load of loads)
      load([]);
    await PaneHost.untilAsync(PaneHost.hostOf(later), ".xterm");

    await vi.waitFor(() => expect(sessionsOf(host.runtime.context.sent(TerminalNames.attachMethod))).toEqual(["s2"]), { timeout: SpecWait.milliseconds });
    expect(host.element.querySelector(".xterm")).toBeNull();
    later.destroy();
  });

  it("announces its shell's end through the window's one live region, and keeps its strip out of the live regions", async () => {
    const host: PaneHost<TerminalPaneComponent> = createPane();
    const announced = vi.spyOn(TestBed.inject(LiveAnnouncer), "announce");
    host.runtime.exit = new TerminalExit(2, EndedBy.Exit);

    await host.startAsync();
    await vi.waitFor(() => expect(announced.mock.calls.map(t => t[0])).toEqual(["The shell exited with code 2."]), { timeout: SpecWait.milliseconds });
    await Promise.all(announced.mock.results.map(t => t.value));

    const strip: HTMLElement = PaneHost.find(host.element, ".nol-terminal-pane-ended", HTMLElement);
    expect(document.querySelector(".cdk-live-announcer-element")?.textContent).toBe("The shell exited with code 2.");
    expect([strip.getAttribute("role"), strip.getAttribute("aria-live"), strip.closest("[aria-live]")]).toEqual([null, null, null]);
  });

  it("opens find in the pane used last, goes to the next match, and gives the focus back once it closes", async () => {
    refuseWebGl();
    const before: boolean = Object.isNull(PaneActions.last);
    const host: PaneHost<TerminalPaneComponent> = createPane(true);
    host.runtime.snapshot = "word\r\nword";
    host.runtime.offset = host.runtime.snapshot.length;
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.text).toContain("word"), { timeout: SpecWait.milliseconds });
    host.textarea.focus();

    PaneActions.last?.findNext(false);
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Find in terminal"), { timeout: SpecWait.milliseconds });
    const find: HTMLElement = PaneHost.find(host.element, "nol-terminal-find", HTMLElement);
    const field: HTMLInputElement = PaneHost.find(find, "input", HTMLInputElement);
    const state = (): string | undefined => find.querySelector("[role=status]")?.textContent;
    field.value = "word";
    field.dispatchEvent(new Event("input"));
    await vi.waitFor(() => expect(state()).toBe("2 of 2"), { timeout: SpecWait.milliseconds });
    PaneActions.last?.findNext(true);
    await vi.waitFor(() => expect(state()).toBe("1 of 2"), { timeout: SpecWait.milliseconds });
    PaneActions.last?.find();
    await vi.waitFor(() => expect(state()).toBe("2 of 2"), { timeout: SpecWait.milliseconds });
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(host.element.querySelector("nol-terminal-find")).toBeNull(), { timeout: SpecWait.milliseconds });

    expect([before, document.activeElement]).toEqual([true, host.textarea]);
    host.fixture.destroy();
    expect(PaneActions.last).toBeNull();
  });

  it("has the runtime clear its terminal, draws what is left and lets go of a selection in it, and logs a clear it refused", async () => {
    refuseWebGl();
    const host: PaneHost<TerminalPaneComponent> = createPane(true);
    host.runtime.snapshot = "old text\r\n$ ";
    host.runtime.offset = host.runtime.snapshot.length;
    await host.attachedAsync();
    await vi.waitFor(() => expect(host.text).toContain("old text"), { timeout: SpecWait.milliseconds });
    host.textarea.focus();
    host.runtime.context.handlers.set(TerminalNames.clearTextMethod, () => Promise.reject(new Error("no connection")));

    PaneActions.last?.clear();
    await vi.waitFor(() => expect(host.runtime.context.logs).toContain("The terminal couldn't be cleared: Error: no connection"), { timeout: SpecWait.milliseconds });
    const refused: string = host.text;
    const source: ISelectionSource | undefined = host.runtime.context.selectionSources.get(host.element);
    host.pointAt("mousedown", 2, 1, { detail: 3, button: 0 });
    host.pointAt("mouseup", 2, 1, { detail: 3, button: 0 });
    const selected: string | undefined = source?.readSelection();
    host.runtime.context.handlers.set(TerminalNames.clearTextMethod, async () => {
      host.runtime.snapshot = "$ ";
      return null;
    });
    PaneActions.last?.clear();

    await vi.waitFor(() => expect(host.text).not.toContain("old text"), { timeout: SpecWait.milliseconds });
    expect([refused.includes("old text"), host.text.trimEnd(), selected, source?.hasSelection()]).toEqual([true, "$", "old text", false]);
    expect(host.runtime.context.sent(TerminalNames.clearTextMethod)).toEqual([{ sessionId: "s1" }, { sessionId: "s1" }]);
  });

  it("hands a failure while it creates its terminal to the window's error handler", async () => {
    const errors: ErrorRecorder = new ErrorRecorder();
    const runtime: FakeRuntime = new FakeRuntime();
    const failure: Error = new Error("no selection sources");
    vi.spyOn(runtime.context, "registerSelectionSource").mockImplementation(() => {
      throw failure;
    });
    const host: PaneHost<TerminalPaneComponent> = createPane(false, runtime, [{ provide: ErrorHandler, useValue: errors }]);

    host.fixture.detectChanges();

    await vi.waitFor(() => expect(errors.errors).toEqual([failure]), { timeout: SpecWait.milliseconds });
    host.fixture.destroy();
  });
});
