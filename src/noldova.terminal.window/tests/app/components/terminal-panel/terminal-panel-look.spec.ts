/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { ApplicationRef, createComponent, EnvironmentInjector, type ComponentRef } from "@angular/core";
import { TestBed } from "@angular/core/testing";

import { TerminalNames, TerminalResizeParams, type TerminalSize } from "@noldova/terminal.protocol";
import { DefaultTheme, PanelCardComponent, ThemeMode, type Theme } from "@noldova/ui.components.angular";
import { AppearanceFixture, KitStylesheetFixture } from "@noldova/ui.components.angular/testing";
import { Terminal, type IDisposable } from "@xterm/xterm";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { TerminalPanelComponent } from "../../../../src/app/components/terminal-panel/terminal-panel.component.ts";
import type { TerminalAppearance } from "../../../../src/app/models/terminal-appearance.ts";
import { TerminalBroadcast } from "../../../../src/app/services/terminal-broadcast.ts";
import { TerminalThemeReader } from "../../../../src/app/services/terminal-theme-reader.ts";
import { Resources } from "../../../../src/resources.ts";
import { Contrast } from "../../../../tests/fixtures/contrast.fixture.ts";
import { DrawnWait } from "../../../../tests/fixtures/drawn-wait.fixture.ts";
import { EmulatedMediaFixture } from "../../../../tests/fixtures/emulated-media.fixture.ts";
import { PaneHost } from "../../../../tests/fixtures/pane-host.fixture.ts";
import { ScreenShot } from "../../../../tests/fixtures/screen-shot.fixture.ts";

class Area {
  public readonly width: number;
  public readonly height: number;

  public constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
}

class SquareColors {
  public readonly text: string;
  public readonly background: string;

  public constructor(text: string, background: string) {
    this.text = text;
    this.background = background;
  }
}

class DrawnCells {
  public readonly pixels: readonly string[];
  public readonly next: readonly string[];
  public readonly reference: readonly string[];
  public readonly empty: string;
  public readonly edges: readonly string[];

  public constructor(pixels: readonly string[], next: readonly string[], reference: readonly string[], empty: string, edges: readonly string[]) {
    this.pixels = pixels;
    this.next = next;
    this.reference = reference;
    this.empty = empty;
    this.edges = edges;
  }
}

class DrawnSquares {
  public readonly drawnAsync: (name: string) => Promise<DrawnCells>;
  public readonly select: () => void;
  public readonly blur: () => void;

  public constructor(drawnAsync: (name: string) => Promise<DrawnCells>, select: () => void, blur: () => void) {
    this.drawnAsync = drawnAsync;
    this.select = select;
    this.blur = blur;
  }
}

class ForcedDrawn {
  public readonly own: boolean;
  public readonly text: boolean;
  public readonly empty: string;

  public constructor(own: boolean, text: boolean, empty: string) {
    this.own = own;
    this.text = text;
    this.empty = empty;
  }
}

class CursorCell {
  public readonly hasCursor: boolean;
  public readonly character: string | undefined;

  public constructor(hasCursor: boolean, character: string | undefined) {
    this.hasCursor = hasCursor;
    this.character = character;
  }
}

class UnselectedLine {
  public readonly hasReferenceText: boolean;
  public readonly isDrawn: boolean;
  public readonly isTextInFirst: boolean;
  public readonly isTextInNext: boolean;
  public readonly edges: readonly string[];

  public constructor(hasReferenceText: boolean, isDrawn: boolean, isTextInFirst: boolean, isTextInNext: boolean, edges: readonly string[]) {
    this.hasReferenceText = hasReferenceText;
    this.isDrawn = isDrawn;
    this.isTextInFirst = isTextInFirst;
    this.isTextInNext = isTextInNext;
    this.edges = edges;
  }
}

class SelectedLine {
  public readonly isTextInFirst: boolean;
  public readonly isTextInNext: boolean;
  public readonly hasKitText: boolean;
  public readonly empty: string;
  public readonly edges: readonly string[];

  public constructor(isTextInFirst: boolean, isTextInNext: boolean, hasKitText: boolean, empty: string, edges: readonly string[]) {
    this.isTextInFirst = isTextInFirst;
    this.isTextInNext = isTextInNext;
    this.hasKitText = hasKitText;
    this.empty = empty;
    this.edges = edges;
  }
}

class BackgroundCase {
  public readonly mode: ThemeMode;
  public readonly color: "window" | "panel";

  public constructor(mode: ThemeMode, color: "window" | "panel") {
    this.mode = mode;
    this.color = color;
  }
}

class TerminalColorsCase {
  public readonly name: string;
  public readonly themeName: string;
  public readonly mode: ThemeMode;
  public readonly forcedColors: "none" | "active";
  public readonly kitTheme: Theme;

  public constructor(name: string, themeName: string, mode: ThemeMode, forcedColors: "none" | "active", kitTheme: Theme) {
    this.name = name;
    this.themeName = themeName;
    this.mode = mode;
    this.forcedColors = forcedColors;
    this.kitTheme = kitTheme;
  }
}

class ThemeCase {
  public readonly name: string;
  public readonly mode: ThemeMode;
  public readonly theme: Theme;

  public constructor(name: string, mode: ThemeMode, theme: Theme) {
    this.name = name;
    this.mode = mode;
    this.theme = theme;
  }
}

class DimmedCase {
  public readonly scheme: "light" | "dark";
  public readonly share: number;

  public constructor(scheme: "light" | "dark", share: number) {
    this.scheme = scheme;
    this.share = share;
  }
}

