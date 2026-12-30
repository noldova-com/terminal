/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalCommandRecorded } from "@noldova/terminal.protocol";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandBadges } from "../../../src/app/services/command-badges.ts";
import { Resources } from "../../../src/resources.ts";
import { Rem } from "../../fixtures/rem.fixture.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";

class BadgesBench {
  public readonly host: HTMLElement = document.createElement("div");
  public readonly terminal: Terminal = new Terminal({ cols: 40, rows: 5, fontSize: 16, fontFamily: "monospace", allowProposedApi: true });
  public readonly opened: TerminalCommandRecorded[] = [];
  public readonly listed: string[] = [];
  public readonly badges: CommandBadges;

  public constructor() {
    document.body.append(this.host);
    this.terminal.open(this.host);
    this.badges = new CommandBadges(this.terminal, t => this.opened.push(t), t => this.listed.push(t.entryId));
  }

  public static recorded(offset: number, changeCount: number, reasons: readonly string[] = []): TerminalCommandRecorded {
    return new TerminalCommandRecorded("s1", offset, `e${offset}`, reasons.length === 0, reasons, changeCount);
  }

  public writeAsync(data: string): Promise<void> {
    return new Promise<void>(resolve => this.terminal.write(data, resolve));
  }

  public shown(): HTMLElement[] {
    return [...this.host.querySelectorAll<HTMLElement>(`.${Resources.changesMarkClass}`)];
  }

  public named(): (string | null)[] {
    return this.shown().map(t => t.querySelector("button")?.getAttribute("title") ?? null);
  }

  public dispose(): void {
    this.badges.clear();
    this.terminal.dispose();
    this.host.remove();
  }
}

