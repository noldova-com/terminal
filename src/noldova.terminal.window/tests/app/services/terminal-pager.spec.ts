/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalLine, TerminalLineRange, TerminalLinesParams, TerminalNames, TerminalSize, TerminalTextRun, TerminalTextStyle } from "@noldova/terminal.protocol";
import { Terminal, type IBuffer, type IModes } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { CommandColors } from "../../../src/app/models/command-colors.ts";
import { CommandColoring } from "../../../src/app/services/command-coloring.ts";
import { PaneSelection } from "../../../src/app/services/pane-selection.ts";
import { TerminalConnection } from "../../../src/app/services/terminal-connection.ts";
import { TerminalPager } from "../../../src/app/services/terminal-pager.ts";
import { Resources } from "../../../src/resources.ts";
import { DrawnWait } from "../../fixtures/drawn-wait.fixture.ts";
import { FakeRuntime } from "../../fixtures/fake-runtime.fixture.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";

class WaitOptions {
  public readonly timeout: number;

  public constructor(timeout: number) {
    this.timeout = timeout;
  }
}

class PageRequest {
  public readonly start: number;
  public readonly limit: number;

  public constructor(start: number, limit: number) {
    this.start = start;
    this.limit = limit;
  }
}

class PagedView<T> {
  public readonly top: number;
  public readonly shown: T;
  public readonly scrollback: number;

  public constructor(top: number, shown: T, scrollback: number) {
    this.top = top;
    this.shown = shown;
    this.scrollback = scrollback;
  }
}

class BufferRoom {
  public readonly lineCount: number;
  public readonly scrollback: number;

  public constructor(lineCount: number, scrollback: number) {
    this.lineCount = lineCount;
    this.scrollback = scrollback;
  }
}

const drawn: WaitOptions = new WaitOptions(DrawnWait.milliseconds);

class PagerBuffer {
  public static parsedAsync(terminal: Terminal): Promise<void> {
    return new Promise<void>(resolve => terminal.write(String.empty, resolve));
  }

  public static top(terminal: Terminal): string {
    const buffer: IBuffer = terminal.buffer.active;
    return buffer.getLine(buffer.viewportY)?.translateToString(true) ?? String.empty;
  }

  public static lines(terminal: Terminal): string[] {
    const buffer: IBuffer = terminal.buffer.active;
    return Array.from({ length: buffer.length }, (_t, index) => buffer.getLine(index)?.translateToString(true) ?? String.empty).filter(t => t.length > 0);
  }
}

class PagerSteps {
  public static store(runtime: FakeRuntime, count: number, stored: TerminalLineRange = new TerminalLineRange(0, count)): void {
    runtime.storedLines = Array.from({ length: count }, (_t, index) => `stored ${index}`)
      .map(t => new TerminalLine(t, false, [new TerminalTextRun(t.length, 3, -1, TerminalTextStyle.Bold)]));
    runtime.stored = stored;
  }

  public static async startAsync(runtime: FakeRuntime, pager: TerminalPager, terminal: Terminal, count: number, stored?: TerminalLineRange): Promise<void> {
    PagerSteps.store(runtime, count, stored);
    const opening: Promise<void> = pager.connection.openAsync();
    pager.connection.setVisible(true);
    await opening;
    await PagerBuffer.parsedAsync(terminal);
  }

  public static async scrollToTopAsync(terminal: Terminal, expectedLines: number): Promise<void> {
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal).length).toBe(expectedLines), drawn);
  }

  /** Scrolls to the top once the pages are full. The live screen is drawn below them once more first, so their number alone doesn't tell that it was left. */
  public static async leaveBehindAsync(terminal: Terminal, pager: TerminalPager): Promise<void> {
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect([PagerBuffer.lines(terminal).length, pager.isLive]).toEqual([6000, false]), drawn);
  }
}