class PanelSquares {
  public static async drawAsync(shown: PaneHost<TerminalPanelComponent>, screenshots: string, reference?: SquareColors): Promise<DrawnSquares> {
    shown.runtime.addSession("mine", "bash", "/work", null, false, true);
    await shown.attachedAsync();
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.resizeMethod)).not.toHaveLength(0), { timeout: DrawnWait.milliseconds });
    const squares: string = `\u001b[31m■■\u001b[0m${Object.isUndefined(reference)
      ? String.empty
      : `\r\n\r\n${PanelSquares.sgr(38, reference.text)}${PanelSquares.sgr(48, reference.background)}■■\u001b[0m`}`;
    shown.runtime.output("mine", 0, squares);
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: squares.length }),
      { timeout: DrawnWait.milliseconds });
    await PanelSquares.framesAsync();
    const size: TerminalSize = PanelSquares.sizeOf(shown);
    const screen: DOMRect = shown.screen.getBoundingClientRect();
    const cell: Area = new Area(screen.width / size.columns, screen.height / size.rows);
    return new DrawnSquares(
      async name => {
        const shot: ScreenShot = await ScreenShot.takeAsync(shown.element, `${screenshots}/${name}.png`);
        const middle: number = screen.left + cell.width * 5.5;
        return new DrawnCells(PanelSquares.cellPixels(shot, screen, cell, 0, 0), PanelSquares.cellPixels(shot, screen, cell, 1, 0),
          PanelSquares.cellPixels(shot, screen, cell, 0, 2), shot.at(middle, screen.top + cell.height / 2), [
          shot.at(middle, screen.top + shot.step * 2),
          shot.at(middle, screen.top + cell.height - shot.step * 2),
          shot.at(middle, screen.top + cell.height + shot.step * 2),
          shot.at(screen.left + cell.width * (size.columns - 0.5), screen.top + cell.height / 2)
        ]);
      },
      () => {
        shown.textarea.focus();
        for (const type of ["mousedown", "mouseup"])
          shown.screen.dispatchEvent(new MouseEvent(type, {
            bubbles: true, cancelable: true, detail: 3, button: 0, clientX: screen.left + cell.width / 2, clientY: screen.top + cell.height / 2
          }));
      },
      () => shown.textarea.blur()
    );
  }

  public static framesAsync(): Promise<void> {
    return new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }

  public static sizeOf(shown: PaneHost<TerminalPanelComponent>): TerminalSize {
    return TerminalResizeParams.fromJson(shown.runtime.context.sent(TerminalNames.resizeMethod).at(-1) ?? null).size;
  }

  private static sgr(code: number, color: string): string {
    return `\u001b[${code};2;${(color.match(/\d+/gu) ?? []).slice(0, 3).join(";")}m`;
  }

  private static cellPixels(shot: ScreenShot, screen: DOMRect, cell: Area, column: number, row: number): string[] {
    return shot.inside(screen.left + cell.width * column, screen.top + cell.height * row, cell.width, cell.height);
  }
}

