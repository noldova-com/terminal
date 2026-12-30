/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TestBed } from "@angular/core/testing";
import {
  TerminalCompleteParams,
  TerminalCompletion,
  TerminalCompletionItem,
  TerminalCompletionKind,
  TerminalInputEdge,
  TerminalInputMark,
  TerminalNames, TerminalResizeParams, type TerminalSize } from "@noldova/terminal.protocol";
import { AppearanceService, ModePreference, Typography } from "@noldova/ui.components.angular";
import { AppearanceFixture, KitStylesheetFixture } from "@noldova/ui.components.angular/testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TerminalPanelComponent } from "../../../../src/app/components/terminal-panel/terminal-panel.component.ts";
import { Resources } from "../../../../src/resources.ts";
import { DrawnWait } from "../../../../tests/fixtures/drawn-wait.fixture.ts";
import { EmulatedMediaFixture } from "../../../../tests/fixtures/emulated-media.fixture.ts";
import { PaneHost } from "../../../../tests/fixtures/pane-host.fixture.ts";

class CompletionLook {
  public static readonly items: readonly TerminalCompletionItem[] = [
    new TerminalCompletionItem("--all", "--all", TerminalCompletionKind.Option),
    new TerminalCompletionItem("--almost-all", "--almost-all", TerminalCompletionKind.Option),
    new TerminalCompletionItem("--author", "--author", TerminalCompletionKind.Option)
  ];

  private static readonly tab: KeyboardEventInit = { key: "Tab", code: "Tab", keyCode: 9 };

  private host: PaneHost<TerminalPanelComponent> | null = null;

  public static forcedColorsAsync(value: string): Promise<unknown> {
    return EmulatedMediaFixture.emulateAsync("forced-colors", value);
  }

  public static rem(pixels: number): number {
    return pixels / Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  }

  public static sizeOf(shown: PaneHost<TerminalPanelComponent>): TerminalSize {
    const sent: unknown = shown.runtime.context.sent(TerminalNames.resizeMethod).at(-1);
    if (Object.isUndefined(sent))
      throw new Error("The pane has sent no size yet.");
    return TerminalResizeParams.fromJson(sent).size;
  }

  public static listOf(shown: PaneHost<TerminalPanelComponent>): HTMLElement | null {
    return shown.element.querySelector<HTMLElement>(`.${Resources.completionListClass}`);
  }

  public static rowsOf(shown: PaneHost<TerminalPanelComponent>): HTMLElement[] {
    return [...shown.element.querySelectorAll<HTMLElement>(`.${Resources.completionClass}`)];
  }

  public static labelsOf(shown: PaneHost<TerminalPanelComponent>): string[] {
    return CompletionLook.rowsOf(shown).map(t => t.querySelector(`.${Resources.completionLabelClass}`)?.textContent ?? String.empty);
  }

  public static resolve(color: string): string {
    const probe: HTMLElement = document.createElement("span");
    probe.style.forcedColorAdjust = "none";
    probe.style.color = color;
    document.body.append(probe);
    const value: string = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }

  public static sizeOfKit(name: string): number {
    const probe: HTMLElement = document.createElement("div");
    probe.style.height = `var(${name})`;
    document.body.append(probe);
    const height: number = probe.getBoundingClientRect().height;
    probe.remove();
    if (height === 0)
      throw new Error(`The kit has no size ${name}.`);
    return CompletionLook.rem(height);
  }

  public static get gap(): number {
    return CompletionLook.sizeOfKit("--nol-row-gap");
  }

  public static get rowSize(): number {
    return CompletionLook.sizeOfKit("--nol-row-height") + CompletionLook.gap;
  }

  public static optionsOf(count: number, label: (index: number) => string = index => `--all-${String(index).padStart(2, "0")}`): TerminalCompletionItem[] {
    return Array.from({ length: count }, (_, index) => new TerminalCompletionItem(label(index), label(index), TerminalCompletionKind.Option));
  }

