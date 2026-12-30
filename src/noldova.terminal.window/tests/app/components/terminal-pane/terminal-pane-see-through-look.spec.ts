/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalNames, TerminalResizeParams, type TerminalSize } from "@noldova/terminal.protocol";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import type { TerminalSessionComponent } from "../../../../src/app/components/terminal-session/terminal-session.component.ts";
import { DrawnWait } from "../../../../tests/fixtures/drawn-wait.fixture.ts";
import type { PaneHost } from "../../../../tests/fixtures/pane-host.fixture.ts";
import { ScreenShot } from "../../../../tests/fixtures/screen-shot.fixture.ts";
import { SessionHost } from "../../../../tests/fixtures/session-host.fixture.ts";

const SHOT_PATH: string = "../../../../../../_build/window/screenshots/terminal-pane-see-through.png";
const SOLID: string = "rgb(31, 31, 31)";
const BEHIND: string = "rgb(0, 128, 128)";
const PROGRAM: string = "rgb(0, 0, 200)";
// The cursor blinks, so a picture would depend on its moment.
const HIDDEN_CURSOR: string = "\u001b[?25l";
const ROWS: readonly string[] = [
  "    plain",
  ...["2", "3", "4", "53"].map(t => `\u001b[${t}m    text\u001b[0m`),
  "\u001b]8;;https://example.com\u0007    link\u001b]8;;\u0007",
  "\u001b[48;2;0;0;200m    solid\u001b[0m",
  "\u001b[2;48;2;0;0;200m    solid\u001b[0m"
];

describe("TerminalPaneComponent in a see-through window", () => {
  it("shows the app's background behind every cell without one of its own while the window is see-through, and its first picture again once it is solid", async () => {
    const box: HTMLElement = document.createElement("div");
    // The pane reads painted colors, not images, so a solid terminal covers this image and only a clear one shows it.
    box.style.cssText = `inline-size: 8rem; background: linear-gradient(${BEHIND}, ${BEHIND}) ${SOLID}; color: rgb(204, 204, 204); --nol-view-surface: rgb(31 31 31 / 0.5)`;
    document.body.append(box);
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    onTestFinished(() => {
      host.fixture.destroy();
      box.remove();
    });
    host.element.style.inlineSize = "8rem";
    host.element.style.blockSize = "11rem";
    box.append(host.element);
    host.runtime.snapshot = ROWS.join("\r\n") + HIDDEN_CURSOR;
    host.runtime.offset = host.runtime.snapshot.length;
    await host.attachedAsync();
    let pixels: readonly string[] = [];
    const readAsync = async (): Promise<readonly string[]> => {
      const sent: unknown = host.runtime.context.sent(TerminalNames.resizeMethod).at(-1);
      if (Object.isUndefined(sent))
        return [];
      const size: TerminalSize = TerminalResizeParams.fromJson(sent).size;
      const screen: DOMRect = host.screen.getBoundingClientRect();
      const shot: ScreenShot = await ScreenShot.takeAsync(box, SHOT_PATH);
      pixels = shot.inside(screen.left, screen.top, screen.width, screen.height);
      return ROWS.map((_, row) => shot.at(screen.left + 1.5 * screen.width / size.columns, screen.top + (row + 0.4) * screen.height / size.rows));
    };
    const expected = (background: string): readonly string[] => ROWS.map((_, row) => row < ROWS.length - 2 ? background : PROGRAM);
    await vi.waitFor(() => expect(host.element.querySelector(".xterm-screen canvas")).not.toBeNull(), { timeout: DrawnWait.milliseconds });
    await DrawnWait.untilAsync("The solid terminal", readAsync, expected(SOLID));
    const solid: readonly string[] = pixels;

    host.runtime.context.translucent.set(true);
    await DrawnWait.untilAsync("The see-through terminal", readAsync, expected(BEHIND));
    host.runtime.context.translucent.set(false);
    // The background can turn solid a frame before the terminal draws its letters again, so only the whole picture tells that both are done.
    await DrawnWait.untilAsync("The terminal's first picture, by its first other pixel, once it is solid again", async () => {
      await readAsync();
      return pixels.findIndex((t, index) => t !== solid[index]);
    }, -1);

    expect(host.element.querySelector(".xterm-screen canvas")).not.toBeNull();
    expect(solid.length).toBeGreaterThan(1_000);
    expect(pixels.length).toBe(solid.length);
  });
});
