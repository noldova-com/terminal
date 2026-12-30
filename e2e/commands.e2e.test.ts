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
const isWindows: boolean = process.platform === "win32";
const WAIT: { readonly timeout: number } = { timeout: 20_000 };

describe("The commands of a terminal in the app", () => {
  let app: TerminalApp;

  beforeEach(async () => {
    app = await TerminalApp.createAsync();
    await app.startAsync();
  });

  afterEach(async () => {
    await app.disposeAsync();
  });

  /** The text of the line under the mark of the chosen command, or null while no mark is on the screen. */
  async function readMarkedAsync(): Promise<string | null> {
    const mark: Locator = app.terminal.locator(".nol-terminal-command-mark").filter({ visible: true });
    if (await mark.count() !== 1)
      return null;
    const place = await mark.boundingBox();
    const screen = await app.terminal.locator(".xterm-screen").boundingBox();
    if (Object.isNull(place) || Object.isNull(screen) || place.y < screen.y - 1 || place.y + place.height > screen.y + screen.height + 1)
      return null;
    for (const row of await app.terminal.locator(".xterm-rows > div").all()) {
      const box = await row.boundingBox();
      if (!Object.isNull(box) && Math.abs(box.y - place.y) <= 1)
        return (await row.innerText()).replaceAll("\u00a0", " ").trimEnd();
    }
    return null;
  }

  it("are listed, and a click goes to one far above and its output can be copied", async () => {
    await app.runAsync("echo first-one");
    await app.runLongAsync(isWindows ? "1..200" : "seq 200");
    await app.runAsync("cd no-such-folder");
    assert.ok(!(await app.readTextAsync()).includes("first-one"));

    await app.runCommandAsync("Commands");
    const rows: Locator = app.page.locator("nol-terminal-commands .row");
    await expect.poll(async () => await rows.locator(".name").allInnerTexts(), WAIT)
      .toEqual(["cd no-such-folder", expect.stringContaining("200"), "echo first-one"]);
    assert.equal(await rows.first().getByRole("img", { name: "Failed" }).count(), 1);
    assert.equal(await rows.last().getByRole("img", { name: "Failed" }).count(), 0);

    await rows.last().click();
    await expect.poll(readMarkedAsync, WAIT).toMatch(/echo first-one$/u);

    await rows.last().click({ button: "right" });
    await app.page.getByRole("menuitem", { name: "Copy Output" }).click();
    await expect.poll(async () => (await app.readClipboardAsync()).trim(), WAIT).toBe("first-one");
  });

  it("are reached with the keys, one by one, and the chosen one's output is copied", async () => {
    await app.runAsync("echo first-one");
    await app.runAsync("echo second-one");
    await app.terminal.click();

    const up: string = isMac ? "Meta+ArrowUp" : "Control+Shift+ArrowUp";
    // Right after each other, as a person does who knows where to go.
    await app.page.keyboard.press(up);
    await app.page.keyboard.press(up);
    await expect.poll(readMarkedAsync, WAIT).toMatch(/echo first-one$/u);
    await app.page.keyboard.press(isMac ? "Meta+Shift+c" : "Control+Shift+O");
    await expect.poll(async () => (await app.readClipboardAsync()).trim(), WAIT).toBe("first-one");

    await app.page.keyboard.press(isMac ? "Meta+ArrowDown" : "Control+Shift+ArrowDown");
    await expect.poll(readMarkedAsync, WAIT).toMatch(/echo second-one$/u);
  });
});
