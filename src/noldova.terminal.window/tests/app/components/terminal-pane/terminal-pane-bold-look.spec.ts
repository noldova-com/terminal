/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TestBed } from "@angular/core/testing";
import { TerminalNames, TerminalResizeParams, type TerminalSize } from "@noldova/terminal.protocol";
import { AppearanceService, FontChoice, ModePreference, Typography } from "@noldova/ui.components.angular";
import { AppearanceFixture, KitStylesheetFixture } from "@noldova/ui.components.angular/testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TerminalPanelComponent } from "../../../../src/app/components/terminal-panel/terminal-panel.component.ts";
import { Resources } from "../../../../src/resources.ts";
import { DrawnWait } from "../../../../tests/fixtures/drawn-wait.fixture.ts";
import { FakeRuntime } from "../../../../tests/fixtures/fake-runtime.fixture.ts";
import { PaneHost } from "../../../../tests/fixtures/pane-host.fixture.ts";
import { Rem } from "../../../../tests/fixtures/rem.fixture.ts";
import { ScreenShot } from "../../../../tests/fixtures/screen-shot.fixture.ts";

class Ink {
  public readonly top: number;
  public readonly bottom: number;
  public readonly left: number;
  public readonly right: number;
  public readonly weight: number;

  public constructor(top: number, bottom: number, left: number, right: number, weight: number) {
    this.top = top;
    this.bottom = bottom;
    this.left = left;
    this.right = right;
    this.weight = weight;
  }
}

class BoldCase {
  public readonly mode: ModePreference;
  public readonly font: FontChoice;
  public readonly isChanged: boolean;

  public constructor(mode: ModePreference, font: FontChoice, isChanged: boolean) {
    this.mode = mode;
    this.font = font;
    this.isChanged = isChanged;
  }
}

class BoldLook {
  public static readonly screenshots: string = "../../../../../../_build/window/screenshots";
  public static readonly text: string = "rgyR";

  public static freshKitFont(family: string): string {
    const rules: CSSFontFaceRule[] = [...document.styleSheets].flatMap(t => [...t.cssRules]).filter(t => t instanceof CSSFontFaceRule)
      .filter(t => t.style.getPropertyValue("font-family").includes("Noldova Mono"));
    for (const rule of rules)
      document.fonts.add(new FontFace(family, rule.style.getPropertyValue("src").replace(/url(\("?)([^")]+)\1\)/u,
        (_, quote: string, url: string) => `url(${quote}${new URL(url, rule.parentStyleSheet?.href ?? document.baseURI).href}${quote})`),
        { weight: rule.style.getPropertyValue("font-weight") }));
    return `"${family}", monospace`;
  }

  public static inkOf(shot: ScreenShot, left: number, top: number, width: number, height: number): Ink {
    const background: string = shot.at(left + width - shot.step, top + shot.step);
    let [inkTop, inkBottom, inkLeft, inkRight, weight] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0];
    for (let y: number = top; y < top + height; y += shot.step)
      for (let x: number = left; x < left + width; x += shot.step)
        if (shot.at(x, y) !== background) {
          [inkTop, inkBottom, inkLeft, inkRight] = [Math.min(inkTop, y), Math.max(inkBottom, y), Math.min(inkLeft, x - left), Math.max(inkRight, x - left)];
          weight++;
        }
    return new Ink(inkTop - top, inkBottom - top, inkLeft, inkRight, weight);
  }

  public static async measureAsync(shown: PaneHost<TerminalPanelComponent>, look: BoldCase): Promise<readonly Ink[]> {
    const size: TerminalSize = TerminalResizeParams.fromJson(shown.runtime.context.sent(TerminalNames.resizeMethod).at(-1) ?? null).size;
    const screen: DOMRect = shown.screen.getBoundingClientRect();
    const cellWidth: number = screen.width / size.columns;
    const cellHeight: number = screen.height / size.rows;
    const shot: ScreenShot = await ScreenShot.takeAsync(shown.element, `${BoldLook.screenshots}/terminal-pane-bold-${look.mode}-${look.font}-${String(look.isChanged)}.png`);
    return [0, BoldLook.text.length + 1].map(column => BoldLook.inkOf(shot, screen.left + cellWidth * column, screen.top + (look.isChanged ? cellHeight : 0), cellWidth * BoldLook.text.length, cellHeight));
  }
}

