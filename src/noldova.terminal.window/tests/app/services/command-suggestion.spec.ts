/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalShellKind } from "@noldova/terminal.protocol";
import { Terminal, type IMarker, type ITheme } from "@xterm/xterm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CommandSuggestion } from "../../../src/app/services/command-suggestion.ts";
import { Resources } from "../../../src/resources.ts";
import { IdleTimers } from "../../fixtures/idle-timers.fixture.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";

const GREY: string = "rgb(127, 127, 127)";

class SuggestionHarness {
  private static readonly opened: SuggestionHarness[] = [];

  public readonly host: HTMLElement = document.createElement("div");
  public readonly terminal: Terminal;
  public readonly suggestion: CommandSuggestion;

  private constructor(columns: number, rows: number, theme: ITheme) {
    document.body.append(this.host);
    this.terminal = new Terminal({ cols: columns, rows, fontSize: 16, fontFamily: "monospace", allowProposedApi: true, theme });
    this.terminal.open(this.host);
    this.suggestion = new CommandSuggestion(this.terminal);
    this.suggestion.setCommands(["git status", "git stash", "ls -la", "echo one two three four five six"]);
  }

  public static open(columns: number, rows: number = 5, theme: ITheme = { brightBlack: "#7f7f7f" }): SuggestionHarness {
    const harness: SuggestionHarness = new SuggestionHarness(columns, rows, theme);
    SuggestionHarness.opened.push(harness);
    return harness;
  }

  public static disposeAll(): void {
    for (const harness of SuggestionHarness.opened.splice(0)) {
      harness.suggestion.dispose();
      harness.terminal.dispose();
      harness.host.remove();
    }
  }

  public static keyDown(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
    return new KeyboardEvent(Resources.keyDownEvent, { key, ...init });
  }

  public static rem(pixels: number): number {
    return pixels / Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  }

  public writeAsync(data: string): Promise<void> {
    return new Promise<void>(resolve => this.terminal.write(data, resolve));
  }

  public async writeFakedAsync(data: string): Promise<void> {
    const written: Promise<void> = this.writeAsync(data);
    await vi.advanceTimersByTimeAsync(0);
    await written;
  }

  public shownElement(): HTMLElement | null {
    return this.host.querySelector<HTMLElement>(`.${Resources.suggestionClass}`);
  }

  public async restAsync(): Promise<string | null> {
    const rest: string | null = this.suggestion.take(SuggestionHarness.keyDown("End"));
    if (!Object.isNull(rest)) {
      await this.writeAsync(`\u001b7${rest}`);
      await this.writeAsync("\u001b8\u001b[J");
    }
    return rest;
  }

  public async promptAsync(prompt: string = "$ "): Promise<void> {
    await this.writeAsync(prompt);
    this.suggestion.startInput();
  }

  public async rightPromptAsync(column: number, text: string, back: number): Promise<void> {
    await this.writeAsync(`\u001b[${column}G`);
    this.suggestion.markRightPrompt();
    await this.writeAsync(`${text}\u001b[${back}G`);
  }
}

const PROBE_NATIVE: typeof setTimeout = globalThis.setTimeout.bind(globalThis);
const PROBE_CLOCK: () => number = performance.now.bind(performance);

class Probe455 {
  private static readonly names: readonly string[] = ["setTimeout", "setInterval", "requestAnimationFrame", "queueMicrotask", "setImmediate"];
  private static readonly counts: Map<string, number> = new Map();
  private static started: number = 0;

  public static start(): void {
    Probe455.counts.clear();
    Probe455.started = PROBE_CLOCK();
    const scope = globalThis as unknown as Record<string, ((...values: unknown[]) => unknown) | undefined>;
    for (const name of Probe455.names) {
      const fake = scope[name];
      if (typeof fake !== "function")
        continue;
      const counted = (...values: unknown[]): unknown => {
        const at: string = (new Error().stack ?? "").split("\n").slice(2, 7).map(t => t.trim().replace(/https?:\/\/[^/]*/u, "").replace(/\?[^:]*/u, "")).join(" < ");
        const key: string = `${name}(${String(values[1])}) ${at}`;
        Probe455.counts.set(key, (Probe455.counts.get(key) ?? 0) + 1);
        return fake(...values);
      };
      scope[name] = Object.assign(counted, fake);
    }
  }

