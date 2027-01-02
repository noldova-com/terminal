/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import type { Locator } from "playwright";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TerminalApp } from "./fixtures/terminal-app.fixture.ts";

const isMac: boolean = process.platform === "darwin";
const WAIT: { readonly timeout: number } = { timeout: 20_000 };

describe("Keys in the app, with the focus in a terminal", () => {
  let app: TerminalApp;

  beforeEach(async () => {
    app = await TerminalApp.createAsync();
    await app.startAsync();
  });

  afterEach(async () => {
    await app.disposeAsync();
  });

  it("open a new terminal tab right after the one in front, which takes what is typed next", async () => {
    await app.terminal.click();
    const tabs: Locator = app.page.getByRole("tab");
    const before: number = await tabs.count();

    await app.page.keyboard.press(isMac ? "Meta+t" : "Control+Shift+T");
    await expect.poll(async () => await tabs.count(), WAIT).toBe(before + 1);
    await app.waitForNewTerminalAsync(2);
    await app.page.keyboard.type("echo typed-in-the-new-one");
    await app.page.keyboard.press("Enter");

    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^typed-in-the-new-one\s*$/mu);
    assert.equal(await tabs.last().getAttribute("aria-selected"), "true");
  });

  it("find text and clear the terminal, and none of them reaches the shell", async () => {
    await app.runAsync("echo word-to-find");
    await app.terminal.click();

    await app.page.keyboard.press(isMac ? "Meta+f" : "Control+Shift+F");
    const field: Locator = app.page.getByRole("textbox", { name: "Find in terminal" });
    await field.waitFor(WAIT);
    await app.page.keyboard.type("word-to-find");
    assert.equal(await field.inputValue(), "word-to-find");
    await app.page.keyboard.press("Escape");
    await expect.poll(async () => await field.count(), WAIT).toBe(0);

    await app.page.keyboard.press(isMac ? "Meta+Shift+k" : "Control+Shift+K");
    await expect.poll(async () => await app.readTextAsync(), WAIT).not.toContain("word-to-find");
    await app.waitForPromptAsync();
    await app.runAsync("echo still-here");

    const text: string = await app.readTextAsync();
    assert.ok(text.includes("still-here") && !text.includes("word-to-find"));
  });
});
