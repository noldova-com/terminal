/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TerminalApp } from "./fixtures/terminal-app.fixture.ts";

const NEW_TAB: string = process.platform === "darwin" ? "Meta+t" : "Control+Shift+T";
const WAIT: { readonly timeout: number; readonly interval: number } = { timeout: 40_000, interval: 100 };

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
    for (const [index, folder] of folders.entries())
      await app.markAsync(folder, `${index}-here`);
    await app.runAsync(`cd "${folders[0]}"`);
    await app.page.keyboard.press(NEW_TAB);
    await app.waitForNewTerminalAsync(2);
    await app.runAsync(`cd "${folders[1]}"`);

    await app.quitAsync([]);
    await app.startAsync();

    for (const index of folders.keys()) {
      await app.showTabAsync(index);
      await app.waitForMarkAsync(`${index}-here`);
    }
    assert.equal(await app.page.getByRole("tab").count(), 2);
  });

  it("opens with one new terminal, and no tab of an old one, once Restore terminals at start is off", async () => {
    const folder: string = path.join(app.work, "left-folder");
    await app.markAsync(folder, "left-here");
    await app.runAsync(`cd "${folder}"`);
    await app.page.keyboard.press(NEW_TAB);
    await app.waitForNewTerminalAsync(2);
    await app.runAsync(`cd "${folder}"`);
    await app.turnRestoreAsync(false);

    await app.quitAsync([]);
    await app.startAsync();

    await app.waitForMarkAsync("home-here");
    expect(await app.readTextAsync()).not.toContain("left-here");
    assert.equal(await app.terminalTabs.count(), 1);
    assert.equal(await app.page.locator(".xterm").count(), 1);
  });

  it("brings back only the last run's terminal once Restore terminals at start is on again after starts without it", async () => {
    await app.turnRestoreAsync(false);
    for (const run of ["one", "two", "three"]) {
      await app.quitAsync([]);
      await app.startAsync();
      const folder: string = path.join(app.work, run);
      await app.markAsync(folder, `${run}-here`);
      await app.runAsync(`cd "${folder}"`);
    }
    await app.turnRestoreAsync(true);

    await app.quitAsync([]);
    await app.startAsync();

    await app.waitForMarkAsync("three-here");
    assert.equal(await app.terminalTabs.count(), 1);
  });

  it.each([true, false])("keeps its terminals when its page loads again, with Restore terminals at start %s", async isOn => {
    if (!isOn) {
      await app.turnRestoreAsync(false);
      await app.page.getByRole("tab").first().click();
    }
    const folder: string = path.join(app.work, "kept-folder");
    await app.markAsync(folder, "kept-here");
    await app.runAsync(`cd "${folder}"`);

    await app.reloadAsync();

    await app.waitForMarkAsync("kept-here");
    assert.equal(await app.terminalTabs.count(), 1);
  });
});

describe("The app's second window", () => {
  let app: TerminalApp;

  beforeEach(async () => {
    app = await TerminalApp.createAsync();
    await app.startAsync();
  });

  afterEach(async () => {
    await app.disposeAsync();
  });

  it("opens with a new terminal of its own, and closing its tab leaves the first window's shell running", async () => {
    const folder: string = path.join(app.work, "first-window");
    await app.markAsync(folder, "first-here");
    await app.runAsync(`cd "${folder}"`);

    const first: Page = await app.openWindowAsync();
    await app.markAsync(path.join(app.work, "second-window"), "second-here");
    const count: number = await app.terminalTabs.count();
    const text: string = await app.readTextAsync();
    await app.closeTabAsync();
    app.show(first);
    await app.markAsync(folder, "later-here");

    await app.waitForMarkAsync("later-here");
    assert.equal(await app.terminalTabs.count(), 1);
    assert.equal(count, 1);
    expect(text).not.toContain("first-window");
  });

  it("takes over the terminal a program runs in from a window that closes, but not an idle one, and a new window opens with its own", async () => {
    const program: string = path.join(app.work, "answers.mjs");
    await writeFile(program, 'console.log("program-ready"); process.stdin.on("data", t => console.log(`got-${String(t).trim()}`));');
    await app.page.keyboard.press(NEW_TAB);
    await app.waitForNewTerminalAsync(2);
    await app.typeAsync(`${process.platform === "win32" ? "& " : ""}"${process.execPath}" "${program}"`);
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^program-ready/mu);

    const first: Page = await app.openWindowAsync();
    const second: Page = app.page;
    app.show(first);
    await app.closeWindowAsync();
    app.show(second);
    await expect.poll(async () => await app.terminalTabs.count(), WAIT).toBe(2);
    await app.terminalTabs.nth(1).click();
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^program-ready/mu);
    await app.typeAsync("hello");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^got-hello/mu);

    await app.openWindowAsync();

    assert.equal(await app.terminalTabs.count(), 1);
    expect(await app.readTextAsync()).not.toContain("program-ready");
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
      await app.waitForMarkAsync("late-here");

      assert.deepEqual([before, await app.terminalTabs.count()], [0, 1]);
    }
    finally {
      await app.disposeAsync();
    }
  });
});