  public static async watchAsync(label: string, work: () => Promise<unknown>): Promise<void> {
    let ended: boolean = false;
    PROBE_NATIVE(() => {
      if (!ended)
        Probe455.report(`${label} STUCK`);
    }, 12_000);
    await work();
    ended = true;
    if (label === "probe 0" || PROBE_CLOCK() - Probe455.started > 700)
      Probe455.report(`${label} ENDED`);
  }

  private static report(label: string): void {
    const motion: boolean = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const top: string = [...Probe455.counts].sort((x, y) => y[1] - x[1]).slice(0, 5).map(t => `\n   P455 ${t[1]} x ${t[0]}`).join("");
    console.error(`P455 ${label} after ${Math.round(PROBE_CLOCK() - Probe455.started)} ms, reduced ${motion}, visible ${document.visibilityState}, animations ${document.getAnimations().length}, elements ${document.querySelectorAll("*").length}${top}`);
  }
}

describe("CommandSuggestion", () => {
  it.each(Array.from({ length: 60 }, (_, index: number) => index))("P455 probe %i", async index => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();
    await harness.writeAsync("git st");
    IdleTimers.useFake();
    Probe455.start();
    harness.terminal.input("\u001b[D");
    await Probe455.watchAsync(`probe ${index}`, () => vi.advanceTimersByTimeAsync(1_000));
    expect(harness.suggestion.take(SuggestionHarness.keyDown("End"))).toBe("atus");
  });

  afterEach(() => {
    vi.useRealTimers();
    SuggestionHarness.disposeAll();
  });

  it("shows the rest of the newest earlier command that starts with what was typed, and follows each key", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();

    await harness.writeAsync("git st");
    expect(await harness.restAsync()).toBe("atus");
    await harness.writeAsync("as");
    expect(await harness.restAsync()).toBe("h");
    await harness.writeAsync("\b \b");
    expect(await harness.restAsync()).toBe("tus");
    await harness.writeAsync("tus");
    expect(await harness.restAsync()).toBeNull();
  });

  it("shows nothing in fish, which suggests on its own, and the rest again once the terminal runs another shell", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();
    harness.suggestion.setShell(TerminalShellKind.Fish);

    await harness.writeAsync("git st");

    expect(await harness.restAsync()).toBeNull();
    harness.suggestion.setShell(TerminalShellKind.Bash);
    expect(await harness.restAsync()).toBe("atus");
  });

  it("draws the rest in grey from the cursor's cell on the cursor's row, one cell a character", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.writeAsync("first row\r\n");
    await harness.promptAsync();
    await harness.writeAsync("git st");

    await vi.waitFor(() => expect(harness.shownElement()?.textContent).toBe("atus"), { timeout: SpecWait.milliseconds });
    const element: HTMLElement | null = harness.shownElement();
    const screen: HTMLElement | null = harness.host.querySelector<HTMLElement>(".xterm-screen");
    expect(element).not.toBeNull();
    expect(screen).not.toBeNull();
    if (Object.isNull(element) || Object.isNull(screen))
      return;
    const drawn: DOMRect = screen.getBoundingClientRect();
    const cellWidth: number = drawn.width / harness.terminal.cols;
    const cellHeight: number = drawn.height / harness.terminal.rows;
    expect(SuggestionHarness.rem(Number.parseFloat(element.style.left))).toBeCloseTo(SuggestionHarness.rem(8 * cellWidth), 2);
    expect(SuggestionHarness.rem(Number.parseFloat(element.style.top))).toBeCloseTo(SuggestionHarness.rem(cellHeight), 2);
    expect(SuggestionHarness.rem(Number.parseFloat(element.style.width))).toBeCloseTo(SuggestionHarness.rem(4 * cellWidth), 1);
    expect(SuggestionHarness.rem(Number.parseFloat(element.style.height))).toBeCloseTo(SuggestionHarness.rem(cellHeight), 2);
    expect([...element.children].map(t => t.textContent)).toEqual(["a", "t", "u", "s"]);
    expect(getComputedStyle(element).color).toBe(GREY);
  });

  it("leaves the text's color to a theme without bright black", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40, 5, {});
    await harness.promptAsync();

    await harness.writeAsync("git st");

    await vi.waitFor(() => expect(harness.shownElement()?.textContent).toBe("atus"), { timeout: SpecWait.milliseconds });
    expect(harness.shownElement()?.style.color).toBe(String.empty);
  });

  it("cuts the rest at the row's end", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(20);
    await harness.promptAsync();

    await harness.writeAsync("echo one two");
    await vi.waitFor(() => expect(harness.shownElement()?.textContent).toBe(" three"), { timeout: SpecWait.milliseconds });
    expect(await harness.restAsync()).toBe(" three four five six");
  });

  it("draws nothing while the cursor waits past the row's last cell, and the rest once the next character wraps", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(10);
    await harness.promptAsync();
    const decorate = vi.spyOn(harness.terminal, "registerDecoration");

    await harness.writeAsync("git stat");
    expect(harness.terminal.buffer.active.cursorX).toBe(10);
    expect(decorate).not.toHaveBeenCalled();
    expect(await harness.restAsync()).toBeNull();
    await harness.writeAsync("u");
    expect(await harness.restAsync()).toBe("s");
  });

  it("draws nothing and lets its row's marker go when xterm gives no decoration", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();
    const markers: IMarker[] = [];
    const registerMarker = harness.terminal.registerMarker.bind(harness.terminal);
    vi.spyOn(harness.terminal, "registerMarker").mockImplementation(offset => {
      const marker: IMarker = registerMarker(offset);
      markers.push(marker);
      return marker;
    });
    vi.spyOn(harness.terminal, "registerDecoration").mockReturnValue(undefined);

    await harness.writeAsync("git st");

    expect(await harness.restAsync()).toBeNull();
    expect(markers.length).toBeGreaterThan(0);
    expect(markers.filter(t => !t.isDisposed)).toEqual([]);
  });

  it("reads a command the shell wrapped over rows, and shows nothing on a later line of a command over several lines", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(10);
    await harness.promptAsync();

    await harness.writeAsync("echo one two");
    expect(harness.terminal.buffer.active.cursorY).toBe(1);
    expect(await harness.restAsync()).toBe(" three four five six");
    await harness.writeAsync("\r\n> echo");
    expect(await harness.restAsync()).toBeNull();
  });

  it("shows nothing before the line starts, at an empty line, while the line goes on after the cursor, or once the shell left it", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.writeAsync("$ git st");
    expect(await harness.restAsync()).toBeNull();

    await harness.writeAsync("\r\u001b[K");
    await harness.promptAsync();
    expect(await harness.restAsync()).toBeNull();
    await harness.writeAsync("git st and more\u001b[9D");
    expect(await harness.restAsync()).toBeNull();
    await harness.writeAsync("\u001b[K");
    await vi.waitFor(() => expect(harness.shownElement()?.textContent).toBe("atus"), { timeout: SpecWait.milliseconds });
    harness.suggestion.endInput();
    expect(await harness.restAsync()).toBeNull();
    await vi.waitFor(() => expect(harness.shownElement()).toBeNull(), { timeout: SpecWait.milliseconds });
  });

  it("gives way to the shell's own suggestion drawn after the cursor, as PSReadLine's predictions, and shows the rest once the shell clears it", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();
    await harness.writeAsync("git st\u001b[90matus --short\u001b[39m\u001b[12D");
    expect(await harness.restAsync()).toBeNull();
    expect(harness.shownElement()).toBeNull();

    await harness.writeAsync("\u001b[K");

    await vi.waitFor(() => expect(harness.shownElement()?.textContent).toBe("atus"), { timeout: SpecWait.milliseconds });
  });

  it("shows the rest before the right prompt the shell marked, cut where it starts, and nothing while other text follows the cursor", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(20);
    await harness.promptAsync();
    await harness.rightPromptAsync(14, "~/work", 3);

    await harness.writeAsync("git st");
    await vi.waitFor(() => expect(harness.shownElement()?.textContent).toBe("atus"), { timeout: SpecWait.milliseconds });
    await harness.writeAsync("\b\b\b\b\b\b      \u001b[3Gecho");
    await vi.waitFor(() => expect(harness.shownElement()?.textContent).toBe(" one tw"), { timeout: SpecWait.milliseconds });
    await harness.writeAsync("\b\b\b\b    \u001b[3G");
    await harness.writeAsync(" bar\u001b[3Gg bar\u001b[4D");
    expect(await harness.restAsync()).toBeNull();
  });

  it("takes the right prompt again from each redrawn prompt's mark, as after a redraw in place, a resize or a cleared screen", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(20);
    await harness.promptAsync();
    await harness.rightPromptAsync(14, "~/work", 3);
    await harness.writeAsync("git st");

    await harness.writeAsync("\r\u001b[K");
    await harness.promptAsync();
    await harness.rightPromptAsync(14, "~/work", 3);
    await harness.writeAsync("git st");
    await vi.waitFor(() => expect(harness.shownElement()?.textContent).toBe("atus"), { timeout: SpecWait.milliseconds });
    harness.terminal.resize(24, 5);
    await harness.writeAsync("\r\u001b[K");
    await harness.promptAsync();
    await harness.rightPromptAsync(18, "~/work", 3);
    await harness.writeAsync("git st");
    await vi.waitFor(() => expect(harness.shownElement()?.textContent).toBe("atus"), { timeout: SpecWait.milliseconds });
    await harness.writeAsync("\u001b[2J\u001b[H");
    await harness.promptAsync();
    await harness.rightPromptAsync(18, "~/work", 3);
    await harness.writeAsync("echo one");
    await vi.waitFor(() => expect(harness.shownElement()?.textContent).toBe(" two th"), { timeout: SpecWait.milliseconds });
  });

  it("takes no right prompt from a mark before a line starts or on another row", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(20);
    harness.suggestion.markRightPrompt();
    await harness.promptAsync();
    await harness.writeAsync("\r\n");
    await harness.rightPromptAsync(14, "~/work", 1);
    await harness.writeAsync("\u001b[A\u001b[3Ggit st");

    await harness.writeAsync("\u001b[14G~/work\u001b[9G");
    expect(await harness.restAsync()).toBeNull();
  });

  it("shows nothing while text follows on a row the line wraps to, and the rest once that row is blank", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(10);
    await harness.promptAsync();
    await harness.writeAsync("git status x");

    await harness.writeAsync("\u001b[A\u001b[K");
    expect(await harness.restAsync()).toBeNull();
    await harness.writeAsync("\u001b[B\r    \u001b[A");
    await vi.waitFor(() => expect(harness.shownElement()?.textContent).toBe("t stat"), { timeout: SpecWait.milliseconds });
    expect(harness.suggestion.take(SuggestionHarness.keyDown("End"))).toBe("t status");
  });

  it("shows nothing on the alternate screen, as in a full-screen program", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();
    await harness.writeAsync("git st");
    expect(await harness.restAsync()).toBe("atus");

    await harness.writeAsync("\u001b[?1049h");
    expect(await harness.restAsync()).toBeNull();
    harness.suggestion.startInputAt(0, 0, 30);
    await harness.writeAsync("git st");
    expect(await harness.restAsync()).toBeNull();
  });

  it("reads the line again from where a prompt that redraws itself in place starts it", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();
    await harness.writeAsync("git st");

    await harness.writeAsync("\r\u001b[K");
    await harness.promptAsync("main $ ");
    expect(await harness.restAsync()).toBeNull();
    await harness.writeAsync("ls");
    expect(await harness.restAsync()).toBe(" -la");
  });

  it("starts the line where an attachment says, by rows above the cursor and a column", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(10);
    await harness.writeAsync("$ echo one two");

    harness.suggestion.startInputAt(1, 2);

    expect(await harness.restAsync()).toBe(" three four five six");
  });

  it("takes the right prompt from an attachment, on the line's first row", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(20);
    await harness.writeAsync("$ git st\u001b[14G~/work\u001b[9G");

    harness.suggestion.startInputAt(0, 2);
    const unmarked: string | null = await harness.restAsync();
    harness.suggestion.startInputAt(0, 2, 13);

    expect([unmarked, await harness.restAsync()]).toEqual([null, "atus"]);
  });

  it("puts a command started since first, once, and shows nothing while turned off, dropping its commands", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();
    await harness.writeAsync("git sta");
    expect(await harness.restAsync()).toBe("tus");

    harness.suggestion.remember("git stage");
    harness.suggestion.remember("git stage");
    await vi.waitFor(() => expect(harness.shownElement()?.textContent).toBe("ge"), { timeout: SpecWait.milliseconds });
    harness.suggestion.enable(false);
    expect(await harness.restAsync()).toBeNull();
    await vi.waitFor(() => expect(harness.shownElement()).toBeNull(), { timeout: SpecWait.milliseconds });
    harness.suggestion.enable(true);
    expect(await harness.restAsync()).toBeNull();
    harness.suggestion.remember("git stage");
    expect(await harness.restAsync()).toBe("ge");
  });

  it("holds the rest back while echoes of text the person sent are still on their way, until the line shows all of it", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();
    await harness.writeAsync("g");
    await vi.waitFor(() => expect(harness.shownElement()?.textContent).toBe("it status"), { timeout: SpecWait.milliseconds });

    harness.terminal.input("i");
    harness.terminal.input("t");
    await harness.writeAsync("i");
    expect(harness.shownElement()).toBeNull();
    expect(harness.suggestion.take(SuggestionHarness.keyDown("ArrowRight"))).toBeNull();
    harness.suggestion.remember("git stage");
    expect(harness.suggestion.take(SuggestionHarness.keyDown("End"))).toBeNull();
    await harness.writeAsync("t");

    expect(await harness.restAsync()).toBe(" stage");
  });

  it("reads the line as the screen shows it, and as the shell will have it with the text sent since, but not other input", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    expect([harness.suggestion.readTyped(), harness.suggestion.readLine()]).toEqual([null, null]);
    await harness.promptAsync();
    await harness.writeAsync("ls --a");

    harness.terminal.input("l");
    expect([harness.suggestion.readTyped(), harness.suggestion.readLine()]).toEqual(["ls --a", "ls --al"]);
    await harness.writeAsync("l");
    expect([harness.suggestion.readTyped(), harness.suggestion.readLine()]).toEqual(["ls --al", "ls --al"]);
    harness.terminal.input("\u007f");
    expect([harness.suggestion.readTyped(), harness.suggestion.readLine()]).toEqual(["ls --al", null]);
    harness.suggestion.endInput();

    expect([harness.suggestion.readTyped(), harness.suggestion.readLine()]).toEqual([null, null]);
  });

  it("holds the rest back after a key the shell answers slowly, as Tab, until it answered and then nothing came for a moment", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();
    await harness.writeAsync("git st");
    IdleTimers.useFake();

    harness.terminal.input("\t");
    await vi.advanceTimersByTimeAsync(150);
    expect(harness.suggestion.take(SuggestionHarness.keyDown("ArrowRight"))).toBeNull();
    await harness.writeFakedAsync("\u0007");
    await vi.advanceTimersByTimeAsync(99);
    expect(harness.suggestion.take(SuggestionHarness.keyDown("ArrowRight"))).toBeNull();
    await vi.advanceTimersByTimeAsync(1);

    expect(harness.suggestion.take(SuggestionHarness.keyDown("ArrowRight"))).toBe("atus");
  });

  it("holds the rest back after a key the shell doesn't answer until no input came for a second", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();
    await harness.writeAsync("git st");
    IdleTimers.useFake();

    harness.terminal.input("\u001b[D");
    await vi.advanceTimersByTimeAsync(999);
    expect(harness.suggestion.take(SuggestionHarness.keyDown("End"))).toBeNull();
    await vi.advanceTimersByTimeAsync(1);

    expect(harness.suggestion.take(SuggestionHarness.keyDown("End"))).toBe("atus");
  });

  it("holds the rest back past a second while the echo of text the person sent is still on its way", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();
    await harness.writeAsync("git st");
    IdleTimers.useFake();

    harness.terminal.input("a");
    await vi.advanceTimersByTimeAsync(1_500);
    expect(harness.suggestion.take(SuggestionHarness.keyDown("End"))).toBeNull();
    await harness.writeFakedAsync("a");

    expect(harness.suggestion.take(SuggestionHarness.keyDown("End"))).toBe("tus");
  });

  it("holds the rest back after text the shell drew otherwise until nothing came for a moment", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();
    await harness.writeAsync("git st");
    IdleTimers.useFake();

    harness.terminal.input("u");
    await harness.writeFakedAsync("a");
    await vi.advanceTimersByTimeAsync(99);
    expect(harness.suggestion.take(SuggestionHarness.keyDown("End"))).toBeNull();
    await vi.advanceTimersByTimeAsync(1);

    expect(harness.suggestion.take(SuggestionHarness.keyDown("End"))).toBe("tus");
  });

  it("gives the rest for → or End with no modifier, and nothing for another key, a modifier, a key up or with nothing shown", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();
    await harness.writeAsync("git st");

    expect(harness.suggestion.take(SuggestionHarness.keyDown("ArrowLeft"))).toBeNull();
    expect(harness.suggestion.take(SuggestionHarness.keyDown("ArrowRight", { shiftKey: true }))).toBeNull();
    expect(harness.suggestion.take(SuggestionHarness.keyDown("End", { ctrlKey: true }))).toBeNull();
    expect(harness.suggestion.take(new KeyboardEvent("keyup", { key: "End" }))).toBeNull();
    expect(harness.suggestion.take(SuggestionHarness.keyDown("End"))).toBe("atus");
    expect(harness.suggestion.take(SuggestionHarness.keyDown("ArrowRight"))).toBeNull();
    await harness.writeAsync("at");
    expect(harness.suggestion.take(SuggestionHarness.keyDown("ArrowRight"))).toBeNull();
    await harness.writeAsync("us");
    await harness.writeAsync("\b\b\b\b\b\b\u001b[K");
    expect(harness.suggestion.take(SuggestionHarness.keyDown("ArrowRight"))).toBe("status");
  });

  it("leaves the keys an input method composes with to it, and gives the rest once the composition ends", async () => {
    const harness: SuggestionHarness = SuggestionHarness.open(40);
    await harness.promptAsync();
    await harness.writeAsync("git st");
    const composing: readonly KeyboardEvent[] = [SuggestionHarness.keyDown("ArrowRight", { isComposing: true }), SuggestionHarness.keyDown("End", { isComposing: true }), SuggestionHarness.keyDown("Process")];

    expect([composing.map(t => harness.suggestion.take(t)), harness.suggestion.take(SuggestionHarness.keyDown("End"))]).toEqual([[null, null, null], "atus"]);
  });
});

describe("CommandSuggestion's fake timers", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("advance past an idle callback that asks for another while it is the only timer, as xterm's idle tasks do", async () => {
    IdleTimers.useFake();
    setTimeout(() => requestIdleCallback(() => requestIdleCallback(() => undefined)), 10);

    await expect(vi.advanceTimersByTimeAsync(10)).resolves.toBeDefined();
  });
});