describe("TerminalPaneComponent's bold text", () => {
  const cases: readonly BoldCase[] = [
    new BoldCase(ModePreference.Light, FontChoice.Noldova, false), new BoldCase(ModePreference.Dark, FontChoice.Noldova, false),
    new BoldCase(ModePreference.Light, FontChoice.System, false), new BoldCase(ModePreference.Dark, FontChoice.System, false),
    new BoldCase(ModePreference.Light, FontChoice.Noldova, true), new BoldCase(ModePreference.Dark, FontChoice.Noldova, true)
  ];
  let host: PaneHost<TerminalPanelComponent> | null = null;

  afterEach(() => {
    host?.fixture.destroy();
    host = null;
    AppearanceFixture.reset();
  });

  it.each(cases)("draws a bold run in the same font as a regular one, with the same glyph heights and cells and heavier strokes, in $mode mode with the $font code font, chosen after the pane drew: $isChanged",
    async ({ mode, font, isChanged }) => {
      await KitStylesheetFixture.ensureAsync();
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.context.settings.set(Resources.fontSizeSetting, 24);
      const shown: PaneHost<TerminalPanelComponent> = new PaneHost(TerminalPanelComponent, true, {}, runtime);
      host = shown;
      shown.runtime.addSession("mine", "bash", "/work", null, false, true);
      const appearance: AppearanceService = TestBed.inject(AppearanceService);
      appearance.setModePreference(mode);
      if (isChanged || font === FontChoice.Noldova)
        shown.element.style.setProperty("--nol-font-mono", isChanged ? "monospace" : BoldLook.freshKitFont(`Fresh Noldova Mono ${mode}`));
      appearance.setTypography(new Typography(13, 13, 13, FontChoice.Noldova, isChanged ? FontChoice.System : font));
      TestBed.tick();
      await shown.attachedAsync();
      await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.resizeMethod)).not.toHaveLength(0), { timeout: DrawnWait.milliseconds });
      if (isChanged) {
        shown.runtime.output("mine", 0, "\u001b[1mx\u001b[0m\r\n");
        await shown.settleAsync();
        shown.element.style.setProperty("--nol-font-mono", BoldLook.freshKitFont(`Changed Noldova Mono ${mode}`));
        appearance.setTypography(new Typography(13, 13, 13, FontChoice.Noldova, FontChoice.Noldova));
        TestBed.tick();
      }

      shown.runtime.output("mine", isChanged ? 11 : 0, `\u001b[1m${BoldLook.text}\u001b[0m ${BoldLook.text}\r\n`);

      await vi.waitFor(async () => {
        const [bold, regular] = await BoldLook.measureAsync(shown, new BoldCase(mode, font, isChanged));
        expect([bold?.weight ?? 0, regular?.weight ?? 0].every(t => t > 0)).toBe(true);
        expect([Rem.of(bold?.top ?? 0), Rem.of(bold?.bottom ?? 0)]).toEqual([Rem.of(regular?.top ?? 1), Rem.of(regular?.bottom ?? 1)]);
        expect(Math.abs(Rem.of((bold?.left ?? 0) - (regular?.left ?? 0)))).toBeLessThanOrEqual(Rem.of(2));
        expect(Math.abs(Rem.of((bold?.right ?? 0) - (regular?.right ?? 0)))).toBeLessThanOrEqual(Rem.of(2));
        expect(bold?.weight ?? 0).toBeGreaterThan(regular?.weight ?? 0);
      }, { timeout: DrawnWait.milliseconds });
    });
});
