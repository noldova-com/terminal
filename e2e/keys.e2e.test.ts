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

  it("find the typed text, clear the terminal and open a new tab, and none of them reaches the shell", async () => {
    await app.runAsync("echo word-to-find");
    await app.terminal.click();

    await app.page.keyboard.press(isMac ? "Meta+f" : "Control+Shift+F");
    const field: Locator = app.page.getByRole("textbox", { name: "Find in terminal" });
    await field.waitFor(WAIT);
    await app.page.keyboard.type("word-to-find");
    assert.equal(await field.inputValue(), "word-to-find");
    await app.page.keyboard.press("Escape");

    await app.terminal.click();
    await app.page.keyboard.press(isMac ? "Meta+Shift+k" : "Control+Shift+K");
    await expect.poll(async () => await app.readTextAsync(), WAIT).not.toContain("word-to-find");
    // The runtime answers with the prompt a moment after the text is gone.
    await app.waitForPromptAsync();
    assert.ok(!(await app.readTextAsync()).includes("word-to-find"));

    const tabs: Locator = app.page.getByRole("tab");
    const before: number = await tabs.count();
    await app.page.keyboard.press(isMac ? "Meta+t" : "Control+Shift+T");
    await expect.poll(async () => await tabs.count(), WAIT).toBe(before + 1);
    await app.waitForNewTerminalAsync(2);
  });

  it.skipIf(isMac)("has no settings page for the local AI, which needs a Mac", async () => {
    await app.page.keyboard.press("Control+Comma");
    await app.page.getByRole("treeitem", { name: "Terminal", exact: true }).waitFor(WAIT);

    assert.equal(await app.page.getByRole("treeitem", { name: "Local AI" }).count(), 0);
  });
});
