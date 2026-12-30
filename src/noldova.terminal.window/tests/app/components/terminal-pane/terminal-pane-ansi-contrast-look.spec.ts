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
import { AppearanceService, ModePreference, Typography } from "@noldova/ui.components.angular";
import { AppearanceFixture, KitStylesheetFixture } from "@noldova/ui.components.angular/testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TerminalPanelComponent } from "../../../../src/app/components/terminal-panel/terminal-panel.component.ts";
import { Resources } from "../../../../src/resources.ts";
import { Contrast } from "../../../../tests/fixtures/contrast.fixture.ts";
import { DrawnWait } from "../../../../tests/fixtures/drawn-wait.fixture.ts";
import { FakeRuntime } from "../../../../tests/fixtures/fake-runtime.fixture.ts";
import { PaneHost } from "../../../../tests/fixtures/pane-host.fixture.ts";
import { ScreenShot } from "../../../../tests/fixtures/screen-shot.fixture.ts";

class DrawnContrast {
  public static readonly screenshots: string = "../../../../../../_build/window/screenshots";

  public static drawnContrastOf(pixels: readonly string[]): number {
    const counts: Map<string, number> = new Map<string, number>();
    for (const pixel of pixels)
      counts.set(pixel, (counts.get(pixel) ?? 0) + 1);
    let background: string = "";
    let most: number = 0;
    for (const [pixel, count] of counts)
      if (count > most) {
        background = pixel;
        most = count;
      }
    return Math.max(...pixels.map(t => Contrast.of(t, background)));
  }

  public static async measureAsync(shown: PaneHost<TerminalPanelComponent>, mode: ModePreference, rows: number, cells: number): Promise<boolean[]> {
    const size: TerminalSize = TerminalResizeParams.fromJson(shown.runtime.context.sent(TerminalNames.resizeMethod).at(-1) ?? null).size;
    const screen: DOMRect = shown.screen.getBoundingClientRect();
    const cellWidth: number = screen.width / size.columns;
    const cellHeight: number = screen.height / size.rows;
    const shot: ScreenShot = await ScreenShot.takeAsync(shown.element, `${DrawnContrast.screenshots}/terminal-pane-ansi-contrast-${mode}.png`);
    return Array.from({ length: rows }, (_, row) =>
      DrawnContrast.drawnContrastOf(shot.inside(screen.left, screen.top + cellHeight * row, cellWidth * cells, cellHeight)) >= Resources.minimumContrastRatio);
  }
}

describe("TerminalPaneComponent's contrast for the colors ls draws", () => {
  const modes: readonly ModePreference[] = [ModePreference.Light, ModePreference.Dark];
  const pairs: ReadonlyMap<string, string> = new Map<string, string>([["34;42", "blue on green"], ["30;42", "black on green"], ["34", "blue"], ["32", "green"]]);
  const cells: number = 4;
  let host: PaneHost<TerminalPanelComponent> | null = null;

  afterEach(() => {
    host?.fixture.destroy();
    host = null;
    AppearanceFixture.reset();
  });

  it.each(modes)("draws each foreground ls uses at a contrast of at least 4.5 to its background, in %s mode", async mode => {
    await KitStylesheetFixture.ensureAsync();
    const runtime: FakeRuntime = new FakeRuntime();
    runtime.context.settings.set(Resources.fontSizeSetting, 24);
    const shown: PaneHost<TerminalPanelComponent> = new PaneHost(TerminalPanelComponent, true, {}, runtime);
    host = shown;
    shown.runtime.addSession("mine", "bash", "/work", null, false, true);
    const appearance: AppearanceService = TestBed.inject(AppearanceService);
    appearance.setModePreference(mode);
    appearance.setTypography(new Typography());
    TestBed.tick();
    await shown.attachedAsync();
    await vi.waitFor(() => expect(shown.runtime.context.sent(TerminalNames.resizeMethod)).not.toHaveLength(0), { timeout: DrawnWait.milliseconds });

    shown.runtime.output("mine", 0, [...pairs.keys()].map(sgr => `\u001b[${sgr}m${"M".repeat(cells)}\u001b[0m\r\n`).join(""));

    await DrawnWait.untilAsync(`The ls colors in ${mode} mode`, () => DrawnContrast.measureAsync(shown, mode, pairs.size, cells), [...pairs.keys()].map(() => true));
  });
});
