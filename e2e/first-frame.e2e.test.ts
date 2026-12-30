/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import type { Locator, Page } from "playwright";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { FrameRecorder, type IDrawnFrame, type IDrawnPage } from "./fixtures/frame-recorder.fixture.ts";
import { TerminalApp } from "./fixtures/terminal-app.fixture.ts";

const WAIT: { readonly timeout: number } = { timeout: 30_000 };
/** Lines of different lengths, so that each tab's text ends somewhere else. */
const MARKS: readonly string[] = ["W".repeat(20), "W".repeat(35), "W".repeat(50)];

describe("The frames a tab shows when it is opened", () => {
  let app: TerminalApp;

  const tabs = (): Locator => app.page.locator("[data-tab-key^='document/terminal.document']");

  async function recordAsync(name: string, actAsync: () => Promise<void>, page: Page = app.page): Promise<readonly IDrawnFrame[]> {
    await FrameRecorder.startAsync(page);
    await actAsync();
    await page.waitForFunction(() => (globalThis.terminalFrames?.frames.length ?? 0) > 120, undefined, WAIT);
    // More than a cursor: a shell that hasn't said anything yet can't be ended on Windows without leaving Noldova Desktop's terminal host behind.
    await page.waitForFunction(() => (globalThis.terminalFrames?.frames.at(-1)?.pages.at(-1)?.right ?? 0) > 60 * devicePixelRatio, undefined, WAIT);
    const frames: readonly IDrawnFrame[] = await FrameRecorder.stopAsync(page);
    mkdirSync("_build/try", { recursive: true });
    writeFileSync(`_build/try/${name}.json`, frames.map(t => JSON.stringify(t)).join("\n"));
    return frames;
  }

  function assertSame(page: IDrawnPage | undefined, settled: IDrawnPage | undefined, milliseconds: number): void {
    assert.deepEqual(page, settled, `the page in the frame at ${milliseconds} ms`);
  }

  /** From the first frame that has it selected, the tab shows the text it shows in the end. */
  function assertRight(frames: readonly IDrawnFrame[]): void {
    const before: IDrawnPage | undefined = frames[0]?.pages[0];
    const settled: IDrawnPage | undefined = frames.at(-1)?.pages.at(-1);
    assert.ok(!Object.isUndefined(settled) && !Object.isNull(settled.right), "the tab shows its text at the end");
    assert.notEqual(settled.key, before?.key);
    for (const { milliseconds, selected, pages } of frames)
      if (!selected.includes(settled.key))
        assertSame(pages.at(-1), before, milliseconds);
      else if (pages.length > 1 && Object.isNull(pages.at(-1)?.renderer))
        // Noldova Desktop holds the page that was left for a frame or two (noldova-com/desktop#1814); it has to look as it did.
        assertSame(pages[0], before, milliseconds);
      else
        assertSame(pages.at(-1), settled, milliseconds);
  }

  /** The page in front draws with one renderer, and its text stays once it is there. */
  function assertStays(frames: readonly IDrawnFrame[]): void {
    const key: string | undefined = frames.at(-1)?.pages.at(-1)?.key;
    const drawn: readonly IDrawnPage[] = frames.flatMap(t => t.pages.filter(u => u.key === key && !Object.isNull(u.renderer)));
    assert.deepEqual([...new Set(drawn.map(t => t.renderer))], ["webgl"]);
    const first: number = drawn.findIndex(t => !Object.isNull(t.right));
    assert.ok(first >= 0, "the tab shows its prompt");
    assert.deepEqual(drawn.slice(first).filter(t => Object.isNull(t.right)), []);
  }

  beforeEach(async () => {
    app = await TerminalApp.createAsync();
    await app.startAsync();
    for (const [index, mark] of MARKS.entries()) {
      if (index > 0) {
        await app.runCommandAsync("New Terminal");
        await app.waitForNewTerminalAsync(index + 1);
      }
      for (const line of [`echo ${mark}`, `echo ${mark}`, `echo ${mark}`])
        await app.runAsync(line);
      // The last tab has more text than its screen.
      if (index === MARKS.length - 1)
        await app.runLongAsync(process.platform === "win32" ? `1..300 | ForEach-Object { '${mark}' }` : `for i in $(seq 300); do echo ${mark}; done`);
      await app.waitForKeptAsync(mark);
    }
    await tabs().nth(0).click();
    await app.quitAsync([]);
    await app.startAsync(true);
    await FrameRecorder.prepareAsync(app.page);
    await app.page.locator(".xterm-screen canvas").first().waitFor({ state: "attached", timeout: WAIT.timeout });
    await expect.poll(async () => await tabs().count(), WAIT).toBe(MARKS.length);
  });

  afterEach(async () => {
    await app.disposeAsync();
  });

  it("are right from the first one after a start, also with a long old text, and on the second visit", async () => {
    const visits: (readonly IDrawnFrame[])[] = [];
    for (const [index, name] of [[1, "second-first"], [2, "third-first"], [1, "second-again"], [2, "third-again"], [0, "first-again"]] as const)
      visits.push(await recordAsync(name, async () => await tabs().nth(index).click()));

    for (const frames of visits)
      assertRight(frames);
  });

  it.each(["New Terminal", "New Terminal to the Right"])("never show another renderer or a text that goes away again after %s", async command => {
    const frames: readonly IDrawnFrame[] = await recordAsync(command.replaceAll(" ", "-"), async () => await app.runCommandAsync(command));

    assertStays(frames);
  });
});