describe("CommandBadges", () => {
  let bench: BadgesBench;

  beforeEach(() => {
    bench = new BadgesBench();
  });

  afterEach(() => {
    bench.dispose();
  });

  it("marks a command that changed files with an icon on a decoration one cell wide on its line, named by the count in its tooltip, and opens them on a click", async () => {
    await bench.writeAsync("first\r\n$ make\r\n");
    bench.badges.mark(20);
    await bench.writeAsync("built\r\n$ ");

    bench.badges.show(BadgesBench.recorded(20, 2));

    await vi.waitFor(() => expect(bench.shown()).toHaveLength(1), { timeout: SpecWait.milliseconds });
    const [element] = bench.shown();
    const screen: HTMLElement | null = bench.host.querySelector<HTMLElement>(".xterm-screen");
    expect(element).toBeDefined();
    expect(screen).not.toBeNull();
    if (Object.isUndefined(element) || Object.isNull(screen))
      return;
    const drawn: DOMRect = screen.getBoundingClientRect();
    const cellWidth: number = drawn.width / bench.terminal.cols;
    const cellHeight: number = drawn.height / bench.terminal.rows;
    expect(Rem.of(Number.parseFloat(element.style.top))).toBeCloseTo(Rem.of(cellHeight), 2);
    expect(Rem.of(Number.parseFloat(element.style.width))).toBeCloseTo(Rem.of(cellWidth), 1);
    const button: HTMLButtonElement | null = element.querySelector("button");
    expect([button?.type, button?.textContent, button?.className, button?.getAttribute("title"), button?.getAttribute("aria-label"),
      element.classList.contains(Resources.changesMarkIncompleteClass)]).toEqual(["button", "edit_document", "material-symbols-rounded", "2 files changed",
      "2 files changed", false]);
    const pressed: string[] = [];
    bench.host.addEventListener("mousedown", () => pressed.push("host"));
    button?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    button?.click();
    expect([bench.opened.map(t => t.entryId), pressed]).toEqual([["e20"], []]);
  });

  it("marks the cursor's own row when output follows on the command's line or nothing is above it, and shows one changed file", async () => {
    bench.badges.mark(0);
    await bench.writeAsync("$ make ");
    bench.badges.mark(7);

    bench.badges.show(BadgesBench.recorded(0, 1));
    bench.badges.show(BadgesBench.recorded(7, 1));

    await vi.waitFor(() => expect(bench.named()).toEqual(["1 file changed", "1 file changed"]), { timeout: SpecWait.milliseconds });
    expect(bench.shown().map(t => Number.parseFloat(t.style.top))).toEqual([0, 0]);
  });

  it("marks the first row of a command that wraps onto more rows, not its last", async () => {
    await bench.writeAsync("first\r\n$ " + "x".repeat(90) + "\r\n");
    bench.badges.mark(3);
    await bench.writeAsync("$ ");

    bench.badges.show(BadgesBench.recorded(3, 1));

    await vi.waitFor(() => expect(bench.shown()).toHaveLength(1), { timeout: SpecWait.milliseconds });
    const cellHeight: number = (bench.host.querySelector<HTMLElement>(".xterm-screen")?.getBoundingClientRect().height ?? 0) / bench.terminal.rows;
    expect(Rem.of(Number.parseFloat(bench.shown()[0]?.style.top ?? ""))).toBeCloseTo(Rem.of(cellHeight), 2);
  });

  it("marks a command whose list may be incomplete with a second icon, even with no file listed, and says so in its name", async () => {
    await bench.writeAsync("$ a\r\n");
    bench.badges.mark(1);
    await bench.writeAsync("$ b\r\n");
    bench.badges.mark(2);
    await bench.writeAsync("$ c\r\n");
    bench.badges.mark(3);
    await bench.writeAsync("$ d\r\n");
    bench.badges.mark(4);
    await bench.writeAsync("$ ");

    bench.badges.show(BadgesBench.recorded(1, 0, ["EventsLost"]));
    bench.badges.show(BadgesBench.recorded(2, 1, ["Links", "UsedNetwork"]));
    bench.badges.show(BadgesBench.recorded(3, 3, ["FileTooLarge"]));
    bench.badges.show(BadgesBench.recorded(4, 0, ["UsedNetwork"]));

    await vi.waitFor(() => expect(bench.named()).toEqual(["Files may have changed", "1 file changed, maybe more", "3 files changed, maybe more"]),
      { timeout: SpecWait.milliseconds });
    expect(bench.shown().map(t => [t.querySelector("button")?.textContent, t.classList.contains(Resources.changesMarkIncompleteClass)])).toEqual([
      ["unknown_document", true], ["unknown_document", true], ["unknown_document", true]]);
  });

  it("names its badge anew when the runtime sends the command again, undone or no longer complete, and opens the newest state", async () => {
    await bench.writeAsync("$ a\r\n");
    bench.badges.mark(1);
    await bench.writeAsync("$ b\r\n");
    bench.badges.mark(2);
    await bench.writeAsync("$ ");
    bench.badges.show(BadgesBench.recorded(1, 24));
    bench.badges.show(BadgesBench.recorded(2, 1));
    await vi.waitFor(() => expect(bench.named()).toEqual(["24 files changed", "1 file changed"]), { timeout: SpecWait.milliseconds });

    bench.badges.show(new TerminalCommandRecorded("s1", 1, "e1", false, [], 24, true, "make"));
    bench.badges.show(BadgesBench.recorded(2, 1, ["EventsLost"]));
    bench.badges.show(BadgesBench.recorded(9, 4));

    await vi.waitFor(() => expect(bench.named()).toEqual(["24 files changed, then undone", "1 file changed, maybe more"]), { timeout: SpecWait.milliseconds });
    expect(bench.shown().map(t => [t.querySelectorAll("button").length, t.querySelector("button")?.getAttribute("aria-label"),
      t.classList.contains(Resources.changesMarkIncompleteClass)])).toEqual([[1, "24 files changed, then undone", false], [1, "1 file changed, maybe more", true]]);
    for (const button of bench.shown().map(t => t.querySelector("button")))
      button?.click();
    expect(bench.opened.map(t => [t.entryId, t.isUndone, t.reasons])).toEqual([["e1", true, []], ["e2", false, ["EventsLost"]]]);
  });

  it("shows nothing for a command that changed no file, one it never marked, or one on the alternate screen, and drops older marks", async () => {
    await bench.writeAsync("$ a\r\n");
    bench.badges.mark(5);
    bench.badges.mark(5);
    await bench.writeAsync("$ b\r\n");
    bench.badges.mark(10);
    await bench.writeAsync("\u001b[?1049h");
    bench.badges.mark(15);
    await bench.writeAsync("\u001b[?1049l");
    bench.badges.mark(20);
    await bench.writeAsync("$ c\r\n$ ");
    bench.terminal.clear();

    bench.badges.show(BadgesBench.recorded(10, 0));
    bench.badges.show(BadgesBench.recorded(5, 3));
    bench.badges.show(BadgesBench.recorded(15, 3));
    bench.badges.show(BadgesBench.recorded(20, 3));
    await bench.writeAsync("");

    expect(bench.shown()).toEqual([]);
  });

  it("shows a command the runtime sends before the output that marks it once its mark comes, and tells each command it shows", async () => {
    await bench.writeAsync("$ make\r\n");
    bench.badges.show(BadgesBench.recorded(6, 2));
    await bench.writeAsync("");
    expect([bench.shown(), bench.listed]).toEqual([[], []]);

    bench.badges.mark(6);
    bench.badges.show(BadgesBench.recorded(6, 3));

    await vi.waitFor(() => expect(bench.named()).toEqual([Resources.formatFilesChanged(3, false)]), { timeout: SpecWait.milliseconds });
    expect(bench.listed).toEqual(["e6", "e6"]);
  });

  it("drops a command waiting for a mark once a later mark passes it, the oldest past the most it keeps, and all when cleared", async () => {
    await bench.writeAsync("$ a\r\n");
    bench.badges.show(BadgesBench.recorded(3, 1));
    bench.badges.mark(4);
    bench.badges.mark(3);
    for (let offset = 10; offset <= 10 + Resources.maximumCommandMarks; offset++)
      bench.badges.show(BadgesBench.recorded(offset, 1));
    bench.badges.mark(10);
    await bench.writeAsync("$ b\r\n");
    bench.badges.mark(11);
    await vi.waitFor(() => expect(bench.listed).toEqual(["e11"]), { timeout: SpecWait.milliseconds });

    bench.badges.clear();
    bench.badges.mark(12);
    await bench.writeAsync("");

    expect(bench.listed).toEqual(["e11"]);
  });

  it("gives the newest command it shows, in its newest state, and none before any or once cleared", async () => {
    const before: TerminalCommandRecorded | null = bench.badges.newest();
    await bench.writeAsync("$ a\r\n");
    bench.badges.mark(1);
    await bench.writeAsync("$ b\r\n");
    bench.badges.mark(2);
    await bench.writeAsync("$ ");
    bench.badges.show(BadgesBench.recorded(1, 3));
    bench.badges.show(BadgesBench.recorded(2, 1));
    bench.badges.show(BadgesBench.recorded(2, 1, ["EventsLost"]));
    bench.badges.show(new TerminalCommandRecorded("s1", 1, "e1", false, [], 3, true, "make"));

    expect([before, bench.badges.newest()?.entryId, bench.badges.newest()?.reasons]).toEqual([null, "e2", ["EventsLost"]]);
    bench.badges.clear();
    await bench.writeAsync("");
    await vi.waitFor(() => expect(bench.badges.newest()).toBeNull(), { timeout: SpecWait.milliseconds });
  });

  it("focuses the newest badge, moves to older and newer ones with the arrows, and gives the terminal its focus back on Escape", async () => {
    expect(bench.badges.focusNewest()).toBe(false);
    await bench.writeAsync("$ a\r\n");
    bench.badges.mark(1);
    await bench.writeAsync("$ b\r\n");
    bench.badges.mark(2);
    await bench.writeAsync("$ ");
    bench.badges.show(BadgesBench.recorded(1, 3));
    bench.badges.show(BadgesBench.recorded(2, 1));
    await vi.waitFor(() => expect(bench.shown()).toHaveLength(2), { timeout: SpecWait.milliseconds });
    const [older, newer] = bench.shown().map(t => t.querySelector("button"));
    const press = (key: string): boolean => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

    expect(bench.badges.focusNewest()).toBe(true);
    expect(document.activeElement).toBe(newer);
    expect([press("ArrowDown"), document.activeElement === newer]).toEqual([true, true]);
    expect([press("ArrowUp"), document.activeElement === older]).toEqual([false, true]);
    expect([press("ArrowUp"), document.activeElement === older]).toEqual([true, true]);
    expect([press("ArrowDown"), document.activeElement === newer]).toEqual([false, true]);
    expect([press("Enter"), document.activeElement === newer]).toEqual([true, true]);
    expect(press("Escape")).toBe(false);
    expect(document.activeElement).toBe(bench.terminal.textarea);
  });

  it("focuses the newest badge once it is drawn when asked before, and opens nothing from a badge cleared away", async () => {
    await bench.writeAsync("$ a\r\n");
    bench.badges.mark(1);
    bench.badges.show(BadgesBench.recorded(1, 2));

    expect(bench.badges.focusNewest()).toBe(true);
    await vi.waitFor(() => expect(document.activeElement?.closest(`.${Resources.changesMarkClass}`)).not.toBeNull(), { timeout: SpecWait.milliseconds });
    const button: Element | null = document.activeElement;
    bench.badges.clear();
    if (button instanceof HTMLElement)
      button.click();

    expect([button instanceof HTMLButtonElement, bench.opened]).toEqual([true, []]);
  });

  it("scrolls a badge above the screen into view before it focuses it", async () => {
    await bench.writeAsync("$ a\r\n");
    bench.badges.mark(1);
    bench.badges.show(BadgesBench.recorded(1, 2));
    await vi.waitFor(() => expect(bench.shown()).toHaveLength(1), { timeout: SpecWait.milliseconds });
    await bench.writeAsync("x\r\n".repeat(20));
    await vi.waitFor(() => expect(bench.terminal.buffer.active.viewportY).toBeGreaterThan(0), { timeout: SpecWait.milliseconds });

    expect(bench.badges.focusNewest()).toBe(true);

    await vi.waitFor(() => expect(document.activeElement?.closest(`.${Resources.changesMarkClass}`)).not.toBeNull(), { timeout: SpecWait.milliseconds });
    expect(bench.terminal.buffer.active.viewportY).toBe(0);
  });

  it("keeps only the newest marks, and takes every mark and badge away when cleared", async () => {
    for (let offset = 0; offset <= Resources.maximumCommandMarks; offset++) {
      await bench.writeAsync("$ x\r\n");
      bench.badges.mark(offset);
    }

    bench.badges.show(BadgesBench.recorded(0, 1));
    bench.badges.show(BadgesBench.recorded(Resources.maximumCommandMarks, 1));
    await vi.waitFor(() => expect(bench.shown()).toHaveLength(1), { timeout: SpecWait.milliseconds });
    bench.badges.clear();
    await bench.writeAsync("");

    await vi.waitFor(() => expect(bench.shown()).toEqual([]), { timeout: SpecWait.milliseconds });
  });
});
