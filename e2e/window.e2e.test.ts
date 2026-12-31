/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TerminalApp } from "./fixtures/terminal-app.fixture.ts";

const WAIT: { readonly timeout: number } = { timeout: 20_000 };
const NEW_TAB: string = process.platform === "darwin" ? "Meta+t" : "Control+Shift+T";

describe("The app's window", () => {
  let app: TerminalApp;

  beforeEach(async () => {
    app = await TerminalApp.createAsync();
    await app.startAsync();
  });

  afterEach(async () => {
    await app.disposeAsync();
  });

  it("opens with one terminal, which fills it under its tab", async () => {
    const window: { readonly width: number; readonly height: number } = await app.page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    const terminal: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null = await app.terminal.boundingBox();
    const tab: { readonly y: number; readonly height: number } | null = await app.page.getByRole("tab", { selected: true }).last().boundingBox();

    assert.equal(await app.page.locator(".xterm").count(), 1);
    assert.ok(!Object.isNull(terminal) && !Object.isNull(tab));
    assert.ok(terminal.width > window.width * 0.85 && terminal.height > window.height * 0.75, JSON.stringify({ window, terminal }));
    assert.ok(terminal.y >= tab.y + tab.height, JSON.stringify({ tab, terminal }));
  });

  it("has its terminals back after quitting, each in its folder", async () => {
    const folders: readonly string[] = ["first-folder", "second-folder"].map(t => path.join(app.work, t));
    for (const folder of folders)
      await mkdir(folder);
    await app.runAsync(`cd "${folders[0]}"`);
    await app.page.keyboard.press(NEW_TAB);
    await app.waitForNewTerminalAsync(2);
    await app.runAsync(`cd "${folders[1]}"`);

    await app.quitAsync([]);
    await app.startAsync();

    for (const [index, name] of ["first-folder", "second-folder"].entries()) {
      await app.showTabAsync(index);
      await app.typeAsync("pwd");
      await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(new RegExp(`^\\S*[\\\\/]${name}\\s*$`, "mu"));
    }
    assert.equal(await app.page.getByRole("tab").count(), 2);
  });

  it("opens with one new terminal, and no tab of an old one, once Restore terminals at start is off", async () => {
    const folder: string = path.join(app.work, "left-folder");
    await mkdir(folder);
    await app.runAsync(`cd "${folder}"`);
    await app.page.keyboard.press(NEW_TAB);
    await app.waitForNewTerminalAsync(2);
    await app.runAsync(`cd "${folder}"`);
    await app.turnRestoreOffAsync();

    await app.quitAsync([]);
    await app.startAsync();

    await app.runAsync("pwd");
    expect(await app.readTextAsync()).not.toContain("left-folder");
    assert.equal(await app.terminalTabs.count(), 1);
    assert.equal(await app.page.locator(".xterm").count(), 1);
  });
});

describe("The app's window, where no terminal can open", () => {
  it("opens without a tab for it, and opens a terminal once one can", async () => {
    const app: TerminalApp = await TerminalApp.createAsync();
    try {
      await app.startWithoutHomeAsync();
      const before: number = await app.terminalTabs.count();

      await app.makeHomeAsync();
      await app.page.keyboard.press(NEW_TAB);
      await app.waitForNewTerminalAsync(1);
      await app.runAsync("pwd");

      expect(await app.readTextAsync()).toContain("late-home");
      assert.deepEqual([before, await app.terminalTabs.count()], [0, 1]);
    }
    finally {
      await app.disposeAsync();
    }
  });
});