describe("TerminalPanelComponent in the kit's look", () => {
  const screenshots: string = "../../../../../../_build/window/screenshots";
  const colors: readonly string[] = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
  const swatches = (first: number): string => colors.map((t, i) => `\u001b[${first + i}m${t}\u001b[0m`).join(" ");
  const output: string = [
    "\u001b[1;32mperson\u001b[0m:\u001b[1;34m~/work\u001b[0m$ ls",
    "\u001b[1;34msrc\u001b[0m  \u001b[1;34mtests\u001b[0m  \u001b[1;32mbuild.sh\u001b[0m  README.md",
    `\u001b[1;32mperson\u001b[0m:\u001b[1;34m~/work\u001b[0m$ ${swatches(30)}`,
    swatches(90),
    "\u001b[1;32mperson\u001b[0m:\u001b[1;34m~/work\u001b[0m$ exit"
  ]
    .join("\r\n");
  const clear: string = "rgba(0, 0, 0, 0)";
  const windowBackground = (): string => getComputedStyle(document.body).backgroundColor;
  let host: PaneHost<TerminalPanelComponent> | null = null;
  let surface: HTMLElement | null = null;
  let card: ComponentRef<PanelCardComponent> | null = null;
  const inside = (inner: DOMRect, outer: DOMRect): boolean =>
    inner.left >= outer.left && inner.top >= outer.top && inner.right <= outer.right && inner.bottom <= outer.bottom;

  const forcedColorsAsync = async (value: string, motion: string = "no-preference", scheme: string = "light"): Promise<void> => {
    await EmulatedMediaFixture.emulateAsync("prefers-color-scheme", scheme);
    await EmulatedMediaFixture.emulateAsync("prefers-reduced-motion", motion);
    await EmulatedMediaFixture.emulateAsync("forced-colors", value);
  };
  const resolve = (color: string): string => {
    const probe: HTMLElement = document.createElement("span");
    probe.style.forcedColorAdjust = "none";
    probe.style.color = color;
    document.body.append(probe);
    const value: string = getComputedStyle(probe).color;
    probe.remove();
    return value;
  };

  const scrollbarOf = (shown: PaneHost<TerminalPanelComponent>): HTMLElement =>
    shown.element.querySelector<HTMLElement>("nol-terminal-pane .nol-terminal-pane-scrollbar") ?? shown.element;

  const syncedAsync = (shown: PaneHost<TerminalPanelComponent>, lines: number): Promise<void> => vi.waitFor(() => {
    const scroller: HTMLElement = scrollbarOf(shown);
    const range: HTMLElement = PaneHost.find(scroller, ":scope > div", HTMLElement);
    expect(range.getBoundingClientRect().height).toBeCloseTo(scroller.clientHeight / PanelSquares.sizeOf(shown).rows * lines, 0);
    expect(scroller.scrollTop).toBeCloseTo(scroller.scrollHeight - scroller.clientHeight, 0);
  }, { timeout: DrawnWait.milliseconds });

  const shotAsync = (element: HTMLElement, name: string): Promise<ScreenShot> => ScreenShot.takeAsync(element, `${screenshots}/${name}.png`);

  const drawnAsync = async (element: HTMLElement, x: number, y: number, name: string): Promise<string> => (await shotAsync(element, name)).at(x, y);

  const plainRowAsync = async (pane: HTMLElement): Promise<number> => {
    const fontFamily: string = getComputedStyle(pane).getPropertyValue("--nol-font-mono").trim();
    const element: HTMLElement = document.createElement("div");
    document.body.append(element);
    const terminal: Terminal = new Terminal({ fontFamily, fontSize: 12, lineHeight: 1 });
    try {
      const rendered: Promise<void> = new Promise<void>(resolve => {
        const listener: IDisposable = terminal.onRender(() => {
          listener.dispose();
          resolve();
        });
      });
      terminal.open(element);
      await rendered;
      return (element.querySelector(".xterm-screen")?.getBoundingClientRect().height ?? 0) / terminal.rows;
    }
    finally {
      terminal.dispose();
      element.remove();
    }
  };

  afterEach(async () => {
    await EmulatedMediaFixture.resetAsync();
    host?.fixture.destroy();
    host = null;
    card?.destroy();
    card = null;
    surface?.remove();
    surface = null;
    AppearanceFixture.reset();
  });

  it.each(AppearanceFixture.modes)("draws a running and an ended shell on the window's background, painting none of its own, in %s mode, inset 6 by 10 pixels with lines 1.3 apart", async mode => {
    await KitStylesheetFixture.ensureAsync();
    AppearanceFixture.apply(DefaultTheme.theme, mode);
    const shown: PaneHost<TerminalPanelComponent> = new PaneHost(TerminalPanelComponent, true);
    host = shown;
    shown.runtime.addSession("mine", "bash", "/work", null, false, true);
    await shown.attachedAsync();
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.resizeMethod)).not.toHaveLength(0), { timeout: DrawnWait.milliseconds });
    shown.runtime.output("mine", 0, output);
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.ackMethod).at(-1))
      .toEqual({ sessionId: "mine", paneId: expect.any(String), offset: output.length }),
      { timeout: DrawnWait.milliseconds });
    await PanelSquares.framesAsync();
    await page.screenshot({ element: shown.element, path: `${screenshots}/terminal-panel-running-${mode.toLowerCase()}.png` });
    const size: TerminalSize = PanelSquares.sizeOf(shown);
    const row: number = shown.screen.getBoundingClientRect().height / size.rows;
    shown.runtime.exitSession("mine", 0);
    await vi.waitFor(() => expect(shown.element.querySelector("nol-terminal-pane .nol-terminal-pane-ended button")).not.toBeNull(),
      { timeout: DrawnWait.milliseconds });
    await vi.waitFor(() => expect(shown.screen.getBoundingClientRect().bottom)
      .toBeLessThanOrEqual(shown.element.querySelector("nol-terminal-pane .nol-terminal-pane-ended")?.getBoundingClientRect().top ?? 0),
        { timeout: DrawnWait.milliseconds });
    await PanelSquares.framesAsync();
    const paneElement: HTMLElement = shown.element.querySelector<HTMLElement>("nol-terminal-pane") ?? shown.element;
    const panel: DOMRect = shown.element.getBoundingClientRect();
    const pane: DOMRect = paneElement.getBoundingClientRect();
    const screen: DOMRect = shown.screen.getBoundingClientRect();
    const stripElement: HTMLElement = shown.element.querySelector<HTMLElement>("nol-terminal-pane .nol-terminal-pane-ended") ?? shown.element;
    const strip: DOMRect = stripElement.getBoundingClientRect();
    const stripStyle: CSSStyleDeclaration = getComputedStyle(stripElement);
    const text: DOMRect = (stripElement.querySelector<HTMLElement>(".nol-terminal-pane-ended-text") ?? stripElement).getBoundingClientRect();
    const button: DOMRect = (stripElement.querySelector<HTMLElement>("button") ?? stripElement).getBoundingClientRect();
    const viewport: HTMLElement = shown.element.querySelector<HTMLElement>("nol-terminal-pane .xterm-viewport") ?? shown.element;
    const plainRow: number = await plainRowAsync(paneElement);

    expect([getComputedStyle(shown.element).backgroundColor, getComputedStyle(paneElement).backgroundColor]).toEqual([clear, clear]);
    expect(await drawnAsync(shown.element, screen.left + 4, screen.bottom - 4, `terminal-panel-ended-background-${mode.toLowerCase()}`))
      .toBe(windowBackground());
    expect(screen.width).toBeGreaterThan(0);
    expect(screen.height).toBeGreaterThan(0);
    expect(inside(screen, panel)).toBe(true);
    expect(strip.height).toBeGreaterThan(0);
    expect(size.columns).toBeGreaterThan(1);
    expect(size.rows).toBeGreaterThan(1);
    expect([Math.round(screen.left - pane.left), Math.round(screen.top - pane.top)]).toEqual([10, 6]);
    expect(strip.top).toBeGreaterThanOrEqual(screen.bottom);
    expect([Math.round(strip.left - panel.left), Math.round(panel.right - strip.right), Math.round(panel.bottom - strip.bottom)]).toEqual([0, 0, 0]);
    expect([Math.round(text.left - strip.left), Math.round(strip.right - button.right)]).toEqual([12, 12]);
    expect([stripStyle.borderTopWidth, stripStyle.borderTopStyle]).toEqual(["0px", "none"]);
    const buttonStyle: CSSStyleDeclaration = getComputedStyle(stripElement.querySelector<HTMLElement>("button") ?? stripElement);
    expect([buttonStyle.backgroundColor, buttonStyle.borderTopWidth, buttonStyle.color]).toEqual([clear, "0px", resolve("var(--nol-text)")]);
    expect(getComputedStyle(viewport).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(row).toBeGreaterThan(plainRow);
    expect(row).toBe(12 * Number.parseFloat(getComputedStyle(paneElement).getPropertyValue("--nol-line-code")));
    await page.screenshot({ element: shown.element, path: `${screenshots}/terminal-panel-ended-${mode.toLowerCase()}.png` });

    const tallest: DOMRect = text.height >= button.height ? text : button;
    expect([Math.round(tallest.top - strip.top), Math.round(strip.bottom - tallest.bottom)]).toEqual([4, 4]);
    expect(Math.abs(text.top + text.bottom - button.top - button.bottom)).toBeLessThan(2);
    shown.element.style.inlineSize = `${text.width + button.width + 30}px`;
    const wrappedStrip: DOMRect = stripElement.getBoundingClientRect();
    const wrappedText: DOMRect = (stripElement.querySelector<HTMLElement>(".nol-terminal-pane-ended-text") ?? stripElement).getBoundingClientRect();
    const wrappedButton: DOMRect = (stripElement.querySelector<HTMLElement>("button") ?? stripElement).getBoundingClientRect();
    expect([Math.round(wrappedButton.top - wrappedText.bottom), Math.round(wrappedButton.left - wrappedStrip.left)]).toEqual([12, 12]);
  });

  it.each(AppearanceFixture.modes)("keeps its scrollbar at the kit's size and look at the pane's end edge from top to bottom, its thumb travelling all of it, running and ended, and fits the shell inside the text's inset, in %s mode", async mode => {
    await KitStylesheetFixture.ensureAsync();
    await forcedColorsAsync("none", "reduce");
    AppearanceFixture.apply(DefaultTheme.theme, mode);
    const shown: PaneHost<TerminalPanelComponent> = new PaneHost(TerminalPanelComponent, true);
    host = shown;
    shown.runtime.addSession("mine", "bash", "/work", null, false, true);
    await shown.attachedAsync();
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.resizeMethod)).not.toHaveLength(0), { timeout: DrawnWait.milliseconds });
    const lines: string = Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\r\n");
    shown.runtime.output("mine", 0, lines);
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: lines.length }),
      { timeout: DrawnWait.milliseconds });
    await syncedAsync(shown, 80);
    const rem: number = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const boxElement: HTMLElement = shown.element.querySelector<HTMLElement>("nol-terminal-pane .nol-terminal-pane-screen") ?? shown.element;
    const scroller: HTMLElement = scrollbarOf(shown);
    const inRem = (pixels: number): number => Math.round(pixels / rem * 1000) / 1000 + 0;
    const slideAsync = async (key: "PageUp" | "PageDown"): Promise<void> => {
      const rows: number = PanelSquares.sizeOf(shown).rows;
      const page: number = scroller.clientHeight / rows * Math.max(rows - 1, 1);
      const presses: number = Math.ceil((scroller.scrollHeight - scroller.clientHeight) / page);
      const atTarget = (): boolean => Math.abs(scroller.scrollTop - (key === "PageUp" ? 0 : scroller.scrollHeight - scroller.clientHeight)) < 0.5;
      let seen: number = scroller.scrollTop;
      const scrolled = (): void => {
        seen = scroller.scrollTop;
      };
      scroller.addEventListener("scroll", scrolled);
      for (let i: number = 0; i < presses; i++)
        shown.press({ key, code: key, keyCode: key === "PageUp" ? 33 : 34, shiftKey: true });
      try {
        await vi.waitFor(() => expect([seen, atTarget()]).toEqual([scroller.scrollTop, true]), { timeout: DrawnWait.milliseconds });
      } finally {
        scroller.removeEventListener("scroll", scrolled);
      }
    };
    const edgesOf = (bar: DOMRect, box: DOMRect): number[] => [bar.right - box.right, bar.top - box.top, bar.bottom - box.bottom].map(t => inRem(t));
    const flush: unknown[] = [expect.closeTo(0, 1), expect.closeTo(0, 1), expect.closeTo(0, 1)];
    const travelOf = (): number => Math.round(scroller.scrollTop / (scroller.scrollHeight - scroller.clientHeight) * 1000) / 1000;
    const size: TerminalSize = PanelSquares.sizeOf(shown);
    const box: DOMRect = boxElement.getBoundingClientRect();
    const bar: DOMRect = scroller.getBoundingClientRect();
    const screen: DOMRect = shown.screen.getBoundingClientRect();
    const cell: Area = new Area(screen.width / size.columns, screen.height / size.rows);
    const room: Area = new Area(box.width - 1.25 * rem - Resources.changesMarkReservedColumns * cell.width, box.height - 0.75 * rem);
    await userEvent.hover(boxElement);
    await slideAsync("PageDown");
    const atEnd: number = travelOf();
    await slideAsync("PageUp");
    const atStart: number = travelOf();

    expect(inRem(bar.width)).toBe(0.375);
    expect(edgesOf(bar, box)).toEqual(flush);
    expect(scroller.scrollHeight / scroller.clientHeight).toBeCloseTo(80 / size.rows, 1);
    expect([atEnd, atStart]).toEqual([1, 0]);

    scroller.removeAttribute("data-nol-scrolling");
    const hovered: string = getComputedStyle(scroller).getPropertyValue("--nol-scroll-thumb");
    await userEvent.unhover(boxElement);
    await vi.waitFor(() => expect(boxElement.matches(":hover")).toBe(false), { timeout: DrawnWait.milliseconds });

    expect([hovered, getComputedStyle(scroller).getPropertyValue("--nol-scroll-thumb")]).toEqual([resolve("var(--nol-scrollbar)"), clear]);
    expect([inRem(screen.left - box.left), inRem(screen.top - box.top)]).toEqual([0.625, 0.375]);
    expect(screen.width).toBeLessThanOrEqual(room.width + 0.5);
    expect(screen.width + cell.width).toBeGreaterThan(room.width - 0.5);
    expect(screen.height).toBeLessThanOrEqual(room.height + 0.5);
    expect(screen.height + cell.height).toBeGreaterThan(room.height - 0.5);

    shown.runtime.exitSession("mine", 0);
    await vi.waitFor(() => expect(shown.element.querySelector("nol-terminal-pane .nol-terminal-pane-ended button")).not.toBeNull(),
      { timeout: DrawnWait.milliseconds });
    await vi.waitFor(() => expect(boxElement.getBoundingClientRect().bottom)
      .toBeLessThanOrEqual(shown.element.querySelector("nol-terminal-pane .nol-terminal-pane-ended")?.getBoundingClientRect().top ?? 0),
        { timeout: DrawnWait.milliseconds });
    await vi.waitFor(() => expect(scroller.getBoundingClientRect().bottom).toBeCloseTo(boxElement.getBoundingClientRect().bottom, 0),
      { timeout: DrawnWait.milliseconds });
    const range: HTMLElement = PaneHost.find(scroller, ":scope > div", HTMLElement);
    await vi.waitFor(() => {
      const rows: number = Math.round(shown.screen.getBoundingClientRect().height / cell.height);
      expect([rows > 0, rows < size.rows]).toEqual([true, true]);
      expect(range.getBoundingClientRect().height).toBeCloseTo(scroller.clientHeight / rows * 80, 0);
    }, { timeout: DrawnWait.milliseconds });
    const ended: DOMRect = boxElement.getBoundingClientRect();
    const endedBar: DOMRect = scroller.getBoundingClientRect();
    const strip: DOMRect = shown.element.querySelector<HTMLElement>("nol-terminal-pane .nol-terminal-pane-ended")?.getBoundingClientRect() ?? new DOMRect();
    await slideAsync("PageDown");
    const endedAtEnd: number = travelOf();
    await slideAsync("PageUp");
    const endedAtStart: number = travelOf();

    expect(ended.height).toBeLessThan(box.height);
    expect(edgesOf(endedBar, ended)).toEqual(flush);
    expect(endedBar.bottom).toBeLessThanOrEqual(strip.top + 0.5);
    expect([endedAtEnd, endedAtStart]).toEqual([1, 0]);
  });

  it("scrolls through all of its lines when its scrollbar takes the bar's whole width, as Windows' classic scrollbar does", async () => {
    await KitStylesheetFixture.ensureAsync();
    await forcedColorsAsync("none", "reduce");
    AppearanceFixture.apply(DefaultTheme.theme, ThemeMode.Light);
    const shown: PaneHost<TerminalPanelComponent> = new PaneHost(TerminalPanelComponent, true);
    host = shown;
    shown.runtime.addSession("mine", "bash", "/work", null, false, true);
    await shown.attachedAsync();
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.resizeMethod)).not.toHaveLength(0), { timeout: DrawnWait.milliseconds });
    const scroller: HTMLElement = scrollbarOf(shown);
    scroller.style.inlineSize = "0";
    const lines: string = Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\r\n");
    shown.runtime.output("mine", 0, lines);
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: lines.length }),
      { timeout: DrawnWait.milliseconds });
    await syncedAsync(shown, 80);
    const range: HTMLElement = PaneHost.find(scroller, ":scope > div", HTMLElement);
    const rows: number = PanelSquares.sizeOf(shown).rows;

    expect([scroller.clientWidth, range.getBoundingClientRect().width]).toEqual([0, 1]);
    expect(scroller.scrollHeight).toBe(Math.round(range.getBoundingClientRect().height));
    expect(scroller.scrollHeight / scroller.clientHeight).toBeCloseTo(80 / rows, 1);
    expect(scroller.scrollTop).toBeCloseTo(scroller.scrollHeight - scroller.clientHeight, 0);
  });

  it("keeps its scrollbar at the kit's size at the pane's end edge from top to bottom while forced colors are on", async () => {
    await KitStylesheetFixture.ensureAsync();
    AppearanceFixture.apply(DefaultTheme.theme, ThemeMode.Light);
    const shown: PaneHost<TerminalPanelComponent> = new PaneHost(TerminalPanelComponent, true);
    host = shown;
    shown.runtime.addSession("mine", "bash", "/work", null, false, true);
    await shown.attachedAsync();
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.resizeMethod)).not.toHaveLength(0), { timeout: DrawnWait.milliseconds });
    const lines: string = Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\r\n");
    shown.runtime.output("mine", 0, lines);
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: lines.length }),
      { timeout: DrawnWait.milliseconds });
    await forcedColorsAsync("active");
    await syncedAsync(shown, 80);
    const rem: number = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const scroller: HTMLElement = scrollbarOf(shown);
    const box: DOMRect = shown.element.querySelector<HTMLElement>("nol-terminal-pane .nol-terminal-pane-screen")?.getBoundingClientRect() ?? new DOMRect();
    const bar: DOMRect = scroller.getBoundingClientRect();

    expect([bar.width / rem, bar.right - box.right, bar.top - box.top, bar.bottom - box.bottom]).toEqual([0.375, 0, 0, 0]);
    expect(scroller.scrollTop).toBeCloseTo(scroller.scrollHeight - scroller.clientHeight, 0);
  });

  it.each(AppearanceFixture.modes)("marks a pane whose input it broadcasts with a line of the accent color along its top below the tab row, one border wide, its corners rounded as the tab headers', and asks its tab group to draw the sides and bottom over the panel's own border, in %s mode", async mode => {
    await KitStylesheetFixture.ensureAsync();
    await forcedColorsAsync("none", "reduce");
    AppearanceFixture.apply(DefaultTheme.theme, mode);
    const shown: PaneHost<TerminalPanelComponent> = new PaneHost(TerminalPanelComponent, true);
    host = shown;
    const tabRow: HTMLElement = document.createElement("div");
    tabRow.style.blockSize = "2rem";
    const placed: ComponentRef<PanelCardComponent> = createComponent(PanelCardComponent, { environmentInjector: TestBed.inject(EnvironmentInjector),
      projectableNodes: [[tabRow, shown.element]] });
    card = placed;
    TestBed.inject(ApplicationRef).attachView(placed.hostView);
    const outline: HTMLElement = placed.location.nativeElement;
    outline.style.inlineSize = "fit-content";
    document.body.append(outline);
    placed.changeDetectorRef.detectChanges();
    shown.runtime.addSession("mine", "bash", "/work", null, false, true);
    await shown.attachedAsync();
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.resizeMethod)).not.toHaveLength(0), { timeout: DrawnWait.milliseconds });
    const screen: HTMLElement = PaneHost.find(shown.element, "nol-terminal-pane .nol-terminal-pane-screen", HTMLElement);
    const box: DOMRect = screen.getBoundingClientRect();
    const panel: DOMRect = outline.getBoundingClientRect();
    const panelStyle: CSSStyleDeclaration = getComputedStyle(outline);
    const edge: number = Number.parseFloat(panelStyle.borderBottomWidth);
    const header: HTMLElement = document.createElement("div");
    header.style.borderRadius = "var(--nol-radius-small)";
    document.body.append(header);
    const kit: string = getComputedStyle(header).borderTopLeftRadius;
    header.remove();
    const radius: number = Number.parseFloat(kit);
    const inner: number = Number.parseFloat(panelStyle.borderBottomLeftRadius) - edge;
    const corners: readonly (readonly [number, number, number, number, number])[] = [[box.left, box.top, 1, 1, radius], [box.right, box.top, -1, 1, radius],
      [box.left, box.bottom, 1, -1, inner], [box.right, box.bottom, -1, -1, inner]];
    const marks = async (name: string): Promise<string[]> => {
      await PanelSquares.framesAsync();
      const shot: ScreenShot = await shotAsync(outline, name);
      return [shot.at(box.left + 0.5, box.top + box.height / 2), shot.at(box.left + box.width / 2, box.top + 0.5), shot.at(box.right - 0.5, box.top + box.height / 2),
        shot.at(box.left + box.width / 2, box.bottom - 0.5), shot.at(box.left + 1.5, box.top + box.height / 2),
        ...corners.flatMap(([x, y, dx, dy, round]) => [shot.at(x + dx * 0.5, y + dy * 0.5), shot.at(x + dx * 0.5, y + dy * (round + 2.5)),
          shot.at(x + dx * (round + 2.5), y + dy * 0.5)])];
    };
    const arcs = async (name: string): Promise<string[]> => {
      const shot: ScreenShot = await shotAsync(outline, name);
      return corners.slice(2).map(([x, y, dx, dy, round]) => shot.at(x + dx * (round - (round - 0.5) * Math.SQRT1_2), y + dy * (round - (round - 0.5) * Math.SQRT1_2)));
    };
    const background: string = resolve(panelStyle.backgroundColor);
    const accent: string = resolve("var(--nol-accent)");
    const channelsOf = (color: string): number[] => color.match(/\d+/gu)?.map(Number) ?? [];
    const snap = (color: string): string => channelsOf(color).every((t, index) => Math.abs(t - (channelsOf(accent)[index] ?? 0)) <= 2) ? accent : color;
    const before: string[] = await marks(`terminal-panel-broadcast-off-${mode.toLowerCase()}`);
    const arcsBefore: string[] = await arcs(`terminal-panel-broadcast-arcs-off-${mode.toLowerCase()}`);

    const leave: () => void = TerminalBroadcast.shared.join("look-other", { enterLineAsync: () => Promise.resolve(true) });
    onTestFinished(leave);
    TerminalBroadcast.shared.pickAll();
    await shown.settleAsync();
    const picked: string[] = (await marks(`terminal-panel-broadcast-on-${mode.toLowerCase()}`)).map(snap);
    const arcsPicked: string[] = await arcs(`terminal-panel-broadcast-arcs-on-${mode.toLowerCase()}`);
    const style: CSSStyleDeclaration = getComputedStyle(screen, "::after");
    const after: string[] = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius, style.blockSize,
      style.borderBottomWidth];
    const edges: readonly unknown[] = shown.runtime.context.activeCallsOf("showViewAccentEdge");
    TerminalBroadcast.shared.stop();
    await shown.settleAsync();

    expect([box.left - panel.left, panel.right - box.right, panel.bottom - box.bottom, box.top - panel.top > edge]).toEqual([edge, edge, edge, true]);
    expect([radius > 0, inner > radius, ...after]).toEqual([true, true, kit, kit, "0px", "0px", kit, "0px"]);
    expect([edges, shown.runtime.context.activeCallsOf("showViewAccentEdge")]).toEqual([[["terminal.panel", ["Start", "End", "Bottom"], undefined, "Content"]], []]);
    const outside: readonly number[] = [11, 14];
    expect(before.filter((_, index) => !outside.includes(index))).toEqual(Array.from({ length: 15 }, () => background));
    expect(arcsBefore).toEqual([background, background]);
    expect(picked).toEqual([background, accent, background, background, background, background, background, accent, background, background, accent, before[11],
      background, background, before[14], background, background]);
    expect(arcsPicked).toEqual([background, background]);
  });

  it("draws the panel, the pane and the terminal's cells on Canvas while forced colors are on", async () => {
    await KitStylesheetFixture.ensureAsync();
    AppearanceFixture.apply(DefaultTheme.theme, ThemeMode.Dark);
    const shown: PaneHost<TerminalPanelComponent> = new PaneHost(TerminalPanelComponent, true);
    host = shown;
    shown.runtime.addSession("mine", "bash", "/work", null, false, true);
    await shown.attachedAsync();
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.resizeMethod)).not.toHaveLength(0), { timeout: DrawnWait.milliseconds });
    shown.runtime.output("mine", 0, output);
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: output.length }),
      { timeout: DrawnWait.milliseconds });
    await PanelSquares.framesAsync();
    const paneElement: HTMLElement = shown.element.querySelector<HTMLElement>("nol-terminal-pane") ?? shown.element;
    const screen: DOMRect = shown.screen.getBoundingClientRect();
    const backgroundsAsync = async (name: string): Promise<string[]> => [
      getComputedStyle(shown.element).backgroundColor,
      getComputedStyle(paneElement).backgroundColor,
      await drawnAsync(shown.element, screen.left + 4, screen.bottom - 4, name)
    ];
    const kit: string = windowBackground();
    expect(await backgroundsAsync("terminal-panel-before-forced-colors")).toEqual([clear, clear, kit]);

    await forcedColorsAsync("active");
    const canvas: string = resolve("Canvas");
    expect(canvas).not.toBe(kit);
    await DrawnWait.untilAsync("The panel in forced colors", () => backgroundsAsync("terminal-panel-forced-colors"), [canvas, canvas, canvas]);
    await forcedColorsAsync("none");

    await DrawnWait.untilAsync("The panel after forced colors", () => backgroundsAsync("terminal-panel-after-forced-colors"), [clear, clear, kit]);
  });

  it.each(AppearanceFixture.modes.flatMap(mode => [new BackgroundCase(mode, "window"), new BackgroundCase(mode, "panel")]))(
    "draws on its host's background and every ANSI color at a contrast of at least 4.5 there, in $mode mode on the kit's $color color", async ({ mode, color }) => {
      await KitStylesheetFixture.ensureAsync();
      AppearanceFixture.apply(DefaultTheme.theme, mode);
      const painted: HTMLElement = document.createElement("div");
      painted.style.backgroundColor = `var(--nol-${color})`;
      document.body.append(painted);
      surface = painted;
      const shown: PaneHost<TerminalPanelComponent> = new PaneHost(TerminalPanelComponent, true);
      host = shown;
      painted.append(shown.element);
      shown.runtime.context.settings.set(Resources.fontSizeSetting, 40);
      shown.runtime.addSession("mine", "bash", "/work", null, false, true);
      await shown.attachedAsync();
      await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.resizeMethod)).not.toHaveLength(0), { timeout: DrawnWait.milliseconds });
      const ansi: readonly string[] = [...colors, ...colors.map(t => `bright ${t}`)];
      const glyphs: string = `${ansi.map((_, i) => `\u001b[${i < 8 ? 30 + i : 82 + i}mM`).join(String.empty)}\u001b[0m`;
      shown.runtime.output("mine", 0, glyphs);
      await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: glyphs.length }),
        { timeout: DrawnWait.milliseconds });
      await PanelSquares.framesAsync();
      const paneElement: HTMLElement = shown.element.querySelector<HTMLElement>("nol-terminal-pane") ?? shown.element;
      const size: TerminalSize = PanelSquares.sizeOf(shown);
      const screen: DOMRect = shown.screen.getBoundingClientRect();
      const cell: Area = new Area(screen.width / size.columns, screen.height / size.rows);
      const background: string = getComputedStyle(painted).backgroundColor;
      const shot: ScreenShot = await shotAsync(shown.element, `terminal-panel-on-${color}-${mode.toLowerCase()}`);
      const strongest = (column: number): number => {
        let most: number = 0;
        for (let y: number = screen.top; y < screen.top + cell.height; y += shot.step)
          for (let x: number = screen.left + column * cell.width; x < screen.left + (column + 1) * cell.width; x += shot.step)
            most = Math.max(most, Contrast.of(shot.at(x, y), background));
        return Math.round(most * 100) / 100;
      };
      const faint: readonly string[] = ansi.flatMap((name, i) => (strongest(i) < 4.5 ? [`${name} ${strongest(i)}`] : []));

      expect(size.columns).toBeGreaterThanOrEqual(ansi.length);
      expect(size.rows).toBeGreaterThan(1);
      expect([getComputedStyle(shown.element).backgroundColor, getComputedStyle(paneElement).backgroundColor, shot.at(screen.left + 4, screen.bottom - 4)])
        .toEqual([clear, clear, background]);
      expect(faint).toEqual([]);
    });

  it.each(AppearanceFixture.themes.flatMap(kitTheme => [
    new TerminalColorsCase("light mode", kitTheme.name, ThemeMode.Light, "none", kitTheme),
    new TerminalColorsCase("dark mode", kitTheme.name, ThemeMode.Dark, "none", kitTheme),
    new TerminalColorsCase("forced colors", kitTheme.name, ThemeMode.Dark, "active", kitTheme)
  ]))(
    "draws its text, cursor and selection in the kit's terminal colors in $name under the $themeName theme", async ({ name, mode, forcedColors, kitTheme }) => {
      await KitStylesheetFixture.ensureAsync();
      AppearanceFixture.apply(kitTheme, mode);
      await forcedColorsAsync(forcedColors, "reduce");
      const shown: PaneHost<TerminalPanelComponent> = new PaneHost(TerminalPanelComponent, true);
      host = shown;
      shown.runtime.addSession("mine", "bash", "/work", null, false, true);
      await shown.attachedAsync();
      await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.resizeMethod)).not.toHaveLength(0), { timeout: DrawnWait.milliseconds });
      shown.runtime.output("mine", 0, "$ ");
      await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: 2 }),
        { timeout: DrawnWait.milliseconds });
      shown.textarea.focus();
      await PanelSquares.framesAsync();
      const paneElement: HTMLElement = shown.element.querySelector<HTMLElement>("nol-terminal-pane") ?? shown.element;
      const theme: TerminalAppearance["theme"] = TerminalThemeReader.read(paneElement, 13).theme;
      const token = (name: string): string => resolve(`var(--nol-terminal-${name})`);
      const size: TerminalSize = PanelSquares.sizeOf(shown);
      const screen: DOMRect = shown.screen.getBoundingClientRect();
      const cell: Area = new Area(screen.width / size.columns, screen.height / size.rows);

      const selectedText: string | undefined = Object.isUndefined(theme.selectionForeground) ? undefined : resolve(theme.selectionForeground);

      expect([getComputedStyle(paneElement).color, resolve(theme.cursor ?? String.empty), resolve(theme.selectionBackground ?? String.empty), selectedText])
        .toEqual([token("foreground"), token("cursor"), token("selection"), token("selection-foreground")]);
      await DrawnWait.untilAsync(`The cursor in ${name}`, () => drawnAsync(shown.element, screen.left + cell.width * 2.5, screen.top + cell.height / 2,
        `terminal-panel-cursor-${kitTheme.id}-${name.replaceAll(" ", "-")}`), token("cursor"));
    });

  it.each([ThemeMode.Light, ThemeMode.Dark])("draws the character under a focused block cursor at 4.5:1 or more against the default theme's cursor in %s mode", async mode => {
    await KitStylesheetFixture.ensureAsync();
    AppearanceFixture.apply(DefaultTheme.theme, mode);
    const shown: PaneHost<TerminalPanelComponent> = new PaneHost(TerminalPanelComponent, true);
    host = shown;
    shown.runtime.context.settings.set(Resources.fontSizeSetting, 40);
    shown.runtime.addSession("mine", "bash", "/work", null, false, true);
    await shown.attachedAsync();
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.resizeMethod)).not.toHaveLength(0), { timeout: DrawnWait.milliseconds });
    const under: string = "M\u001b[D";
    shown.runtime.output("mine", 0, under);
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.ackMethod).at(-1)).toMatchObject({ offset: under.length }),
      { timeout: DrawnWait.milliseconds });
    shown.textarea.focus();
    await PanelSquares.framesAsync();
    const size: TerminalSize = PanelSquares.sizeOf(shown);
    const screen: DOMRect = shown.screen.getBoundingClientRect();
    const cell: Area = new Area(screen.width / size.columns, screen.height / size.rows);
    const cursor: string = resolve("var(--nol-terminal-cursor)");
    const accent: string = mode === ThemeMode.Light ? "rgb(255, 255, 255)" : "rgb(0, 0, 0)";
    const underCursorAsync = async (): Promise<CursorCell> => {
      const shot: ScreenShot = await shotAsync(shown.element, `terminal-panel-cursor-accent-${mode.toLowerCase()}`);
      const pixels: string[] = shot.inside(screen.left, screen.top, cell.width, cell.height);
      return new CursorCell(pixels.includes(cursor), glyph(pixels, cursor));
    };

    await DrawnWait.untilAsync(`The character under the cursor in ${mode} mode`, underCursorAsync, new CursorCell(true, accent));
    expect(Contrast.of(accent, cursor)).toBeGreaterThanOrEqual(4.5);
  });

  const selectionOver = (background: string, selection: string): string => {
    const base: number[] = (background.match(/[\d.]+/gu) ?? []).map(Number);
    const [red, green, blue, alpha] = (selection.match(/[\d.]+/gu) ?? []).map(Number);
    const opacity: number = Math.round((alpha ?? 1) * 255) / 255;
    const channel = (from: number, to: number): number => from + Math.round((to - from) * opacity);
    return `rgb(${channel(base[0] ?? 0, red ?? 0)}, ${channel(base[1] ?? 0, green ?? 0)}, ${channel(base[2] ?? 0, blue ?? 0)})`;
  };

  const glyph = (pixels: readonly string[], background: string): string | undefined => {
    const counts: Map<string, number> = new Map<string, number>();
    for (const pixel of pixels.filter(t => t !== background))
      counts.set(pixel, (counts.get(pixel) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  };

  it.each(AppearanceFixture.themes.flatMap(theme => AppearanceFixture.modes.map(mode => new ThemeCase(theme.name, mode, theme))))(
    "draws a selected line's text in the $name theme's terminal selection text color, on its selection, in $mode mode", async ({ mode, theme }) => {
      await KitStylesheetFixture.ensureAsync();
      AppearanceFixture.apply(theme, mode);
      const text: string = resolve("var(--nol-terminal-selection-foreground)");
      const background: string = windowBackground();
      const selection: string = selectionOver(background, resolve("var(--nol-terminal-selection)"));
      host = new PaneHost(TerminalPanelComponent, true);
      const { drawnAsync, select } = await PanelSquares.drawAsync(host, screenshots, new SquareColors(text, selection));
      const shot: string = `terminal-panel-${theme.id}-${mode}`;
      const holds = (cells: readonly string[], drawnText: string | undefined): boolean => !Object.isUndefined(drawnText) && cells.includes(drawnText);
      const unselectedAsync = async (): Promise<UnselectedLine> => {
        const drawn: DrawnCells = await drawnAsync(`${shot}-unselected-text`);
        const drawnText: string | undefined = glyph(drawn.reference, selection);
        return new UnselectedLine(!Object.isUndefined(drawnText), drawn.pixels.some(t => t !== drawn.empty), holds(drawn.pixels, drawnText),
          holds(drawn.next, drawnText), drawn.edges);
      };
      await DrawnWait.untilAsync(`The unselected line in the ${theme.name} theme in ${mode} mode`, unselectedAsync,
        new UnselectedLine(true, true, false, false, [background, background, background, background]));

      select();

      const selectedAsync = async (): Promise<SelectedLine> => {
        const drawn: DrawnCells = await drawnAsync(`${shot}-selected-text`);
        const drawnText: string | undefined = glyph(drawn.reference, selection);
        return new SelectedLine(holds(drawn.pixels, drawnText), holds(drawn.next, drawnText), drawn.pixels.includes(text), drawn.empty, drawn.edges);
      };
      await DrawnWait.untilAsync(`The selected line's text in the ${theme.name} theme in ${mode} mode`, selectedAsync,
        new SelectedLine(true, true, Contrast.of(text, selection) >= 4.5, selection, [selection, selection, background, selection]));
    });

  const forcedAsync = async (drawnAsync: (name: string) => Promise<DrawnCells>, name: string): Promise<ForcedDrawn> => {
    const drawn: DrawnCells = await drawnAsync(name);
    return new ForcedDrawn(drawn.pixels.includes(resolve("CanvasText")), drawn.pixels.includes(resolve("HighlightText")), drawn.empty);
  };

  it.each(AppearanceFixture.themes.map(theme => new ThemeCase(theme.name, ThemeMode.Dark, theme)))(
    "draws a selected line in forced colors in HighlightText on Highlight, over its cells' own colors, under the $name theme", async ({ mode, theme }) => {
      await KitStylesheetFixture.ensureAsync();
      AppearanceFixture.apply(theme, mode);
      await forcedColorsAsync("active");
      host = new PaneHost(TerminalPanelComponent, true);
      const { drawnAsync, select } = await PanelSquares.drawAsync(host, screenshots);
      expect(await forcedAsync(drawnAsync, `terminal-panel-${theme.id}-forced-colors-unselected`)).toMatchObject({ own: true, empty: resolve("Canvas") });

      select();

      await DrawnWait.untilAsync(`The selected line in forced colors under the ${theme.name} theme`,
        () => forcedAsync(drawnAsync, `terminal-panel-${theme.id}-forced-colors-selected`),
        new ForcedDrawn(false, true, selectionOver(resolve("Canvas"), resolve("Highlight"))));
    });

  it.each([new DimmedCase("light", 0.65), new DimmedCase("dark", 0.7)])(
    "dims an unfocused pane's selection in $scheme forced colors at 3:1 against Canvas, and draws it full again when the pane has focus", async ({ scheme, share }) => {
    await KitStylesheetFixture.ensureAsync();
    AppearanceFixture.apply(DefaultTheme.theme, ThemeMode.Dark);
    await forcedColorsAsync("active", "no-preference", scheme);
    host = new PaneHost(TerminalPanelComponent, true);
    const { drawnAsync, select, blur } = await PanelSquares.drawAsync(host, screenshots);
    const [red, green, blue, alpha] = (resolve("Highlight").match(/[\d.]+/gu) ?? []).map(Number);
    const focused: string = selectionOver(resolve("Canvas"), resolve("Highlight"));
    const unfocused: string = selectionOver(resolve("Canvas"), `rgba(${red ?? 0}, ${green ?? 0}, ${blue ?? 0}, ${(alpha ?? 1) * share})`);
    expect(unfocused).not.toBe(focused);
    const emptyAsync = (name: string): (() => Promise<string>) => async (): Promise<string> => (await drawnAsync(name)).empty;

    select();
    await DrawnWait.untilAsync("The focused pane's selection", emptyAsync(`terminal-panel-${scheme}-forced-colors-focused`), focused);
    blur();
    await DrawnWait.untilAsync("The unfocused pane's selection", emptyAsync(`terminal-panel-${scheme}-forced-colors-unfocused`), unfocused);
    expect(Contrast.of(unfocused, resolve("Canvas"))).toBeGreaterThanOrEqual(3);
    select();

    await DrawnWait.untilAsync("The pane's selection with focus again", emptyAsync(`terminal-panel-${scheme}-forced-colors-refocused`), focused);
  });

  it("redraws a selected line when forced colors turn on and off", async () => {
    await KitStylesheetFixture.ensureAsync();
    AppearanceFixture.apply(DefaultTheme.theme, ThemeMode.Dark);
    host = new PaneHost(TerminalPanelComponent, true);
    const { drawnAsync, select } = await PanelSquares.drawAsync(host, screenshots);
    const kit: string = windowBackground();
    expect((await drawnAsync("terminal-panel-unselected")).empty).toBe(kit);
    select();
    let selected: DrawnCells | undefined;
    await vi.waitFor(async () => {
      selected = await drawnAsync("terminal-panel-selected");
      expect(selected.empty).not.toBe(kit);
    }, { timeout: DrawnWait.milliseconds });

    await forcedColorsAsync("active");
    await DrawnWait.untilAsync("The selected line once forced colors turn on", () => forcedAsync(drawnAsync, "terminal-panel-selected-forced-colors-on"),
      new ForcedDrawn(false, true, selectionOver(resolve("Canvas"), resolve("Highlight"))));
    await forcedColorsAsync("none");

    await DrawnWait.untilAsync("The selected line once forced colors turn off", () => drawnAsync("terminal-panel-selected-forced-colors-off"), selected);
  });
});
