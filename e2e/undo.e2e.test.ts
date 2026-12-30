/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Locator } from "playwright";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TerminalApp } from "./fixtures/terminal-app.fixture.ts";

const isWindows: boolean = process.platform === "win32";
const WAIT: { readonly timeout: number } = { timeout: 20_000 };

describe("Undo in the app", () => {
  let app: TerminalApp;

  beforeEach(async () => {
    app = await TerminalApp.createAsync();
    await writeFile(path.join(app.work, "a.txt"), "before\n");
    await writeFile(path.join(app.work, "gone.txt"), "keep me\n");
    await app.startAsync();
  });

  afterEach(async () => {
    await app.disposeAsync();
  });

  it("brings back a changed and a removed file, and removes a new one", async () => {
    await app.runAsync(`cd "${app.work}"`);
    await app.runAsync(isWindows
      ? "Set-Content a.txt after; Remove-Item gone.txt; Set-Content new.txt made"
      : "echo after > a.txt; rm gone.txt; echo made > new.txt");
    assert.deepEqual((await readdir(app.work)).sort(), ["a.txt", "new.txt"]);

    const changed: Locator = app.page.getByRole("button", { name: /files? changed/u }).first();
    await changed.waitFor();
    const badge = await changed.boundingBox();
    const pane = await app.terminal.boundingBox();
    assert.ok(!Object.isNull(badge) && !Object.isNull(pane));
    assert.ok(badge.x >= pane.x && badge.x + badge.width <= pane.x + pane.width, "the badge is inside the terminal's sides");
    assert.ok(badge.y >= pane.y && badge.y + badge.height <= pane.y + pane.height, "the badge is inside the terminal's top and bottom");
    await changed.click();
    const dialog: Locator = app.page.getByRole("dialog", { name: "What changed" });
    await dialog.getByRole("button", { name: "Undo these changes" }).click();
    await dialog.getByRole("button", { name: "Undo", exact: true }).click();

    await expect.poll(async () => (await readdir(app.work)).sort(), { timeout: 20_000 }).toEqual(["a.txt", "gone.txt"]);
    await expect.poll(async () => (await readFile(path.join(app.work, "a.txt"), "utf8")).trim(), { timeout: 20_000 }).toBe("before");
    assert.equal(await readFile(path.join(app.work, "gone.txt"), "utf8"), "keep me\n");
  });

  /** The marks of commands that changed files, from the top of the terminal to its bottom. */
  async function readMarksAsync(): Promise<readonly Locator[]> {
    const marks: { readonly mark: Locator; readonly top: number }[] = [];
    // The marks of tabs that aren't showing are in the page too.
    for (const mark of await app.page.getByRole("button", { name: /files? changed/u }).filter({ visible: true }).all()) {
      const place = await mark.boundingBox();
      if (!Object.isNull(place))
        marks.push({ mark, top: place.y });
    }
    return marks.sort((a, b) => a.top - b.top).map(t => t.mark);
  }

  async function waitForMarksAsync(count: number): Promise<void> {
    await expect.poll(async () => (await readMarksAsync()).length, WAIT).toBe(count);
  }

  /** Opens what a command changed, which has to offer the undo; else it says what the window shows instead. */
  async function openChangesAsync(mark: Locator | undefined): Promise<Locator> {
    assert.ok(!Object.isUndefined(mark), "the command has its mark");
    await mark.click();
    const dialog: Locator = app.page.getByRole("dialog", { name: "What changed" });
    const undo: Locator = dialog.getByRole("button", { name: "Undo these changes" });
    await expect.poll(async () => await undo.count() === 1 ? "offers the undo" : await dialog.innerText({ timeout: 1_000 }).catch(() => "nothing"), WAIT).toBe("offers the undo");
    return dialog;
  }

  async function closeChangesAsync(dialog: Locator): Promise<void> {
    if (await dialog.count() > 0)
      await app.page.keyboard.press("Escape");
    await expect.poll(async () => await dialog.count(), WAIT).toBe(0);
  }

  async function undoAsync(mark: Locator | undefined): Promise<void> {
    const dialog: Locator = await openChangesAsync(mark);
    const undo: Locator = dialog.getByRole("button", { name: "Undo these changes" });
    await undo.click();
    const confirm: Locator = dialog.getByRole("button", { name: "Undo", exact: true });
    await confirm.click();
    await expect.poll(async () => await undo.count() + await confirm.count(), WAIT).toBe(0);
    await closeChangesAsync(dialog);
  }

  async function readFilesAsync(): Promise<Readonly<Record<string, string>>> {
    const names: readonly string[] = (await readdir(app.work)).sort();
    return Object.fromEntries(await Promise.all(names.map(async t => [t, (await readFile(path.join(app.work, t), "utf8")).trim()] as const)));
  }

  it.each(["a quit", "a crash"])("brings back the files of two commands from before %s, the newer command first", async end => {
    await app.runAsync(`cd "${app.work}"`);
    await app.runAsync(isWindows ? "Set-Content a.txt after" : "echo after > a.txt");
    await waitForMarksAsync(1);
    await app.runAsync(isWindows ? "Remove-Item gone.txt; Set-Content new.txt made" : "rm gone.txt; echo made > new.txt");
    await waitForMarksAsync(2);
    assert.deepEqual(await readFilesAsync(), { "a.txt": "after", "new.txt": "made" });
    for (const mark of await readMarksAsync())
      await closeChangesAsync(await openChangesAsync(mark));

    if (end === "a crash")
      await app.crashAsync();
    else
      await app.quitAsync([]);
    await app.startAsync();
    await waitForMarksAsync(2);

    await undoAsync((await readMarksAsync()).at(-1));
    await expect.poll(readFilesAsync, WAIT).toEqual({ "a.txt": "after", "gone.txt": "keep me" });
    await undoAsync((await readMarksAsync())[0]);
    await expect.poll(readFilesAsync, WAIT).toEqual({ "a.txt": "before", "gone.txt": "keep me" });
  });
});