describe("TerminalPager", () => {
  const screenRows: string[] = Array.from({ length: 30 }, (_t, index) => `row ${index + 1}`);
  let runtime: FakeRuntime;
  let terminal: Terminal;
  let pager: TerminalPager;
  let coloring: CommandColoring;
  let selection: PaneSelection;
  let resetFailure: Error | null;

  const pageRequests = (): PageRequest[] =>
    runtime.context.sent(TerminalNames.linesMethod).map(t => TerminalLinesParams.fromJson(t)).map(t => new PageRequest(t.start, t.limit));
  const leaveScreenAsync = async (): Promise<void> => {
    await PagerSteps.startAsync(runtime, pager, terminal, 6500);
    for (let page: number = 1; page <= 12; page++)
      await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
    await PagerSteps.leaveBehindAsync(terminal, pager);
  };

  const createPager = (pages: number): void => {
    terminal = new Terminal({ cols: 80, rows: 24, scrollback: Resources.scrollback, allowProposedApi: true });
    const connection: TerminalConnection = new TerminalConnection(runtime.context, "s1", "p1", {
      expectCommands: () => () => undefined,
      drawAsync: (t, isRecovering, missed) => pager.drawAsync(t, isRecovering, missed),
      write: (data, written) => pager.write(data, written),
      markInput: () => undefined,
      addCommand: () => undefined,
      follow: t => pager.follow(t),
      showTitle: () => undefined,
      showCwd: () => undefined,
      showExit: () => undefined,
      showRunning: () => undefined,
      showLost: () => undefined
    });
    resetFailure = null;
    coloring = new CommandColoring(terminal, t => runtime.context.log(t));
    selection = new PaneSelection(terminal);
    pager = new TerminalPager(terminal, connection, size => {
      const failure: Error | null = resetFailure;
      resetFailure = null;
      if (!Object.isNull(failure))
        throw failure;
      terminal.reset();
      terminal.resize(size.columns, size.rows);
    }, t => runtime.context.log(t), pages, coloring, selection);
    terminal.onScroll(t => pager.scroll(t));
    terminal.onData(t => pager.type(t));
  };

  beforeEach(() => {
    runtime = new FakeRuntime();
    runtime.snapshot = screenRows.join("\r\n");
    createPager(12);
  });

  const endPager = (): void => {
    pager.connection.close();
    coloring.dispose();
    terminal.dispose();
  };

  afterEach(endPager);

  it("touches its terminal no more once its connection closed while a screen was being drawn", async () => {
    PagerSteps.store(runtime, 0);
    const held: (() => void)[] = [];
    const write: Terminal["write"] = terminal.write.bind(terminal);
    vi.spyOn(terminal, "write").mockImplementation((data: string | Uint8Array, callback?: () => void) => {
      if (data === String.empty && !Object.isUndefined(callback))
        held.push(callback);
      else
        write(data, callback);
    });
    const reset = vi.spyOn(terminal, "reset");
    void pager.connection.openAsync();
    pager.connection.setVisible(true);
    await vi.waitFor(() => expect(held).toHaveLength(1), { timeout: SpecWait.milliseconds });

    pager.connection.close();
    held[0]?.();
    await new Promise<void>(resolve => write(String.empty, resolve));

    expect(reset).not.toHaveBeenCalled();
    expect(PagerBuffer.lines(terminal)).toEqual([]);
  });

  it.each([["below the lines it adds", 1], ["left behind", 13]])("takes the colors off the line at the prompt once it draws a screen anew that is %s", async (_name, pages) => {
    const host: HTMLElement = document.createElement("div");
    document.body.append(host);
    onTestFinished(() => host.remove());
    terminal.open(host);
    const register = vi.spyOn(terminal, "registerDecoration");
    const countColored = (): number => register.mock.results.filter(t => t.type === "return" && t.value?.isDisposed === false).length;
    const colors: CommandColors = new CommandColors({ Command: "#ff0000" });
    coloring.setColors(colors);
    coloring.enable(true);
    await PagerSteps.startAsync(runtime, pager, terminal, 6500);
    for (let page: number = 1; page < pages; page++)
      await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
    coloring.startInputAt(0, 0);
    const before: number = countColored();

    if (pages < 13)
      await PagerSteps.scrollToTopAsync(terminal, 500 * pages + 30);
    else
      await PagerSteps.leaveBehindAsync(terminal, pager);
    coloring.setColors(colors);

    expect([before, countColored()]).toEqual([1, 0]);
  });

  describe("with selected text", () => {
    /** xterm selects only in a terminal that is on the page. */
    const showTerminal = (): HTMLElement => {
      const host: HTMLElement = document.createElement("div");
      document.body.append(host);
      onTestFinished(() => host.remove());
      terminal.open(host);
      return host;
    };
    const readSelected = (): readonly [string, number | undefined] => [terminal.getSelection(), terminal.getSelectionPosition()?.start.y];

    it("keeps it as older lines come above it, as the live screen is left behind, and as newer lines come below it", async () => {
      showTerminal();
      await PagerSteps.startAsync(runtime, pager, terminal, 7000);
      terminal.select(1, 2, 2 * 80 + 2);
      const seen: (readonly [string, number | undefined])[] = [readSelected()];

      await PagerSteps.scrollToTopAsync(terminal, 530);
      seen.push(readSelected());
      for (let page: number = 2; page <= 12; page++)
        await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
      seen.push(readSelected());
      terminal.select(0, 5, 80 + 11);
      const old: string = terminal.getSelection();
      await PagerSteps.leaveBehindAsync(terminal, pager);
      seen.push(readSelected());
      terminal.scrollToLine(terminal.buffer.active.baseY);
      await vi.waitFor(() => expect(PagerBuffer.lines(terminal).length).toBe(6030), drawn);
      seen.push(readSelected());

      expect(old.replaceAll("\r\n", "\n")).toBe("stored 1005\nstored 1006");
      expect(seen.map(([text, row]) => [text.replaceAll("\r\n", "\n"), row])).toEqual([
        ["ow 3\nrow 4\nrow", 2], ["ow 3\nrow 4\nrow", 502], ["ow 3\nrow 4\nrow", 6002], ["stored 1005\nstored 1006", 505], ["stored 1005\nstored 1006", 5]]);
    });

    it("keeps its text to copy when its lines are gone, until it is let go", async () => {
      showTerminal();
      await PagerSteps.startAsync(runtime, pager, terminal, 6500);
      for (let page: number = 1; page <= 12; page++)
        await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
      terminal.select(0, 6001, 5);

      await PagerSteps.leaveBehindAsync(terminal, pager);
      const lost: readonly [boolean, boolean, string] = [terminal.hasSelection(), selection.isThere, selection.text];
      selection.forget();

      expect([lost, selection.isThere, selection.text]).toEqual([[false, true, "row 2"], false, String.empty]);
    });

    const inputs: readonly (readonly [string, () => void, boolean])[] = [
      ["typed text", () => pager.type("x"), false], ["a paste", () => pager.paste("x"), false], ["a terminal's report", () => pager.type("\u001b[1;1R"), true]
    ];
    it.each(inputs)("selects it again after %s while the lines are drawn only when the person didn't type", async (_name, send, expected) => {
      showTerminal();
      await PagerSteps.startAsync(runtime, pager, terminal, 1300);
      terminal.select(0, 2, 5);
      const restore = selection.restore.bind(selection);
      const during = vi.spyOn(selection, "restore").mockImplementationOnce((selected, shift) => {
        send();
        restore(selected, shift);
      });

      TerminalConnection.reattachAll();
      await vi.waitFor(() => expect(during).toHaveBeenCalled(), { timeout: SpecWait.milliseconds });

      expect(selection.isThere).toBe(expected);
    });

    it("keeps it when the terminal attaches again, and when the runtime's screen has another width", async () => {
      showTerminal();
      await PagerSteps.startAsync(runtime, pager, terminal, 1300);
      terminal.select(0, 2, 80 + 5);
      const before: string = terminal.getSelection();

      TerminalConnection.reattachAll();
      await vi.waitFor(() => expect(runtime.attachCount).toBe(2), { timeout: SpecWait.milliseconds });
      await PagerBuffer.parsedAsync(terminal);
      await PagerBuffer.parsedAsync(terminal);
      const attached: string = terminal.getSelection();
      runtime.size = new TerminalSize(60, 24);
      await PagerSteps.scrollToTopAsync(terminal, 530);

      expect([attached, terminal.getSelection(), terminal.cols]).toEqual([before, before, 60]);
    });

    it("loads no lines during a drag, but as it ends", async () => {
      const stop: () => void = selection.follow(showTerminal(), () => pager.scroll(terminal.buffer.active.viewportY));
      onTestFinished(stop);
      await PagerSteps.startAsync(runtime, pager, terminal, 1300);

      terminal.element?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      terminal.scrollToLine(0);
      await PagerBuffer.parsedAsync(terminal);
      const during: number = pageRequests().length;
      window.dispatchEvent(new MouseEvent("mouseup"));

      await vi.waitFor(() => expect(PagerBuffer.lines(terminal).length).toBe(530), drawn);
      expect(during).toBe(0);
    });

    const reads: readonly (readonly [string, boolean, () => void, readonly [string, string, number]])[] = [
      ["older lines above the live screen", false, () => terminal.scrollToLine(0), ["stored 6500", "row 30", 530]],
      ["older lines without the live screen", true, () => terminal.scrollToLine(0), ["stored 0", "stored 5999", 6000]],
      ["the live screen below the pages", true, () => terminal.scrollToLine(terminal.buffer.active.baseY), ["stored 1000", "row 30", 6030]]
    ];
    it.each(reads)("draws %s only once a drag that began while they were read has ended", async (_name, isBehind, scroll, expected) => {
      const stop: () => void = selection.follow(showTerminal(), () => undefined);
      onTestFinished(stop);
      await PagerSteps.startAsync(runtime, pager, terminal, 7000);
      if (isBehind) {
        for (let page: number = 1; page <= 12; page++)
          await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
        await PagerSteps.leaveBehindAsync(terminal, pager);
        terminal.scrollToLine(100);
        await PagerBuffer.parsedAsync(terminal);
      }
      const read = (): readonly [string | undefined, string | undefined, number] => [PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal).at(-1), PagerBuffer.lines(terminal).length];
      const before: ReturnType<typeof read> = read();
      const count: number = pageRequests().length;
      const wait = vi.spyOn(selection, "whileDraggedAsync");
      runtime.holdLines();
      scroll();
      await vi.waitFor(() => expect(pageRequests().length).toBe(count + 1), { timeout: SpecWait.milliseconds });

      terminal.element?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      runtime.releaseLines();
      await vi.waitFor(() => expect(wait).toHaveBeenCalled(), { timeout: SpecWait.milliseconds });
      await PagerBuffer.parsedAsync(terminal);
      const during: ReturnType<typeof read> = read();
      window.dispatchEvent(new MouseEvent("mouseup"));

      await vi.waitFor(() => expect(read()).toEqual(expected), drawn);
      expect(during).toEqual(before);
    });
  });

  it("says how many older lines were dropped once the scroll reaches the first stored line", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1700, new TerminalLineRange(1200, 1700, 1200));

    await PagerSteps.scrollToTopAsync(terminal, 531);

    expect(PagerBuffer.lines(terminal).slice(0, 2)).toEqual(["1,200 older lines were dropped", "stored 1200"]);
    expect(terminal.buffer.active.getLine(0)?.getCell(0)?.isDim()).not.toBe(0);
    expect(terminal.buffer.active.getLine(0)?.getCell(0)?.isItalic()).not.toBe(0);
    expect(Resources.formatDroppedLines(1)).toBe("1 older line was dropped");
  });

  it("loads the stored lines page by page when scrolled to the top, keeping the top line in place", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    expect(terminal.buffer.active.viewportY).toBe(6);

    await PagerSteps.scrollToTopAsync(terminal, 530);
    expect(PagerBuffer.lines(terminal).slice(0, 2)).toEqual(["stored 800", "stored 801"]);
    expect(terminal.buffer.active.viewportY).toBe(500);
    expect(terminal.buffer.active.getLine(0)?.getCell(0)?.getFgColor()).toBe(3);
    await PagerSteps.scrollToTopAsync(terminal, 1030);
    await PagerSteps.scrollToTopAsync(terminal, 1330);
    terminal.scrollToLine(0);
    await PagerBuffer.parsedAsync(terminal);

    expect(pageRequests()).toEqual([new PageRequest(800, 500), new PageRequest(300, 500), new PageRequest(0, 300)]);
    expect(PagerBuffer.lines(terminal).length).toBe(1330);
    expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal)[1299], PagerBuffer.lines(terminal)[1300], PagerBuffer.lines(terminal).at(-1)])
      .toEqual(["stored 0", "stored 1299", "row 1", "row 30"]);
  });

  it("forgets loaded lines below a raised start and keeps the rest", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    await PagerSteps.scrollToTopAsync(terminal, 530);
    await PagerSteps.scrollToTopAsync(terminal, 1030);
    runtime.stored = new TerminalLineRange(700, 1300);
    runtime.output("s1", 0, "!");

    await PagerSteps.scrollToTopAsync(terminal, 630);
    terminal.scrollToLine(0);
    await PagerBuffer.parsedAsync(terminal);

    expect(pageRequests()).toEqual([new PageRequest(800, 500), new PageRequest(300, 500)]);
    expect(PagerBuffer.lines(terminal)[0]).toBe("stored 700");
    expect(PagerBuffer.lines(terminal).length).toBe(630);
  });

  it("keeps the live screen below its pages up to its cap and the top line in place, then leaves the screen behind past it, with room in xterm for every page until a new screen shows alone", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 6500);
    for (let page: number = 1; page <= 12; page++)
      await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
    const underCap: PagedView<string[]> = new PagedView(terminal.buffer.active.viewportY, PagerBuffer.lines(terminal).slice(-30), terminal.options.scrollback ?? 0);

    await PagerSteps.leaveBehindAsync(terminal, pager);
    const pastCap: PagedView<string | undefined> = new PagedView(terminal.buffer.active.viewportY, PagerBuffer.lines(terminal).at(-1), terminal.options.scrollback ?? 0);
    terminal.input("ls\r");
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal).slice(-30)).toEqual(screenRows), drawn);

    const back: BufferRoom = new BufferRoom(PagerBuffer.lines(terminal).length, terminal.options.scrollback ?? 0);
    TerminalConnection.reattachAll();
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal)).toEqual(screenRows), drawn);

    expect(underCap).toEqual(new PagedView(500, screenRows, Resources.scrollback + 6000));
    expect(pastCap).toEqual(new PagedView(500, "stored 5999", Resources.scrollback + 6000));
    expect(back).toEqual(new BufferRoom(6030, Resources.scrollback + 6000));
    expect(terminal.options.scrollback).toBe(Resources.scrollback);
  });

  it("makes room in xterm for the rows its pages wrap to at its columns, wide characters taking two cells, so the top stays put past 10,000 spare rows", async () => {
    runtime.storedLines = Array.from({ length: 5500 }, (_t, index) => `stored ${index} ${"字".repeat(140)}\u{1F600}`)
      .map(t => new TerminalLine(t, false, [new TerminalTextRun(t.length, 3, -1, TerminalTextStyle.Bold)]));
    runtime.stored = new TerminalLineRange(0, 5500);
    const opening: Promise<void> = pager.connection.openAsync();
    pager.connection.setVisible(true);
    await opening;
    await PagerBuffer.parsedAsync(terminal);

    for (let page: number = 1; page <= 6; page++) {
      terminal.scrollToLine(0);
      await vi.waitFor(() => expect([terminal.buffer.active.getLine(0)?.translateToString(true).startsWith(`stored ${5500 - 500 * page} `),
        terminal.buffer.active.length >= 2000 * page + 30, terminal.buffer.active.viewportY])
        .toEqual([true, true, 2000]), drawn);
    }

    expect([PagerBuffer.lines(terminal)[0]?.startsWith("stored 2500 "), PagerBuffer.lines(terminal).length, terminal.buffer.active.viewportY, terminal.options.scrollback])
      .toEqual([true, 12_030, 2000, Resources.scrollback + 12_000]);
  });

  it("leaves the screen behind beyond twelve pages, holds new output, and brings the screen back when scrolled down", async () => {
    await leaveScreenAsync();

    expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal).at(-1)]).toEqual(["stored 0", "stored 5999"]);
    runtime.output("s1", 0, "ignored\r\n");
    await PagerBuffer.parsedAsync(terminal);
    expect(PagerBuffer.lines(terminal).length).toBe(6000);
    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: 9 }), { timeout: SpecWait.milliseconds });

    runtime.offset = 9;
    terminal.scrollToLine(terminal.buffer.active.baseY);
    const read: string = PagerBuffer.top(terminal);
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal).length).toBe(6030), drawn);

    expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal)[5999], PagerBuffer.lines(terminal)[6000], PagerBuffer.lines(terminal).at(-1)])
      .toEqual(["stored 500", "stored 6499", "row 1", "row 30"]);
    expect([read, PagerBuffer.top(terminal), terminal.buffer.active.viewportY]).toEqual(["stored 5977", read, 5477]);
    runtime.output("s1", 9, "\r\ndrawn");
    await PagerBuffer.parsedAsync(terminal);
    expect(PagerBuffer.lines(terminal).at(-1)).toBe("drawn");
  });

  it("goes to the bottom of the live screen when the person types while older lines load", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    runtime.holdAttaches();
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(runtime.attachCount).toBe(2), drawn);

    terminal.input("x");
    runtime.releaseAttaches();
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal).length).toBe(530), drawn);
    await PagerBuffer.parsedAsync(terminal);

    expect([terminal.buffer.active.viewportY, pager.isLive]).toEqual([terminal.buffer.active.baseY, true]);
    await PagerSteps.scrollToTopAsync(terminal, 1030);
    expect(PagerBuffer.top(terminal)).toBe("stored 800");
  });

  it.each(["\u001b[I", "\u001b[O", "\u001b[<35;10;5M", "\u001b[M !!", "\u001b[5;1R", "\u001b[0n", "\u001b[8;24;80t", "\u001b[?1;2c", "\u001b[>0;276;0c", "\u001b[?2004;1$y",
    "\u001b]11;rgb:0000/0000/0000\u001b\\", "\u001bP1$r0m\u001b\\"])("keeps the line that is read when the terminal sends %j by itself while older lines load", async report => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    runtime.holdAttaches();
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(runtime.attachCount).toBe(2), drawn);

    pager.type(report);
    runtime.releaseAttaches();
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal).length).toBe(530), drawn);
    await PagerBuffer.parsedAsync(terminal);

    expect(terminal.buffer.active.viewportY).toBe(500);
    expect(runtime.context.sent(TerminalNames.inputMethod)).toEqual([{ sessionId: "s1", data: report }]);
  });

  it.each(["\u001b[1;2R", "\u001bP", "\u001b]", "\u001b[A", "\u001b"])("takes the key %j for typing", async key => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    runtime.holdAttaches();
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(runtime.attachCount).toBe(2), drawn);

    pager.type(key);
    runtime.releaseAttaches();
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal).length).toBe(530), drawn);
    await PagerBuffer.parsedAsync(terminal);

    expect(terminal.buffer.active.viewportY).toBe(terminal.buffer.active.baseY);
  });

  it("keeps the live screen when the person types while the page that would leave it behind is read", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 6500);
    for (let page: number = 1; page <= 12; page++)
      await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
    runtime.holdLines();
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pageRequests().at(-1)).toEqual(new PageRequest(0, 500)), drawn);

    terminal.input("x");
    runtime.releaseLines();
    await PagerBuffer.parsedAsync(terminal);
    await PagerBuffer.parsedAsync(terminal);

    expect([PagerBuffer.lines(terminal).length, terminal.buffer.active.viewportY, pager.isLive, runtime.attachCount]).toEqual([6030, terminal.buffer.active.baseY, true, 14]);
  });

  it("comes back to the live screen when the person types while the pages are drawn without it", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 6500);
    for (let page: number = 1; page <= 12; page++)
      await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
    const reset: () => void = terminal.reset.bind(terminal);
    let resets: number = 0;
    vi.spyOn(terminal, "reset").mockImplementation(() => {
      reset();
      resets++;
      // The first one is for the live screen, drawn below the pages once more.
      if (resets === 2)
        terminal.input("x");
    });

    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(runtime.attachCount).toBe(15), drawn);
    await vi.waitFor(() => expect([PagerBuffer.lines(terminal).slice(-30), pager.isLive]).toEqual([screenRows, true]), drawn);
    await PagerBuffer.parsedAsync(terminal);

    expect(terminal.buffer.active.viewportY).toBe(terminal.buffer.active.baseY);
    expect(runtime.context.sent(TerminalNames.inputMethod)).toEqual([{ sessionId: "s1", data: "x" }]);
  });

  it("comes back to a fresh screen at the bottom when the person types while the screen is left behind", async () => {
    await leaveScreenAsync();

    terminal.input("ls\r");
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal).slice(-30)).toEqual(screenRows), drawn);

    expect(runtime.context.sent(TerminalNames.inputMethod)).toEqual([{ sessionId: "s1", data: "ls\r" }]);
    expect(terminal.buffer.active.viewportY).toBe(terminal.buffer.active.baseY);
    expect(terminal.buffer.active.baseY).toBeGreaterThan(0);
  });

  it.each([true, false])("shows a fresh screen when a stalled draw ends at the bottom, first draw %s", async first => {
    const draw = pager.drawAsync.bind(pager);
    vi.spyOn(pager, "drawAsync").mockImplementation(async (attachment, isRecovering, missed) => {
      await draw(attachment, isRecovering, missed);
      if (runtime.attachCount === (first ? 1 : 2)) {
        terminal.scrollToLine(terminal.buffer.active.baseY);
        runtime.snapshot = "fresh screen";
        runtime.detach("s1", "p1");
      }
    });
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    if (!first)
      terminal.scrollToLine(0);
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal)).toEqual(["fresh screen"]), drawn);
    expect(pager.isLive).toBe(true);
  });

  it.each([1300, 1400])("keeps the top stored line after a stall loading history with %i lines at recovery", async count => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    await PagerSteps.scrollToTopAsync(terminal, 530);
    runtime.holdLines();
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pageRequests().at(-1)).toEqual(new PageRequest(300, 500)), drawn);
    runtime.detach("s1", "p1");
    PagerSteps.store(runtime, count);
    runtime.releaseLines();
    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.visibilityMethod)).toHaveLength(3), drawn);
    await PagerBuffer.parsedAsync(terminal);

    expect(runtime.attachCount).toBe(4);
    expect(PagerBuffer.lines(terminal)[terminal.buffer.active.viewportY]).toBe("stored 800");
    expect(pageRequests()).toHaveLength(2);
    runtime.output("s1", 0, "later");
    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: 5 }), drawn);
    expect(PagerBuffer.lines(terminal)[terminal.buffer.active.viewportY]).toBe("stored 800");
    runtime.offset = 5;
    runtime.snapshot = "fresh screen";
    terminal.scrollToLine(terminal.buffer.active.baseY);
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal)).toContain("fresh screen"), drawn);
    expect(pager.isLive).toBe(true);
  });

  it("writes output that arrives while a page loads once, below the new screen", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    runtime.holdLines();

    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pageRequests()).toEqual([new PageRequest(800, 500)]), { timeout: SpecWait.milliseconds });
    runtime.output("s1", 0, "\r\nwhile loading");
    runtime.releaseLines();
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal).length).toBe(531), drawn);

    expect([PagerBuffer.lines(terminal)[499], PagerBuffer.lines(terminal)[500], PagerBuffer.lines(terminal)[529], PagerBuffer.lines(terminal)[530]])
      .toEqual(["stored 1299", "row 1", "row 30", "while loading"]);
  });

  it("draws the next attach after one whose drawing failed", async () => {
    PagerSteps.store(runtime, 0);
    const failure: Error = new Error("reset failed");
    resetFailure = failure;
    const opening: Promise<void> = pager.connection.openAsync();
    pager.connection.setVisible(true);
    await opening;
    expect(runtime.context.logs).toEqual([Resources.formatDrawFailed(failure)]);

    TerminalConnection.reattachAll();

    await vi.waitFor(() => expect(PagerBuffer.lines(terminal)).toEqual(screenRows), drawn);
    expect(runtime.attachCount).toBe(2);
  });

  it("loads no page when it attaches again, though the terminal's reset scrolls to its top", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);

    TerminalConnection.reattachAll();
    await vi.waitFor(() => expect(runtime.attachCount).toBe(2), { timeout: SpecWait.milliseconds });
    await PagerBuffer.parsedAsync(terminal);
    await PagerBuffer.parsedAsync(terminal);

    expect([pageRequests(), PagerBuffer.lines(terminal)]).toEqual([[], screenRows]);
  });

  it("sends every key typed while a page loads", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    runtime.holdLines();

    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pageRequests()).toEqual([new PageRequest(800, 500)]), { timeout: SpecWait.milliseconds });
    terminal.input("l");
    terminal.input("s");
    terminal.input("\r");
    runtime.releaseLines();
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal).length).toBe(530), drawn);

    expect(runtime.context.sent(TerminalNames.inputMethod)).toEqual(["l", "s", "\r"].map(t => ({ sessionId: "s1", data: t })));
  });

  it("draws the screen of an attach that came while a page loaded last, as when the runtime restarts and the page fails", async () => {
    const newRows: string[] = screenRows.map(t => `new ${t}`);
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    runtime.holdLines();

    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pageRequests()).toEqual([new PageRequest(800, 500)]), { timeout: SpecWait.milliseconds });
    runtime.snapshot = newRows.join("\r\n");
    TerminalConnection.reattachAll();
    await vi.waitFor(() => expect(runtime.attachCount).toBe(3), { timeout: SpecWait.milliseconds });
    await PagerBuffer.parsedAsync(terminal);
    runtime.linesFailure = new Error("restarted");
    runtime.releaseLines();
    await vi.waitFor(() => expect(runtime.context.logs).toEqual(["Paging the terminal's stored lines failed: restarted"]), { timeout: SpecWait.milliseconds });

    await vi.waitFor(() => expect(PagerBuffer.lines(terminal)).toEqual(newRows), drawn);
  });

  it("draws the new screen under the dropped lines' note when the runtime dropped the rest of its stored lines meanwhile", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    runtime.stored = new TerminalLineRange(1300, 1300, 1300);

    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal)).toEqual(["1,300 older lines were dropped", ...screenRows]), drawn);

    terminal.scrollToLine(0);
    await PagerBuffer.parsedAsync(terminal);
    expect([pageRequests(), runtime.attachCount]).toEqual([[], 2]);
  });

  it("ignores scrolling before its first screen", async () => {
    PagerSteps.store(runtime, 1300);
    runtime.holdAttaches();
    const opening: Promise<void> = pager.connection.openAsync();
    pager.connection.setVisible(true);
    terminal.write(screenRows.join("\r\n"));
    await PagerBuffer.parsedAsync(terminal);

    terminal.scrollToLine(0);
    runtime.releaseAttaches();
    await opening;

    expect(pageRequests()).toEqual([]);
  });

  it("catches up the lines stored since its screen, then pages above them", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    PagerSteps.store(runtime, 1400);

    await PagerSteps.scrollToTopAsync(terminal, 630);

    expect(pageRequests()).toEqual([new PageRequest(1300, 100), new PageRequest(800, 500)]);
    expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal)[599], PagerBuffer.lines(terminal)[600]]).toEqual(["stored 800", "stored 1399", "row 1"]);
    expect(PagerBuffer.top(terminal)).toBe("row 1");
  });

  it.each([["a few lines", 100, 1300, 0, 800], ["more than a page of them", 700, 1300, 0, 800], ["many pages of them", 7000, 1300, 0, 800],
    ["more lines than it keeps, with none stored before", 10_100, 0, 0, 0], ["more lines than it keeps, whose first ones the runtime dropped", 10_100, 0, 200, 200],
    ["twice as many lines as it keeps", 20_000, 0, 0, 9500]])(
    "shows older lines and keeps its place when scrolled to the top after %s were printed since its screen", async (_name, printed, stored, dropped, oldest) => {
      const lines: readonly string[] = Array.from({ length: stored + screenRows.length + printed }, (_t, index) => `line ${index}`);
      const toLine = (text: string): TerminalLine => new TerminalLine(text, false, [new TerminalTextRun(text.length, -1, -1, 0)]);
      const store = (count: number): void => {
        runtime.storedLines = lines.slice(0, count).map(toLine);
        runtime.stored = new TerminalLineRange(0, count);
        runtime.snapshot = lines.slice(count, count + screenRows.length).join("\r\n");
      };
      endPager();
      createPager(Resources.storedPages);
      store(stored);
      const opening: Promise<void> = pager.connection.openAsync();
      pager.connection.setVisible(true);
      await opening;
      await PagerBuffer.parsedAsync(terminal);
      pager.write(`\r\n${lines.slice(stored + screenRows.length).join("\r\n")}`, () => undefined);
      await PagerBuffer.parsedAsync(terminal);
      store(stored + printed);
      runtime.stored = new TerminalLineRange(dropped, stored + printed, dropped);
      pager.follow(runtime.stored);

      terminal.scrollToLine(0);
      const before: string = PagerBuffer.top(terminal);
      await vi.waitFor(() => {
        const shown: readonly string[] = PagerBuffer.lines(terminal).filter(t => !t.endsWith("were dropped"));
        const first: number = lines.indexOf(shown[0] ?? String.empty);
        expect(shown).toEqual(lines.slice(first, first + shown.length));
        expect(first).toBe(oldest);
        expect(pager.isLive).toBe(true);
        expect(PagerBuffer.top(terminal)).toBe(dropped > 0 ? "200 older lines were dropped" : before);
      }, drawn);
    });

  it("starts from the newest page when far more lines were stored since its screen than it keeps", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    PagerSteps.store(runtime, 8000);

    await PagerSteps.scrollToTopAsync(terminal, 530);

    expect(pageRequests()).toEqual([new PageRequest(7500, 500)]);
    expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal)[499], PagerBuffer.lines(terminal)[500]])
      .toEqual(["stored 7500", "stored 7999", "row 1"]);
  });

  it("stops at a start the runtime raised while it caught up", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    PagerSteps.store(runtime, 1400, new TerminalLineRange(1300, 1400, 1300));

    await PagerSteps.scrollToTopAsync(terminal, 131);

    expect(pageRequests()).toEqual([new PageRequest(1300, 100)]);
    expect(PagerBuffer.lines(terminal).slice(0, 3)).toEqual(["1,300 older lines were dropped", "stored 1300", "stored 1301"]);
  });

  it("shows only the new screen when the runtime cleared its stored lines during a load", async () => {
    const newRows: string[] = screenRows.map(t => `new ${t}`);
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    PagerSteps.store(runtime, 1400);
    runtime.snapshot = newRows.join("\r\n");
    runtime.holdLines();

    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pageRequests()).toEqual([new PageRequest(1300, 100)]), { timeout: SpecWait.milliseconds });
    runtime.stored = new TerminalLineRange(1400, 1400);
    runtime.releaseLines();
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal)).toEqual(newRows), drawn);

    expect([pageRequests(), runtime.attachCount]).toEqual([[new PageRequest(1300, 100)], 2]);
  });

  it("draws the terminal anew once asked to, also after the load that runs then, and nothing before its first screen", async () => {
    const newRows: string[] = screenRows.map(t => `new ${t}`);
    pager.redraw();
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    const atStart: number = runtime.attachCount;

    runtime.snapshot = "cleared";
    runtime.stored = new TerminalLineRange(1300, 1300);
    pager.redraw();
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal)).toEqual(["cleared"]), drawn);
    const atOnce: number = runtime.attachCount;
    runtime.holdAttaches();
    pager.redraw();
    await vi.waitFor(() => expect(runtime.attachCount).toBe(3), { timeout: SpecWait.milliseconds });
    pager.redraw();
    runtime.releaseAttaches();
    await vi.waitFor(() => expect(runtime.attachCount).toBe(4), { timeout: SpecWait.milliseconds });
    runtime.snapshot = newRows.join("\r\n");
    pager.redraw();

    await vi.waitFor(() => expect(PagerBuffer.lines(terminal)).toEqual(newRows), drawn);
    expect([atStart, atOnce, pager.isLive]).toEqual([1, 2, true]);
  });

  it("joins a line that wraps across two pages", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    runtime.storedLines[800] = new TerminalLine("stored 800", true, [new TerminalTextRun(10, -1, -1, 0)]);

    await PagerSteps.scrollToTopAsync(terminal, 530);
    await PagerSteps.scrollToTopAsync(terminal, 1029);

    expect(PagerBuffer.lines(terminal).slice(498, 501)).toEqual(["stored 798", "stored 799stored 800", "stored 801"]);
  });

  it("keeps paging up while the screen is left behind, and stays put when scrolled between its ends", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 7000);
    for (let page: number = 1; page <= 12; page++)
      await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
    await PagerSteps.leaveBehindAsync(terminal, pager);
    expect(PagerBuffer.lines(terminal)[0]).toBe("stored 500");

    terminal.scrollToLine(100);
    await PagerBuffer.parsedAsync(terminal);
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal).at(-1), PagerBuffer.lines(terminal).length])
      .toEqual(["stored 0", "stored 5999", 6000]), drawn);

    expect(runtime.attachCount).toBe(14);
    expect(pageRequests().slice(-2)).toEqual([new PageRequest(500, 500), new PageRequest(0, 500)]);
  });

  it("pages down while the screen is left behind and newer pages remain, then brings the screen back", async () => {
    await leaveScreenAsync();
    PagerSteps.store(runtime, 7100);
    runtime.output("s1", 0, "x");

    terminal.scrollToLine(terminal.buffer.active.baseY);
    await vi.waitFor(() => expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal).at(-1), PagerBuffer.lines(terminal).length])
      .toEqual(["stored 500", "stored 6499", 6000]), drawn);
    expect(runtime.attachCount).toBe(14);
    terminal.scrollToLine(terminal.buffer.active.baseY);
    await vi.waitFor(() => expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal).at(-1)]).toEqual(["stored 1000", "stored 6999"]), drawn);
    terminal.scrollToLine(terminal.buffer.active.baseY);
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal).length).toBe(5630), drawn);

    expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal)[5599], PagerBuffer.lines(terminal)[5600], runtime.attachCount])
      .toEqual(["stored 1500", "stored 7099", "row 1", 15]);
  });

  it("stays behind when more lines were stored before the screen came, and comes back after reading them", async () => {
    await leaveScreenAsync();
    runtime.holdAttaches();

    terminal.scrollToLine(terminal.buffer.active.baseY);
    await vi.waitFor(() => expect(runtime.attachCount).toBe(15), { timeout: SpecWait.milliseconds });
    PagerSteps.store(runtime, 6600);
    runtime.releaseAttaches();
    await vi.waitFor(() => expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal).at(-1), PagerBuffer.lines(terminal).length])
      .toEqual(["stored 500", "stored 6499", 6000]), drawn);
    terminal.scrollToLine(terminal.buffer.active.baseY);
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal).length).toBe(5630), drawn);

    expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal)[5599], PagerBuffer.lines(terminal)[5600]])
      .toEqual(["stored 1000", "stored 6599", "row 1"]);
  });

  it("comes back to the screen when the runtime dropped the pages below while the screen was left behind", async () => {
    await leaveScreenAsync();
    runtime.stored = new TerminalLineRange(6600, 6600, 6600);

    terminal.scrollToLine(terminal.buffer.active.baseY);
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal)).toEqual(["6,600 older lines were dropped", ...screenRows]), drawn);

    expect(pageRequests().at(-1)).toEqual(new PageRequest(6000, 500));
  });

  it("comes back to the screen when scrolled down after the runtime cleared its stored lines while the screen was left behind", async () => {
    await leaveScreenAsync();
    runtime.stored = new TerminalLineRange(6500, 6500);
    runtime.output("s1", 0, "x");
    const reads: number = pageRequests().length;

    terminal.scrollToLine(terminal.buffer.active.baseY);
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal)).toEqual(screenRows), drawn);

    expect([pageRequests().length, runtime.attachCount]).toEqual([reads, 15]);
  });

  it("stays as it is when the page above comes back empty while the screen is left behind", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 7000);
    for (let page: number = 1; page <= 12; page++)
      await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
    await PagerSteps.leaveBehindAsync(terminal, pager);
    runtime.stored = new TerminalLineRange(1000, 7000, 1000);

    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pageRequests().at(-1)).toEqual(new PageRequest(0, 500)), { timeout: SpecWait.milliseconds });
    await PagerBuffer.parsedAsync(terminal);

    expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal).at(-1), PagerBuffer.lines(terminal).length, runtime.attachCount])
      .toEqual(["stored 500", "stored 6499", 6000, 14]);
  });

  it("waits for the page it loads when typed into, then comes back at the bottom", async () => {
    await leaveScreenAsync();
    runtime.holdLines();

    terminal.scrollToLine(terminal.buffer.active.baseY);
    await vi.waitFor(() => expect(pageRequests().at(-1)).toEqual(new PageRequest(6000, 500)), { timeout: SpecWait.milliseconds });
    terminal.input("x");
    runtime.releaseLines();
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal).length).toBe(6030), drawn);
    await PagerBuffer.parsedAsync(terminal);

    expect(terminal.buffer.active.viewportY).toBe(terminal.buffer.active.baseY);
    expect([runtime.attachCount, runtime.context.sent(TerminalNames.inputMethod)]).toEqual([15, [{ sessionId: "s1", data: "x" }]]);
  });

  it("keeps the program's key modes but not its mouse or focus reports while the screen is left behind", async () => {
    runtime.snapshot = `${screenRows.join("\r\n")}\u001b[?1h\u001b[?66h\u001b[?1000h\u001b[?1004h\u001b[?2004h`;

    await leaveScreenAsync();

    const modes: IModes = terminal.modes;
    expect([modes.applicationCursorKeysMode, modes.applicationKeypadMode, modes.sendFocusMode, modes.bracketedPasteMode, modes.mouseTrackingMode])
      .toEqual([true, true, false, true, "none"]);
  });

  it("sends a paste made while the screen is left behind bracketed when the program asked for it", async () => {
    runtime.snapshot = `${screenRows.join("\r\n")}\u001b[?2004h`;
    await leaveScreenAsync();
    const host: HTMLElement = document.body.appendChild(document.createElement("div"));
    onTestFinished(() => host.remove());
    terminal.open(host);

    pager.paste("echo a\necho b");

    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.inputMethod)).toEqual([{ sessionId: "s1", data: "\u001b[200~echo a\recho b\u001b[201~" }]),
      { timeout: SpecWait.milliseconds });
  });

  it("brings the screen back before sending a paste made while it is left behind, so the paste follows bracketed paste turned on meanwhile, with the keys after it", async () => {
    await leaveScreenAsync();
    runtime.snapshot = `${screenRows.join("\r\n")}\u001b[?2004h`;
    const host: HTMLElement = document.body.appendChild(document.createElement("div"));
    onTestFinished(() => host.remove());
    terminal.open(host);

    pager.paste("echo a\necho b");
    terminal.input("x");
    pager.paste("y");

    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.inputMethod)).toEqual([{ sessionId: "s1", data: "\u001b[200~echo a\recho b\u001b[201~" },
      { sessionId: "s1", data: "x" }, { sessionId: "s1", data: "\u001b[200~y\u001b[201~" }]), { timeout: SpecWait.milliseconds });
    expect(PagerBuffer.lines(terminal).slice(-30)).toEqual(screenRows);
  });

  it("sends a paste made while the screen is left behind unbracketed when the program turned bracketed paste off meanwhile", async () => {
    runtime.snapshot = `${screenRows.join("\r\n")}\u001b[?2004h`;
    await leaveScreenAsync();
    runtime.snapshot = `${screenRows.join("\r\n")}\u001b[?2004l`;
    const host: HTMLElement = document.body.appendChild(document.createElement("div"));
    onTestFinished(() => host.remove());
    terminal.open(host);

    pager.paste("echo a\necho b");

    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.inputMethod)).toEqual([{ sessionId: "s1", data: "echo a\recho b" }]),
      { timeout: SpecWait.milliseconds });
    expect(PagerBuffer.lines(terminal).slice(-30)).toEqual(screenRows);
  });

  it("brings the screen back for a paste made while a page loads behind it, once the page is in", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 7000);
    for (let page: number = 1; page <= 12; page++)
      await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
    await PagerSteps.leaveBehindAsync(terminal, pager);
    runtime.snapshot = `${screenRows.join("\r\n")}\u001b[?2004h`;
    const host: HTMLElement = document.body.appendChild(document.createElement("div"));
    onTestFinished(() => host.remove());
    runtime.holdLines();
    terminal.open(host);

    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pageRequests().at(-1)).toEqual(new PageRequest(0, 500)), { timeout: SpecWait.milliseconds });
    pager.paste("echo a");
    runtime.releaseLines();

    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.inputMethod)).toEqual([{ sessionId: "s1", data: "\u001b[200~echo a\u001b[201~" }]),
      { timeout: SpecWait.milliseconds });
    expect(PagerBuffer.lines(terminal).slice(-30)).toEqual(screenRows);
  });

  it("sends a paste made while the screen is left behind with the modes it kept when the screen can't come back", async () => {
    runtime.snapshot = `${screenRows.join("\r\n")}\u001b[?2004h`;
    await leaveScreenAsync();
    runtime.attachFailure = new Error("refused");
    const host: HTMLElement = document.body.appendChild(document.createElement("div"));
    onTestFinished(() => host.remove());
    terminal.open(host);

    pager.paste("echo a");

    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.inputMethod)).toEqual([{ sessionId: "s1", data: "\u001b[200~echo a\u001b[201~" }]),
      { timeout: SpecWait.milliseconds });
    expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal).length]).toEqual(["stored 0", 6000]);
  });

  it("sends a key typed while the screen is left behind and keeps its pages when the screen can't come back", async () => {
    await leaveScreenAsync();
    runtime.linesFailure = new Error("unreadable");
    terminal.scrollToLine(terminal.buffer.active.baseY);
    await vi.waitFor(() => expect(runtime.context.logs).toEqual(["Paging the terminal's stored lines failed: unreadable"]), { timeout: SpecWait.milliseconds });
    runtime.attachFailure = new Error("refused");

    terminal.input("x");

    await vi.waitFor(() => expect(runtime.context.logs.at(-1)).toBe("terminal.attach failed: refused"), { timeout: SpecWait.milliseconds });
    await PagerBuffer.parsedAsync(terminal);
    expect(runtime.context.sent(TerminalNames.inputMethod)).toEqual([{ sessionId: "s1", data: "x" }]);
    expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal).length]).toEqual(["stored 0", 6000]);
  });

  it("shows the live screen when a page can't be read", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    runtime.linesFailure = new Error("unreadable");

    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(runtime.context.logs).toEqual(["Paging the terminal's stored lines failed: unreadable"]), { timeout: SpecWait.milliseconds });
    await PagerBuffer.parsedAsync(terminal);
    expect(PagerBuffer.lines(terminal)).toEqual(screenRows);
    runtime.output("s1", 0, "\r\nstill live");
    await PagerBuffer.parsedAsync(terminal);
    expect(PagerBuffer.lines(terminal).at(-1)).toBe("still live");
  });

  it("keeps its pages when it can't read further while the screen is left behind, and comes back when typed into", async () => {
    await leaveScreenAsync();
    runtime.linesFailure = new Error("unreadable");

    terminal.scrollToLine(terminal.buffer.active.baseY);
    await vi.waitFor(() => expect(runtime.context.logs).toEqual(["Paging the terminal's stored lines failed: unreadable"]), { timeout: SpecWait.milliseconds });
    expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal).at(-1), PagerBuffer.lines(terminal).length]).toEqual(["stored 0", "stored 5999", 6000]);

    terminal.input("x");
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal)).toEqual(screenRows), drawn);
  });

  /** A program that numbers its lines, each one or two rows of 80 columns; the runtime's screen always holds the last 30 rows. */
  class NumberedOutput {
    public readonly lines: string[] = [];
    /** How many rows the runtime's screen holds. */
    public screenRows: number = 30;
    private readonly rows: TerminalLine[] = [];
    private readonly length: number;
    private readonly ending: string;

    public constructor(length: number = 0, ending: string = String.empty) {
      this.length = length;
      this.ending = ending;
      runtime.snapshot = String.empty;
    }

    public async startAsync(count: number, screen: string = String.empty): Promise<void> {
      this.add(count);
      this.store();
      runtime.snapshot += screen;
      const opening: Promise<void> = pager.connection.openAsync();
      pager.connection.setVisible(true);
      await opening;
      await PagerBuffer.parsedAsync(terminal);
    }

    public print(count: number, before: string = String.empty): void {
      this.send(`${before}\r\n${this.add(count).join("\r\n")}`);
    }

    /** Prints a line of a single row, after which the runtime's screen starts within a line of two. */
    public printShort(): void {
      this.send(`\r\n${this.add(1, 0).join(String.empty)}`);
    }

    public printLong(length: number): void {
      this.send(`\r\n${this.add(1, length).join(String.empty)}`);
    }

    /** Prints two empty lines. */
    public printEmpty(): void {
      this.lines.push(String.empty, String.empty);
      this.rows.push(new TerminalLine(String.empty, false, []), new TerminalLine(String.empty, false, []));
      this.send("\r\n\r\n");
    }

    /** The line that starts in the stored ones and goes on into the runtime's screen. */
    public get split(): string {
      const last: TerminalLine | undefined = runtime.storedLines[runtime.stored.end - 1];
      const next: TerminalLine | undefined = runtime.storedLines[runtime.stored.end];
      expect(next?.isWrapped).toBe(true);
      return `${last?.text}${next?.text}`;
    }

    public send(data: string): void {
      this.store();
      const offset: number = runtime.offset;
      runtime.offset += data.length;
      runtime.output("s1", offset, data);
    }

    public drop(start: number): void {
      runtime.stored = new TerminalLineRange(start, runtime.stored.end, start);
    }

    /** The numbers of the lines the terminal holds, each in one piece, or what stands there instead. */
    public shown(): readonly (number | string)[] {
      const buffer: IBuffer = terminal.buffer.active;
      const texts: string[] = [];
      for (let row: number = 0; row < buffer.length; row++) {
        const text: string = buffer.getLine(row)?.translateToString(true) ?? String.empty;
        if (buffer.getLine(row)?.isWrapped === true)
          texts.push(`${texts.pop() ?? String.empty}${text}`);
        else if (!text.endsWith("were dropped"))
          texts.push(text);
      }
      return texts.map(t => this.lines[Number.parseInt(t, 10)] === t ? Number.parseInt(t, 10) : t);
    }

    /** That the terminal holds every line from its first one to the last printed, live. */
    public expectWhole(): number {
      const shown: readonly (number | string)[] = this.shown();
      const first: number = this.lines.length - shown.length;
      expect(shown).toEqual(Array.from({ length: shown.length }, (_t, index) => first + index));
      expect(pager.isLive).toBe(true);
      return first;
    }

    private add(count: number, length: number = this.length): readonly string[] {
      const added: readonly string[] = Array.from({ length: count }, (_t, index) => `${this.lines.length + index}`.padEnd(length, `.${this.lines.length + index}`) + this.ending);
      this.lines.push(...added);
      for (const text of added)
        for (let start: number = 0; start < text.length; start += 80)
          this.rows.push(new TerminalLine(text.slice(start, start + 80), start > 0, [new TerminalTextRun(Math.min(80, text.length - start), -1, -1, 0)]));
      return added;
    }

    private store(): void {
      const end: number = Math.max(0, this.rows.length - this.screenRows);
      runtime.storedLines = this.rows;
      runtime.stored = new TerminalLineRange(runtime.stored.start, end, runtime.stored.dropped);
      runtime.snapshot = this.rows.slice(end).map((t, index) => (index > 0 && !t.isWrapped ? "\r\n" : String.empty) + t.text).join(String.empty);
    }
  }

  const attachesAsync = (count: number): Promise<void> => vi.waitFor(() => expect(runtime.attachCount).toBe(count), drawn);
  const settledAsync = async (): Promise<void> => {
    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.visibilityMethod)).toHaveLength(runtime.attachCount), drawn);
    await PagerBuffer.parsedAsync(terminal);
  };

  it.each([[2000, 1000, 1], [2000, 1000, 700], [30, 10_100, 1], [30, 10_100, 1200]])(
    "keeps the line that is read at the top, and every line below it, when %i lines were there, %i were printed and %i more come before the new screen", async (count, printed, late) => {
      const output: NumberedOutput = new NumberedOutput();
      await output.startAsync(count);
      output.print(printed);
      await PagerBuffer.parsedAsync(terminal);
      runtime.holdAttaches();
      terminal.scrollToLine(0);
      const read: string = PagerBuffer.top(terminal);
      await attachesAsync(2);

      output.print(late);
      runtime.releaseAttaches();
      await settledAsync();

      output.expectWhole();
      expect(PagerBuffer.top(terminal)).toBe(read);
    });

  it.each([["the attach", false, 700], ["the attach", false, null], ["the read of the lines", true, 700], ["the read of the lines", true, null]] as const)(
    "stays where the person scrolled while %s was outstanding (lines held: %s, row: %s)", async (_name, isLines, row) => {
      const output: NumberedOutput = new NumberedOutput();
      await output.startAsync(2000);
      output.print(1000);
      await PagerBuffer.parsedAsync(terminal);
      if (isLines)
        runtime.holdLines();
      else
        runtime.holdAttaches();
      terminal.scrollToLine(0);
      if (isLines)
        await vi.waitFor(() => expect(pageRequests()).toHaveLength(1), drawn);
      else
        await attachesAsync(2);

      terminal.scrollToLine(row ?? terminal.buffer.active.baseY);
      const read: string = PagerBuffer.top(terminal);
      runtime.releaseAttaches();
      runtime.releaseLines();
      await settledAsync();

      expect(output.expectWhole()).toBeLessThan(1970);
      expect([PagerBuffer.top(terminal), terminal.buffer.active.viewportY === terminal.buffer.active.baseY]).toEqual([read, Object.isNull(row)]);
    });

  it("finds the older lines of a terminal that was first drawn under a full-screen program, and none for a scroll in that program", async () => {
    const output: NumberedOutput = new NumberedOutput();
    await output.startAsync(30, "\u001b[?1049h\u001b[Hfull screen");
    pager.scroll(0);
    await PagerBuffer.parsedAsync(terminal);
    expect([runtime.attachCount, pageRequests()]).toEqual([1, []]);

    output.print(10_100, "\u001b[?1049l");
    await PagerBuffer.parsedAsync(terminal);
    terminal.scrollToLine(0);
    const read: string = PagerBuffer.top(terminal);
    await attachesAsync(2);
    await settledAsync();

    // Twenty pages reach the line that is read, 6 below their first one, and the room is for twelve, so no more is loaded.
    expect([read, output.expectWhole()]).toEqual(["106", 100]);
    expect(PagerBuffer.top(terminal)).toBe(read);
  });

  it("pages no lines in while a full-screen program shows over ones that were stored", async () => {
    const output: NumberedOutput = new NumberedOutput();
    await output.startAsync(2000);

    runtime.output("s1", 0, "\u001b[?1049h\u001b[Hfull screen");
    await PagerBuffer.parsedAsync(terminal);
    pager.scroll(0);
    await PagerBuffer.parsedAsync(terminal);

    expect([runtime.attachCount, pageRequests()]).toEqual([1, []]);
  });

  it.each([[200, "before the scroll", 6000], [200, "during the attach", 6000], [40, "before the scroll", 3000], [40, "during the attach", 3000], [200, "before the scroll", 1000]] as const)(
    "keeps the line that is read when its lines wrap anew at %i columns, resized %s, with %i lines printed", async (columns, when, printed) => {
      const output: NumberedOutput = new NumberedOutput(150);
      await output.startAsync(100);
      output.print(printed);
      await PagerBuffer.parsedAsync(terminal);
      const resize = (): void => {
        runtime.size = new TerminalSize(columns, 24);
        terminal.resize(columns, 24);
      };
      if (when === "before the scroll")
        resize();
      runtime.holdAttaches();
      terminal.scrollToLine(0);
      await attachesAsync(2);
      if (when === "during the attach")
        resize();
      terminal.scrollToLine(columns / 10);
      const read: string = PagerBuffer.top(terminal);
      runtime.releaseAttaches();
      await settledAsync();

      output.expectWhole();
      expect(PagerBuffer.top(terminal)).toBe(read);
    });

  it("keeps the line that is read when a line that now takes one row goes on from the stored lines into the screen", async () => {
    const output: NumberedOutput = new NumberedOutput(150);
    await output.startAsync(100);
    output.print(1000);
    output.printShort();
    await PagerBuffer.parsedAsync(terminal);
    runtime.size = new TerminalSize(200, 24);
    terminal.resize(200, 24);
    terminal.scrollToLine(0);
    const read: string = PagerBuffer.top(terminal);
    await attachesAsync(2);
    await settledAsync();

    expect([PagerBuffer.top(terminal), pager.isLive]).toEqual([read, true]);
  });

  it("takes the size the runtime's screen came with before it finds the line that is read", async () => {
    const output: NumberedOutput = new NumberedOutput(150);
    await output.startAsync(100);
    output.print(3000);
    await PagerBuffer.parsedAsync(terminal);
    runtime.size = new TerminalSize(160, 24);
    runtime.holdAttaches();
    terminal.scrollToLine(0);
    await attachesAsync(2);
    terminal.scrollToLine(1000);
    const read: string = PagerBuffer.top(terminal);
    runtime.releaseAttaches();
    await settledAsync();

    output.expectWhole();
    expect(PagerBuffer.top(terminal).startsWith(read)).toBe(true);
  });

  it.each([["the attach", false], ["a read of the lines", true]] as const)("keeps the line that is read when older ones are dropped during %s", async (_name, isLines) => {
    const output: NumberedOutput = new NumberedOutput();
    await output.startAsync(2000);
    output.print(1000);
    await PagerBuffer.parsedAsync(terminal);
    if (isLines)
      runtime.holdLines();
    else
      runtime.holdAttaches();
    terminal.scrollToLine(0);
    if (isLines)
      await vi.waitFor(() => expect(pageRequests()).toHaveLength(1), drawn);
    else
      await attachesAsync(2);

    terminal.scrollToLine(400);
    const read: string = PagerBuffer.top(terminal);
    output.drop(2200);
    runtime.releaseAttaches();
    runtime.releaseLines();
    await settledAsync();

    expect(output.expectWhole()).toBe(2200);
    expect([PagerBuffer.top(terminal), runtime.context.logs]).toEqual([read, []]);
  });

  it("keeps the line that is read when some of the pages it loaded are dropped before the next attach", async () => {
    const output: NumberedOutput = new NumberedOutput();
    await output.startAsync(3030);
    terminal.scrollToLine(0);
    await attachesAsync(2);
    await settledAsync();
    terminal.scrollToLine(0);
    await attachesAsync(3);
    await settledAsync();
    runtime.holdAttaches();
    terminal.scrollToLine(0);
    await attachesAsync(4);

    terminal.scrollToLine(300);
    const read: string = PagerBuffer.top(terminal);
    output.drop(2200);
    runtime.releaseAttaches();
    await settledAsync();

    expect(output.expectWhole()).toBe(2200);
    expect([read, PagerBuffer.top(terminal), runtime.context.logs]).toEqual(["2300", "2300", []]);
  });

  it.each([1, 1200])("shows the next older page above the line that is read when %i lines came once its pages were full", async late => {
    const output: NumberedOutput = new NumberedOutput();
    await output.startAsync(6630);
    for (let page: number = 1; page <= 12; page++) {
      terminal.scrollToLine(0);
      await attachesAsync(page + 1);
      await settledAsync();
    }
    expect(output.expectWhole()).toBe(600);
    output.print(late);
    await PagerBuffer.parsedAsync(terminal);

    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pager.isLive).toBe(false), drawn);
    await vi.waitFor(() => expect(PagerBuffer.top(terminal)).toBe("600"), drawn);

    expect(output.shown().slice(0, -1)).toEqual(Array.from({ length: 6000 }, (_t, index) => 100 + index));
    expect(terminal.buffer.active.viewportY).toBe(500);
  });

  it("stays where the person scrolled while an older page was read behind the live screen", async () => {
    await leaveScreenAsync();
    PagerSteps.store(runtime, 7100);
    runtime.output("s1", 0, "x");
    runtime.holdLines();
    terminal.scrollToLine(terminal.buffer.active.baseY);
    await vi.waitFor(() => expect(pageRequests().at(-1)).toEqual(new PageRequest(6000, 500)), drawn);

    terminal.scrollToLine(100);
    runtime.releaseLines();
    await PagerBuffer.parsedAsync(terminal);
    await PagerBuffer.parsedAsync(terminal);

    expect([PagerBuffer.top(terminal), pager.isLive]).toEqual(["stored 100", false]);
  });

  it.each([["between its ends", 100, "stored 600", false], ["to its bottom", null, "stored 6477", true]] as const)(
    "stays at the line that is read when the person scrolls %s while an older page is read with the screen left behind", async (_name, row, read, isLive) => {
      await PagerSteps.startAsync(runtime, pager, terminal, 7000);
      for (let page: number = 1; page <= 12; page++)
        await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
      await PagerSteps.leaveBehindAsync(terminal, pager);
      runtime.holdLines();
      terminal.scrollToLine(0);
      await vi.waitFor(() => expect(pageRequests().at(-1)).toEqual(new PageRequest(0, 500)), drawn);

      terminal.scrollToLine(row ?? terminal.buffer.active.baseY);
      expect(PagerBuffer.top(terminal)).toBe(read);
      runtime.releaseLines();
      await vi.waitFor(() => expect(pager.isLive).toBe(isLive), drawn);
      await PagerBuffer.parsedAsync(terminal);
      await PagerBuffer.parsedAsync(terminal);

      expect(PagerBuffer.top(terminal)).toBe(read);
      terminal.scrollToLine(0);
      await vi.waitFor(() => expect(PagerBuffer.lines(terminal)[0]).toBe(isLive ? "stored 500" : "stored 0"), drawn);
    });

  it("stays where the person scrolled while the screen was on its way back, and brings it back from the bottom", async () => {
    await leaveScreenAsync();
    runtime.holdAttaches();
    terminal.scrollToLine(terminal.buffer.active.baseY);
    await attachesAsync(15);

    terminal.scrollToLine(100);
    runtime.releaseAttaches();
    await settledAsync();
    await PagerBuffer.parsedAsync(terminal);
    expect([PagerBuffer.top(terminal), pager.isLive]).toEqual(["stored 100", false]);

    terminal.scrollToLine(terminal.buffer.active.baseY);
    const read: string = PagerBuffer.top(terminal);
    await vi.waitFor(() => expect([PagerBuffer.lines(terminal).length, pager.isLive, PagerBuffer.top(terminal)]).toEqual([6030, true, read]), drawn);
  });

  it("shows the live screen alone when the runtime starts over with no stored lines while newer ones are read", async () => {
    const output: NumberedOutput = new NumberedOutput();
    await output.startAsync(2000);
    output.print(1000);
    await PagerBuffer.parsedAsync(terminal);
    runtime.holdLines();
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pageRequests()).toHaveLength(1), drawn);

    runtime.stored = new TerminalLineRange(0, 0);
    runtime.releaseLines();
    await settledAsync();

    expect([output.expectWhole(), runtime.context.logs]).toEqual([2970, []]);
  });

  it("shows the live screen under the note when every older line is dropped while the first page of them is read", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 1300);
    runtime.holdLines();
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pageRequests()).toEqual([new PageRequest(800, 500)]), drawn);

    runtime.stored = new TerminalLineRange(1300, 1300, 1300);
    runtime.releaseLines();
    await settledAsync();

    expect(PagerBuffer.lines(terminal)).toEqual(["1,300 older lines were dropped", ...screenRows]);
    expect([pager.isLive, runtime.context.logs]).toEqual([true, []]);
  });

  it("stays at the bottom when the person scrolled there before a screen of another size came", async () => {
    const output: NumberedOutput = new NumberedOutput(150);
    await output.startAsync(100);
    output.print(3000);
    await PagerBuffer.parsedAsync(terminal);
    runtime.size = new TerminalSize(160, 24);
    runtime.holdAttaches();
    terminal.scrollToLine(0);
    await attachesAsync(2);

    terminal.scrollToLine(terminal.buffer.active.baseY);
    runtime.releaseAttaches();
    await settledAsync();

    output.expectWhole();
    expect([terminal.cols, terminal.buffer.active.viewportY]).toEqual([160, terminal.buffer.active.baseY]);
  });

  it.each([0, 3000, null])("stays where the person scrolled at last when they scrolled during the attach and again during the read of the lines (row: %s)", async row => {
    const output: NumberedOutput = new NumberedOutput();
    await output.startAsync(30);
    output.print(20_000);
    await PagerBuffer.parsedAsync(terminal);
    runtime.holdAttaches();
    runtime.holdLines();
    terminal.scrollToLine(0);
    await attachesAsync(2);
    terminal.scrollToLine(8000);
    runtime.releaseAttaches();
    await vi.waitFor(() => expect(pageRequests()).toHaveLength(1), drawn);

    terminal.scrollToLine(row ?? terminal.buffer.active.baseY);
    const read: string = PagerBuffer.top(terminal);
    runtime.releaseLines();
    await settledAsync();

    output.expectWhole();
    expect([PagerBuffer.top(terminal), terminal.buffer.active.viewportY === terminal.buffer.active.baseY]).toEqual([read, Object.isNull(row)]);
  });

  it.each([["box drawing", "\u2500".repeat(50)], ["combining", "e\u0301".repeat(30)], ["wide", "\u5b57".repeat(30)]])(
    "finds the line that is read among more lines than the terminal keeps when they hold %s characters", async (_name, ending) => {
      const output: NumberedOutput = new NumberedOutput(0, ending);
      await output.startAsync(30);
      output.print(10_000);
      output.print(10_000);
      await PagerBuffer.parsedAsync(terminal);

      terminal.scrollToLine(0);
      const read: string = PagerBuffer.top(terminal);
      await attachesAsync(2);
      await settledAsync();

      output.expectWhole();
      expect(PagerBuffer.top(terminal)).toBe(read);
    });

  it("keeps a full-screen program that starts while the page is read that would leave the live screen behind", async () => {
    const output: NumberedOutput = new NumberedOutput();
    await output.startAsync(6630);
    for (let page: number = 1; page <= 12; page++) {
      terminal.scrollToLine(0);
      await attachesAsync(page + 1);
      await settledAsync();
    }
    runtime.holdLines();
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pageRequests().at(-1)).toEqual(new PageRequest(100, 500)), drawn);

    output.send("\u001b[?1049h\u001b[Hfull screen");
    await PagerBuffer.parsedAsync(terminal);
    runtime.releaseLines();
    await PagerBuffer.parsedAsync(terminal);
    await PagerBuffer.parsedAsync(terminal);
    output.send("\u001b[2;1Hgoes on");
    await PagerBuffer.parsedAsync(terminal);

    expect([terminal.buffer.active.type, PagerBuffer.lines(terminal), pager.isLive]).toEqual(["alternate", ["full screen", "goes on"], true]);
    output.send("\u001b[?1049l");
    await PagerBuffer.parsedAsync(terminal);
    expect(output.expectWhole()).toBe(600);
  });

  it.each([[80, "two empty lines"], [200, "two empty lines"], [80, "the split line"], [100, "the split line"], [80, "a line below it"]] as const)(
    "keeps the rows that are read when a line goes on from the stored lines into the screen, at %i columns, reading %s", async (columns, reading) => {
      const output: NumberedOutput = new NumberedOutput(150);
      await output.startAsync(100);
      output.print(500);
      output.printEmpty();
      output.print(500);
      output.printShort();
      await PagerBuffer.parsedAsync(terminal);
      runtime.size = new TerminalSize(columns, 24);
      terminal.resize(columns, 24);
      const buffer: IBuffer = terminal.buffer.active;
      const textAt = (row: number): string => buffer.getLine(row)?.translateToString(true) ?? String.empty;
      const rows: readonly string[] = Array.from({ length: buffer.length }, (_t, index) => textAt(index));
      const top: number = reading === "two empty lines" ? rows.indexOf(String.empty)
        : reading === "the split line" ? rows.indexOf(output.split.slice(0, columns)) : buffer.baseY - 1;
      expect([top > 0, top < buffer.baseY]).toEqual([true, true]);
      const shownAt = (row: number): readonly string[] => Array.from({ length: 4 }, (_t, index) => textAt(row + index));
      const read: readonly string[] = shownAt(top);
      runtime.holdAttaches();
      terminal.scrollToLine(0);
      await attachesAsync(2);

      terminal.scrollToLine(top);
      runtime.releaseAttaches();
      await settledAsync();

      // Wider than before, the split line breaks where the runtime's screen starts.
      expect(shownAt(buffer.viewportY)).toEqual(reading === "the split line" && columns === 100
        ? [output.split.slice(0, 80), output.split.slice(80), ...read.slice(2)] : read);
      // The first line may start before the oldest page.
      expect(output.shown().slice(1).filter(t => typeof t === "string").join(String.empty)).toBe(output.split);
    });

  it("draws each newer page once however often the person scrolled away while it was read", async () => {
    endPager();
    createPager(2);
    await PagerSteps.startAsync(runtime, pager, terminal, 6500);
    await PagerSteps.scrollToTopAsync(terminal, 530);
    await PagerSteps.scrollToTopAsync(terminal, 1030);
    for (const first of [5000, 4500, 4000]) {
      terminal.scrollToLine(0);
      await vi.waitFor(() => expect([PagerBuffer.lines(terminal)[0], PagerBuffer.lines(terminal).length, pager.isLive]).toEqual([`stored ${first}`, 1000, false]), drawn);
    }

    for (let time: number = 1; time <= 3; time++) {
      const reads: number = pageRequests().length;
      runtime.holdLines();
      terminal.scrollToLine(terminal.buffer.active.baseY);
      await vi.waitFor(() => expect(pageRequests().slice(reads)).toEqual([new PageRequest(5000, 500)]), drawn);
      terminal.scrollToLine(100);
      runtime.releaseLines();
      await PagerBuffer.parsedAsync(terminal);
      await PagerBuffer.parsedAsync(terminal);
    }
    terminal.scrollToLine(terminal.buffer.active.baseY);
    const read: string = PagerBuffer.top(terminal);
    await vi.waitFor(() => expect(PagerBuffer.lines(terminal)).toEqual(Array.from({ length: 1000 }, (_t, index) => `stored ${4500 + index}`)), drawn);

    expect([read, PagerBuffer.top(terminal), runtime.context.logs]).toEqual(["stored 4977", "stored 4977", []]);
  });

  it.each([["before", 5900, "stored 5977"], ["while", 5900, "stored 5977"], ["before", 6200, "6,200 older lines were dropped"], ["while", 6200, "6,200 older lines were dropped"]] as const)(
    "goes on below the lines it shows when older ones are dropped %s it reads the next page, up to line %i", async (when, start, top) => {
      await leaveScreenAsync();
      const drop = (): void => {
        runtime.stored = new TerminalLineRange(start, 6500, start);
      };
      if (when === "before") {
        drop();
        runtime.output("s1", 0, "x");
        await PagerBuffer.parsedAsync(terminal);
      }
      runtime.holdLines();
      terminal.scrollToLine(terminal.buffer.active.baseY);
      await vi.waitFor(() => expect(pageRequests().at(-1)).toEqual(new PageRequest(Math.max(when === "before" ? start : 0, 6000), when === "before" ? 6500 - Math.max(start, 6000) : 500)), drawn);
      expect(PagerBuffer.top(terminal)).toBe("stored 5977");
      if (when === "while")
        drop();

      runtime.releaseLines();
      await vi.waitFor(() => expect(pager.isLive).toBe(true), drawn);
      await settledAsync();

      expect(PagerBuffer.lines(terminal)).toEqual([`${start === 5900 ? "5,900" : "6,200"} older lines were dropped`,
        ...Array.from({ length: 6500 - start }, (_t, index) => `stored ${start + index}`), ...screenRows]);
      expect([PagerBuffer.top(terminal), runtime.context.logs]).toEqual([top, []]);
    });

  /** Runs once after the first page of the drawing that leaves the live screen behind is on its way to the terminal. */
  const betweenPages = (run: () => void): void => {
    const reset: Terminal["reset"] = terminal.reset.bind(terminal);
    const write: Terminal["write"] = terminal.write.bind(terminal);
    let resets: number = 0;
    let isDone: boolean = false;
    vi.spyOn(terminal, "reset").mockImplementation(() => {
      reset();
      resets++;
    });
    vi.spyOn(terminal, "write").mockImplementation((data: string | Uint8Array, callback?: () => void) => {
      write(data, callback);
      // The first reset is for the live screen, drawn below the pages once more; the modes and barriers are shorter than a page.
      if (isDone || resets < 2 || data.length < 1000)
        return;
      isDone = true;
      run();
    });
  };
  const fillPagesAsync = async (output: NumberedOutput): Promise<void> => {
    await output.startAsync(6630);
    for (let page: number = 1; page <= 12; page++) {
      terminal.scrollToLine(0);
      await attachesAsync(page + 1);
      await settledAsync();
    }
  };

  it.each([["a line", false], ["a full-screen program", true]] as const)("keeps %s that comes between two pages of old lines out of them, and shows it once the screen is back", async (_name, isProgram) => {
    const output: NumberedOutput = new NumberedOutput();
    await fillPagesAsync(output);
    const program: string = "\u001b[?1049h\u001b[Hfull screen";
    const came = vi.fn(() => {
      if (isProgram) {
        output.send(program);
        runtime.snapshot += program;
      }
      else
        output.print(1);
    });
    betweenPages(came);

    terminal.scrollToLine(0);
    await vi.waitFor(() => expect([pager.isLive, PagerBuffer.top(terminal)]).toEqual([false, "600"]), drawn);
    await PagerBuffer.parsedAsync(terminal);

    expect([came.mock.calls.length, terminal.buffer.active.type]).toEqual([1, "normal"]);
    expect(output.shown().slice(0, -1)).toEqual(Array.from({ length: 6000 }, (_t, index) => 100 + index));
    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: runtime.offset }), { timeout: SpecWait.milliseconds });

    terminal.input("x");
    await vi.waitFor(() => expect(pager.isLive).toBe(true), drawn);
    await settledAsync();
    if (isProgram) {
      expect(PagerBuffer.lines(terminal)).toEqual(["full screen"]);
      output.send("\u001b[?1049l");
      await PagerBuffer.parsedAsync(terminal);
    }
    output.expectWhole();
  });

  it.each([["stays with the live screen", 100, true], ["is at the top", 0, false]] as const)("draws a line that comes right before the pages are drawn only when the person %s", async (_name, row, isLive) => {
    const output: NumberedOutput = new NumberedOutput();
    await fillPagesAsync(output);
    runtime.holdLines();
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pageRequests().at(-1)).toEqual(new PageRequest(100, 500)), drawn);
    terminal.scrollToLine(row);
    const read: string = PagerBuffer.top(terminal);
    const write: Terminal["write"] = terminal.write.bind(terminal);
    let isPrinted: boolean = false;
    vi.spyOn(terminal, "write").mockImplementation((data: string | Uint8Array, callback?: () => void) => {
      write(data, callback);
      if (isPrinted)
        return;
      isPrinted = true;
      output.print(1);
    });

    runtime.releaseLines();
    await vi.waitFor(() => expect(runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: runtime.offset }), { timeout: SpecWait.milliseconds });
    await vi.waitFor(() => expect([pager.isLive, terminal.buffer.active.viewportY]).toEqual([isLive, isLive ? row : 500]), drawn);

    expect(PagerBuffer.top(terminal)).toBe(read);
    if (isLive)
      expect(output.expectWhole()).toBe(600);
    else
      expect(output.shown().slice(0, -1)).toEqual(Array.from({ length: 6000 }, (_t, index) => 100 + index));
  });

  it("keeps the line that is read when the screen comes back below a page with a line in two pieces above it", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 6500);
    runtime.storedLines[5600] = new TerminalLine("stored 5600", true, [new TerminalTextRun(11, -1, -1, 0)]);
    await PagerSteps.scrollToTopAsync(terminal, 530);
    for (let page: number = 2; page <= 12; page++)
      await PagerSteps.scrollToTopAsync(terminal, 500 * page + 29);
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect([PagerBuffer.lines(terminal).length, pager.isLive]).toEqual([5999, false]), drawn);

    terminal.scrollToLine(terminal.buffer.active.baseY);
    const read: string = PagerBuffer.top(terminal);
    await vi.waitFor(() => expect(pager.isLive).toBe(true), drawn);
    await settledAsync();

    expect([read, PagerBuffer.top(terminal), terminal.buffer.active.viewportY]).toEqual(["stored 5977", read, 5476]);
    expect([PagerBuffer.lines(terminal)[5099], PagerBuffer.lines(terminal).length]).toEqual(["stored 5599stored 5600", 6029]);
  });

  it("draws the screen of an attach that comes between two pages of old lines alone, after them", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 6500);
    for (let page: number = 1; page <= 12; page++)
      await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
    betweenPages(() => TerminalConnection.reattachAll());

    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(runtime.attachCount).toBe(15), drawn);
    await settledAsync();

    expect([PagerBuffer.lines(terminal), pager.isLive, runtime.context.logs]).toEqual([screenRows, true, []]);
  });

  it("lets go of an older page once a new screen was drawn while it was read", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 6500);
    for (let page: number = 1; page <= 12; page++)
      await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
    runtime.holdLines();
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pageRequests().at(-1)).toEqual(new PageRequest(0, 500)), drawn);
    runtime.snapshot = "row 1";
    TerminalConnection.reattachAll();
    await attachesAsync(15);
    await settledAsync();

    runtime.releaseLines();
    await PagerBuffer.parsedAsync(terminal);
    await PagerBuffer.parsedAsync(terminal);

    expect([PagerBuffer.lines(terminal), pager.isLive, runtime.context.logs]).toEqual([["row 1"], true, []]);
  });

  it("lets go of a newer page once a new screen is on its way while it is read", async () => {
    await PagerSteps.startAsync(runtime, pager, terminal, 7100);
    for (let page: number = 1; page <= 12; page++)
      await PagerSteps.scrollToTopAsync(terminal, 500 * page + 30);
    await PagerSteps.leaveBehindAsync(terminal, pager);
    PagerSteps.store(runtime, 8000);
    runtime.output("s1", 0, "x");
    runtime.holdLines();
    terminal.scrollToLine(terminal.buffer.active.baseY);
    await vi.waitFor(() => expect(pageRequests().at(-1)).toEqual(new PageRequest(6600, 500)), drawn);
    const held: (() => void)[] = [];
    const write: Terminal["write"] = terminal.write.bind(terminal);
    const writes = vi.spyOn(terminal, "write").mockImplementation((_data: string | Uint8Array, callback?: () => void) => void held.push(() => write(String.empty, callback)));
    TerminalConnection.reattachAll();
    await vi.waitFor(() => expect(held).toHaveLength(1), { timeout: SpecWait.milliseconds });

    runtime.releaseLines();
    await new Promise<void>(resolve => write(String.empty, resolve));
    await new Promise<void>(resolve => write(String.empty, resolve));
    writes.mockRestore();
    held[0]?.();
    await vi.waitFor(() => expect(pager.isLive).toBe(true), drawn);
    await settledAsync();

    expect([PagerBuffer.lines(terminal), pager.isLive, runtime.context.logs]).toEqual([screenRows, true, []]);
  });

  // The terminal starts 24 rows before the end of a line of 500, or 6 below its start, which is how far the pages have to reach.
  it.each([[2, 0, 14_970, 20, 6], [100, 0, 14_970, 21, 506], [2, 30, 15_000, 20, 6], [100, 30, 15_000, 21, 506], [2, 29, 14_999, 20, 6], [100, 29, 14_999, 21, 506]])(
    "loads lines of many rows up to the one that is read, and few above it only while it has room for them: %i pages, with %i short lines at the end", async (room, short, newest, loaded, above) => {
    endPager();
    createPager(room);
    const output: NumberedOutput = new NumberedOutput(40_000);
    await output.startAsync(1);
    for (let time: number = 1; time <= 3; time++)
      output.print(10);
    for (let line: number = 1; line <= short; line++)
      output.printShort();
    await PagerBuffer.parsedAsync(terminal);

    terminal.scrollToLine(0);
    const read: string = PagerBuffer.top(terminal);
    await attachesAsync(2);
    await settledAsync();

    expect(pageRequests()).toEqual(Array.from({ length: loaded }, (_t, index) => new PageRequest(newest - 500 * index, 500)));
    expect([PagerBuffer.top(terminal), terminal.buffer.active.viewportY, terminal.buffer.active.length, pager.isLive]).toEqual([read, above, 500 * loaded + 30, true]);
  });

  // A line of 500 or 1,000 rows, then one of 500 and 30 short ones. The runtime's screen starts with the first line, or 6 or 700 rows into it, and the
  // pages that are loaded hold all of those or, at last, only some.
  it.each([[500, 1030, 1000, 0], [500, 1030, 700, 0], [500, 1030, 300, 0], [500, 1030, 100, 1], [500, 1024, 700, 0], [500, 1024, 300, 0], [500, 1024, 100, 1], [1000, 830, 260, 0], [1000, 830, 100, 1]])(
    "counts every row above the one that is read on the runtime's screen, and keeps it there: a line of %i rows, a screen of %i, its row %i, with %i pages", async (rows, screenRows, row, loaded) => {
    const output: NumberedOutput = new NumberedOutput();
    await output.startAsync(30);
    output.print(10_100);
    output.screenRows = screenRows;
    output.printLong(80 * rows);
    output.printLong(40_000);
    for (let line: number = 1; line <= 30; line++)
      output.printShort();
    await PagerBuffer.parsedAsync(terminal);
    const buffer: IBuffer = terminal.buffer.active;
    runtime.holdAttaches();
    terminal.scrollToLine(0);
    await attachesAsync(2);
    terminal.scrollToLine(buffer.length - screenRows + row);
    const read: string = PagerBuffer.top(terminal);
    runtime.releaseAttaches();
    await settledAsync();

    expect(pageRequests()).toHaveLength(loaded);
    expect([PagerBuffer.top(terminal), buffer.viewportY, buffer.length, pager.isLive]).toEqual([read, 500 * loaded + row, 500 * loaded + screenRows, true]);
  });

  it("keeps the row that is read in a line whose first rows are only loaded by the next page", async () => {
    const output: NumberedOutput = new NumberedOutput();
    await output.startAsync(30);
    output.print(10_100);
    output.screenRows = 830;
    output.printLong(80_000);
    output.printLong(40_000);
    for (let line: number = 1; line <= 30; line++)
      output.printShort();
    await PagerBuffer.parsedAsync(terminal);
    const buffer: IBuffer = terminal.buffer.active;
    runtime.holdAttaches();
    terminal.scrollToLine(0);
    await attachesAsync(2);
    terminal.scrollToLine(buffer.length - 730);
    runtime.releaseAttaches();
    await settledAsync();
    // The page that was loaded starts 200 rows into the line.
    expect([buffer.viewportY, buffer.length]).toEqual([600, 1330]);
    output.print(300);
    await PagerBuffer.parsedAsync(terminal);

    terminal.scrollToLine(0);
    const read: string = PagerBuffer.top(terminal);
    await attachesAsync(3);
    await settledAsync();

    expect([PagerBuffer.top(terminal), buffer.viewportY, buffer.length, pager.isLive]).toEqual([read, 500, 2130, true]);
  });

  it("loads the page with the empty line that is read, also once the pages without it are full", async () => {
    const output: NumberedOutput = new NumberedOutput();
    await output.startAsync(30);
    output.print(600);
    output.printEmpty();
    output.print(9530);
    await PagerBuffer.parsedAsync(terminal);
    const buffer: IBuffer = terminal.buffer.active;
    const rowsAt = (row: number): readonly string[] => Array.from({ length: 4 }, (_t, index) => buffer.getLine(row + index)?.translateToString(true) ?? "none");
    runtime.holdAttaches();
    terminal.scrollToLine(0);
    await attachesAsync(2);
    terminal.scrollToLine(buffer.length - output.lines.length + 631);
    const read: readonly string[] = rowsAt(buffer.viewportY);
    runtime.releaseAttaches();
    await settledAsync();

    // Nineteen pages start at the line right below the empty one.
    expect(pageRequests()).toHaveLength(20);
    expect([read, rowsAt(buffer.viewportY), buffer.viewportY]).toEqual([[String.empty, "632", "633", "634"], read, 499]);
  });

  it("reads no lines and leaves its terminal alone once its connection closed while the screen was read", async () => {
    const output: NumberedOutput = new NumberedOutput();
    await output.startAsync(30);
    output.print(10_100);
    await PagerBuffer.parsedAsync(terminal);
    onTestFinished(() => void vi.restoreAllMocks());
    const held: (() => void)[] = [];
    const write: Terminal["write"] = Terminal.prototype.write;
    vi.spyOn(Terminal.prototype, "write").mockImplementation(function (this: Terminal, data: string | Uint8Array, callback?: () => void): void {
      if (this === terminal)
        write.call(this, data, callback);
      else
        held.push(() => write.call(this, data, callback));
    });
    const dispose = vi.spyOn(Terminal.prototype, "dispose");
    const reset = vi.spyOn(terminal, "reset");
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(held).toHaveLength(1), drawn);

    pager.connection.close();
    held[0]?.();
    await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce(), drawn);
    await PagerBuffer.parsedAsync(terminal);

    expect([dispose.mock.contexts.includes(terminal), pageRequests()]).toEqual([false, []]);
    expect(reset).not.toHaveBeenCalled();
  });

  it("asks for no further page and leaves its terminal alone once its connection closed while one was read", async () => {
    const output: NumberedOutput = new NumberedOutput();
    await output.startAsync(30);
    output.print(10_100);
    await PagerBuffer.parsedAsync(terminal);
    const reset = vi.spyOn(terminal, "reset");
    runtime.holdLines();
    terminal.scrollToLine(0);
    await vi.waitFor(() => expect(pageRequests()).toHaveLength(1), drawn);

    pager.connection.close();
    runtime.releaseLines();
    await PagerBuffer.parsedAsync(terminal);
    await PagerBuffer.parsedAsync(terminal);

    expect(pageRequests()).toHaveLength(1);
    expect(reset).not.toHaveBeenCalled();
  });

  it.each([[80, "a row above it", "a short line"], [80, "its first row", "a short line"], [80, "its second row", "a short line"], [80, "a row above it", "another such line"],
    [80, "its first row", "another such line"], [80, "its second row", "another such line"], [200, "a row above it", "a short line"], [200, "a row above it", "another such line"]] as const)(
    "keeps the rows that are read when the line the runtime's screen starts in lies far above the bottom, at %i columns, reading %s, also once %s came", async (columns, reading, late) => {
      const output: NumberedOutput = new NumberedOutput(150);
      const printDeep = (): void => {
        output.print(1);
        for (let line: number = 1; line <= 29; line++)
          output.printShort();
      };
      await output.startAsync(1000);
      output.print(500);
      printDeep();
      await PagerBuffer.parsedAsync(terminal);
      runtime.size = new TerminalSize(columns, 24);
      terminal.resize(columns, 24);
      const buffer: IBuffer = terminal.buffer.active;
      const rowsAt = (row: number): readonly string[] => Array.from({ length: 4 }, (_t, index) => buffer.getLine(row + index)?.translateToString(true) ?? String.empty);
      const first: number = Array.from({ length: buffer.length }, (_t, index) => buffer.getLine(index)?.translateToString(true)).indexOf(output.split.slice(0, columns));
      expect(first).toBeGreaterThan(300);
      const top: number = reading === "a row above it" ? 301 : reading === "its first row" ? first : first + 1;
      const pageAsync = async (attaches: number, row: number): Promise<void> => {
        runtime.holdAttaches();
        terminal.scrollToLine(0);
        await attachesAsync(attaches);
        terminal.scrollToLine(row);
        runtime.releaseAttaches();
        await settledAsync();
      };
      const read: readonly string[] = rowsAt(top);

      await pageAsync(2, top);
      const once: readonly string[] = rowsAt(buffer.viewportY);
      if (late === "a short line")
        output.printShort();
      else
        printDeep();
      await PagerBuffer.parsedAsync(terminal);
      await pageAsync(3, buffer.viewportY);

      expect([once, rowsAt(buffer.viewportY)]).toEqual([read, read]);
      // Only the line the screen starts in now is in two pieces; the first one may start before the oldest page.
      expect(output.shown().slice(1).filter(t => typeof t === "string").join(String.empty)).toBe(late === "a short line" ? String.empty : output.split);
    });

  it("keeps the rows that are read when the screen the terminal started with began within a line", async () => {
    const output: NumberedOutput = new NumberedOutput(150);
    const printDeep = (): void => {
      output.print(1);
      for (let line: number = 1; line <= 29; line++)
        output.printShort();
    };
    await output.startAsync(1000);
    printDeep();
    const split: string = output.split;
    TerminalConnection.reattachAll();
    await attachesAsync(2);
    await settledAsync();
    const buffer: IBuffer = terminal.buffer.active;
    const rowsAt = (row: number): readonly string[] => Array.from({ length: 4 }, (_t, index) => buffer.getLine(row + index)?.translateToString(true) ?? String.empty);
    expect([buffer.length, rowsAt(0)[0]]).toEqual([30, split.slice(80)]);
    printDeep();
    await PagerBuffer.parsedAsync(terminal);
    const read: readonly string[] = rowsAt(0);

    terminal.scrollToLine(0);
    await attachesAsync(3);
    await settledAsync();

    expect([rowsAt(buffer.viewportY), rowsAt(buffer.viewportY - 1)[0]]).toEqual([read, split.slice(0, 80)]);
    expect([split, output.split].map(t => output.shown().includes(output.lines.indexOf(t)))).toEqual([true, false]);
  });
});