  public static border(list: HTMLElement): number {
    return CompletionLook.rem(Number.parseFloat(getComputedStyle(list).borderTopWidth));
  }

  public static async listAsync(shown: PaneHost<TerminalPanelComponent>): Promise<HTMLElement> {
    shown.press(CompletionLook.tab);
    await vi.waitFor(() => expect(CompletionLook.listOf(shown)).not.toBeNull(), { timeout: DrawnWait.milliseconds });
    return CompletionLook.listOf(shown) ?? shown.element;
  }

  public async openAsync(mode: ModePreference, choices: readonly TerminalCompletionItem[] = CompletionLook.items, blockSize: string = "20rem",
    inlineSize: string = String.empty)
    : Promise<PaneHost<TerminalPanelComponent>> {
    await KitStylesheetFixture.ensureAsync();
    const shown: PaneHost<TerminalPanelComponent> = new PaneHost(TerminalPanelComponent, true);
    this.host = shown;
    shown.element.style.blockSize = blockSize;
    shown.element.style.inlineSize = inlineSize;
    shown.runtime.addSession("mine", "bash", "/work", null, false, true);
    shown.runtime.context.handlers.set(TerminalNames.completeMethod, async parameters =>
      new TerminalCompletion(TerminalCompleteParams.fromJson(parameters).cursor - 3, choices).toJson());
    const appearance: AppearanceService = TestBed.inject(AppearanceService);
    appearance.setModePreference(mode);
    appearance.setTypography(new Typography());
    TestBed.tick();
    await shown.attachedAsync();
    await vi.waitFor(() => expect(CompletionLook.sizeOf(shown).columns).toBeGreaterThan(0), { timeout: DrawnWait.milliseconds });
    shown.runtime.output("mine", 0, "$ ", [new TerminalInputMark(2, TerminalInputEdge.Start)]);
    shown.runtime.output("mine", 2, "ls --a");
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: 8 }),
      { timeout: DrawnWait.milliseconds });
    return shown;
  }

  public async resetAsync(): Promise<void> {
    await EmulatedMediaFixture.resetAsync();
    this.host?.fixture.destroy();
    this.host = null;
    AppearanceFixture.reset();
  }
}

