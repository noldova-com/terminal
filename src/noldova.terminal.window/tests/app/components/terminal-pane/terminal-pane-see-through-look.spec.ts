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
    box.style.cssText = `inline-size: 40rem; background-color: ${SOLID}; color: rgb(204, 204, 204); --nol-view-surface: rgb(31 31 31 / 0.5)`;
    document.body.append(box);
    const host: PaneHost<TerminalSessionComponent> = SessionHost.create();
    onTestFinished(() => {
      host.fixture.destroy();
      box.remove();
    });
    box.append(host.element);
    host.runtime.snapshot = ROWS.join("\r\n");
    host.runtime.offset = host.runtime.snapshot.length;
    await host.attachedAsync();
    const shootAsync = (): Promise<ScreenShot> => ScreenShot.takeAsync(box, SHOT_PATH);
    const readAsync = async (): Promise<readonly string[]> => {
      const sent: unknown = host.runtime.context.sent(TerminalNames.resizeMethod).at(-1);
      if (Object.isUndefined(sent))
        return [];
      const size: TerminalSize = TerminalResizeParams.fromJson(sent).size;
      const screen: DOMRect = host.screen.getBoundingClientRect();
      const shot: ScreenShot = await shootAsync();
      return ROWS.map((_, row) => shot.at(screen.left + 1.5 * screen.width / size.columns, screen.top + (row + 0.4) * screen.height / size.rows));
    };
    const readAll = (shot: ScreenShot): readonly string[] => {
      const { left, top, width, height } = host.screen.getBoundingClientRect();
      return shot.inside(left, top, width, height);
    };
    const expected = (background: string): readonly string[] => ROWS.map((_, row) => row < ROWS.length - 2 ? background : PROGRAM);
    await vi.waitFor(() => expect(host.element.querySelector(".xterm-screen canvas")).not.toBeNull(), { timeout: DrawnWait.milliseconds });
    await DrawnWait.untilAsync("The solid terminal", readAsync, expected(SOLID));
    const solid: readonly string[] = readAll(await shootAsync());

    // The pane reads painted colors, not images, so only a clear terminal shows this one.
    box.style.backgroundImage = `linear-gradient(${BEHIND}, ${BEHIND})`;
    host.runtime.context.translucent.set(true);
    await DrawnWait.untilAsync("The see-through terminal", readAsync, expected(BEHIND));
    box.style.backgroundImage = "none";
    host.runtime.context.translucent.set(false);
    await DrawnWait.untilAsync("The terminal once it is solid again", readAsync, expected(SOLID));
    const again: readonly string[] = readAll(await shootAsync());

    expect(host.element.querySelector(".xterm-screen canvas")).not.toBeNull();
    expect(again.length).toBeGreaterThan(1_000);
    expect(again.findIndex((t, index) => t !== solid[index])).toBe(-1);
  });
});
