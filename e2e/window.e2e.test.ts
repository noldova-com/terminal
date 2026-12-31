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
    await app.page.keyboard.press(process.platform === "darwin" ? "Meta+t" : "Control+Shift+T");
    await app.waitForNewTerminalAsync(2);
    await app.runAsync(`cd "${folders[1]}"`);

    await app.quitAsync([]);
    await app.startAsync();

    for (const [index, name] of ["first-folder", "second-folder"].entries()) {
      await app.page.getByRole("tab").nth(index).click();
      await app.waitForPromptAsync();
      await app.typeAsync("pwd");
      await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(new RegExp(`^\\S*[\\\\/]${name}\\s*$`, "mu"));
    }
    assert.equal(await app.page.getByRole("tab").count(), 2);
  });
});