describe("TerminalPaneComponent's completion list", () => {
  const modes: readonly ModePreference[] = [ModePreference.Light, ModePreference.Dark];
  const look: CompletionLook = new CompletionLook();

  afterEach(() => look.resetAsync());

  it.each(modes)("opens under the word's first cell in the kit's menu look, its rows as high as the kit's with their gap, the first one active, in %s mode", async mode => {
    const shown: PaneHost<TerminalPanelComponent> = await look.openAsync(mode);
    const list: HTMLElement = await CompletionLook.listAsync(shown);

    expect(shown.runtime.context.sent(TerminalNames.completeMethod)).toEqual([{ sessionId: "mine", line: "ls --a", cursor: 6, asksShell: true }]);
    expect(CompletionLook.labelsOf(shown)).toEqual(["--all", "--almost-all", "--author"]);
    expect(CompletionLook.rowsOf(shown).map(t => t.querySelector(`.${Resources.completionKindClass}`)?.textContent)).toEqual(["Option", "Option", "Option"]);
    const screen: DOMRect = shown.screen.getBoundingClientRect();
    const size: TerminalSize = CompletionLook.sizeOf(shown);
    const cellWidth: number = screen.width / size.columns;
    const cellHeight: number = screen.height / size.rows;
    const box: DOMRect = list.getBoundingClientRect();
    expect(CompletionLook.rem(box.left - screen.left)).toBeCloseTo(CompletionLook.rem(5 * cellWidth), 2);
    expect(CompletionLook.rem(box.top - screen.top)).toBeCloseTo(CompletionLook.rem(cellHeight), 2);
    const style: CSSStyleDeclaration = getComputedStyle(list);
    expect(style.backgroundColor).toBe(CompletionLook.resolve("var(--nol-menu)"));
    expect(style.borderTopColor).toBe(CompletionLook.resolve("var(--nol-menu-border)"));
    expect(CompletionLook.rem(Number.parseFloat(style.paddingTop))).toBeCloseTo(0.25, 3);
    const rowSize: number = CompletionLook.rowSize;
    const rows: DOMRect[] = CompletionLook.rowsOf(shown).map(t => t.getBoundingClientRect());
    for (const [index, row] of rows.entries()) {
      expect(CompletionLook.rem(row.height)).toBeCloseTo(rowSize, 3);
      expect(CompletionLook.rem(row.top - box.top)).toBeCloseTo(CompletionLook.rem(1) + 0.25 + rowSize * index, 2);
      expect(CompletionLook.rem(row.left - box.left)).toBeCloseTo(CompletionLook.rem(1), 2);
      expect(CompletionLook.rem(box.right - row.right)).toBeCloseTo(CompletionLook.rem(1), 2);
    }
    const first: HTMLElement | undefined = CompletionLook.rowsOf(shown)[0];
    const label: DOMRect | undefined = first?.querySelector(`.${Resources.completionLabelClass}`)?.getBoundingClientRect();
    expect(CompletionLook.rem((label?.left ?? 0) - (rows[0]?.left ?? 0))).toBeCloseTo(0.75, 2);
    const fill: CSSStyleDeclaration = getComputedStyle(first ?? list, "::before");
    expect(fill.backgroundColor).toBe(CompletionLook.resolve("var(--nol-hover)"));
    const halfGap: number = CompletionLook.gap / 2;
    expect([fill.top, fill.bottom, fill.left, fill.right].map(t => CompletionLook.rem(Number.parseFloat(t)))).toEqual([halfGap, halfGap, 0.25, 0.25]);
    expect(getComputedStyle(CompletionLook.rowsOf(shown)[1] ?? list, "::before").backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(shown.textarea.getAttribute("aria-activedescendant")).toBe(first?.id);
    expect(list.role).toBe("listbox");
  });

  it("marks the active row with a 2-pixel Highlight outline while forced colors are on", async () => {
    const shown: PaneHost<TerminalPanelComponent> = await look.openAsync(ModePreference.Light);
    await CompletionLook.forcedColorsAsync("active");
    await CompletionLook.listAsync(shown);

    const fill: CSSStyleDeclaration = getComputedStyle(CompletionLook.rowsOf(shown)[0] ?? shown.element, "::before");
    expect(fill.outlineStyle).toBe("solid");
    expect(fill.outlineWidth).toBe("2px");
    expect(fill.outlineColor).toBe(CompletionLook.resolve("Highlight"));
    expect(getComputedStyle(CompletionLook.rowsOf(shown)[1] ?? shown.element, "::before").outlineStyle).toBe("none");
  });

  it("is 14rem wide, its least, for short choices", async () => {
    const shown: PaneHost<TerminalPanelComponent> = await look.openAsync(ModePreference.Light, CompletionLook.optionsOf(2, index => `--a${index}`));
    expect(CompletionLook.rem((await CompletionLook.listAsync(shown)).getBoundingClientRect().width)).toBeCloseTo(14, 2);
  });

  it("is 40rem wide, its most, for a choice longer than that, without scrolling sideways", async () => {
    const shown: PaneHost<TerminalPanelComponent> = await look.openAsync(ModePreference.Light, CompletionLook.optionsOf(1, () => `--a${"l".repeat(200)}`));
    const list: HTMLElement = await CompletionLook.listAsync(shown);
    expect(CompletionLook.rem(list.getBoundingClientRect().width)).toBeCloseTo(40, 2);
    expect(list.scrollWidth).toBe(list.clientWidth);
  });

  it("fills the room below the prompt in a pane of a few rows and scrolls the choices it can't show", async () => {
    const shown: PaneHost<TerminalPanelComponent> = await look.openAsync(ModePreference.Light, CompletionLook.items, "6rem");
    const list: HTMLElement = await CompletionLook.listAsync(shown);

    const room: DOMRect = (list.parentElement ?? list).getBoundingClientRect();
    const box: DOMRect = list.getBoundingClientRect();
    expect(CompletionLook.sizeOf(shown).rows).toBeLessThan(CompletionLook.items.length + 2);
    expect(CompletionLook.rem(room.bottom - box.bottom)).toBeCloseTo(0, 2);
    expect(CompletionLook.rem(box.height)).toBeLessThan(0.5 + CompletionLook.rowSize * CompletionLook.items.length);
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
  });

  it("holds more than twelve choices to twelve rows and scrolls the active one into view", async () => {
    const choices: TerminalCompletionItem[] = CompletionLook.optionsOf(20);
    const shown: PaneHost<TerminalPanelComponent> = await look.openAsync(ModePreference.Light, choices, "40rem");
    const list: HTMLElement = await CompletionLook.listAsync(shown);

    const shownHeight: number = 0.5 + CompletionLook.rowSize * 12;
    expect(CompletionLook.rowsOf(shown)).toHaveLength(20);
    expect(CompletionLook.rem(list.getBoundingClientRect().height)).toBeCloseTo(shownHeight + 2 * CompletionLook.border(list), 2);
    expect(CompletionLook.rem(list.clientHeight)).toBeCloseTo(shownHeight, 2);
    expect(list.scrollTop).toBe(0);

    for (let index: number = 0; index < 15; index++)
      shown.press({ key: "ArrowDown", code: "ArrowDown", keyCode: 40 });
    const active: HTMLElement | undefined = CompletionLook.rowsOf(shown)[15];
    expect(shown.textarea.getAttribute("aria-activedescendant")).toBe(active?.id);
    TestBed.tick();
    expect(list.scrollTop).toBeGreaterThan(0);
    const box: DOMRect = list.getBoundingClientRect();
    const row: DOMRect = (active ?? list).getBoundingClientRect();
    expect(CompletionLook.rem(row.top - box.top)).toBeGreaterThanOrEqual(CompletionLook.border(list));
    expect(CompletionLook.rem(row.bottom - box.top)).toBeCloseTo(CompletionLook.border(list) + shownHeight, 2);
  });

  it("opens above the cursor's row when the pane has no room below, kept inside the pane's end", async () => {
    const shown: PaneHost<TerminalPanelComponent> = await look.openAsync(ModePreference.Light);
    const size: TerminalSize = CompletionLook.sizeOf(shown);
    shown.runtime.output("mine", 8, `${"\r\n".repeat(size.rows)}$ `, [new TerminalInputMark(10 + 2 * size.rows, TerminalInputEdge.Start)]);
    const typed: string = `${"x ".repeat(Math.floor(size.columns / 2) - 4)}--a`;
    shown.runtime.output("mine", 10 + 2 * size.rows, typed);
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: 10 + 2 * size.rows + typed.length }),
      { timeout: DrawnWait.milliseconds });
    const list: HTMLElement = await CompletionLook.listAsync(shown);

    const pane: DOMRect = (shown.element.querySelector(".nol-terminal-pane-screen") ?? list).getBoundingClientRect();
    const screen: DOMRect = shown.screen.getBoundingClientRect();
    const cellHeight: number = screen.height / size.rows;
    const box: DOMRect = list.getBoundingClientRect();
    expect(CompletionLook.rem(screen.top + (size.rows - 1) * cellHeight - box.bottom)).toBeCloseTo(0, 2);
    expect(CompletionLook.rem(pane.right - box.right)).toBeGreaterThanOrEqual(0);
    expect(CompletionLook.rem(box.top - pane.top)).toBeGreaterThanOrEqual(0);
  });
});
