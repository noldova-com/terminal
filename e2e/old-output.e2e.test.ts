/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TerminalApp } from "./fixtures/terminal-app.fixture.ts";

const isWindows: boolean = process.platform === "win32";

describe("A terminal's text in the app", () => {
  let app: TerminalApp;

  beforeEach(async () => {
    app = await TerminalApp.createAsync();
    await app.startAsync();
  });

  afterEach(async () => {
    await app.disposeAsync();
  });

  it("asks before it stops a running command, and is back after quitting", async () => {
    await app.runAsync("echo kept-word-one");
    await app.typeAsync(isWindows ? "Start-Sleep 300" : "sleep 300");
    await app.waitForKeptAsync("300");

    await app.quitAsync(["Close", "Stop the work and quit"]);
    await app.startAsync();

    const text: string = await app.readTextAsync();
    assert.match(text, /^kept-word-one\s*$/mu);
    assert.match(text, /"(?:Start-Sleep|sleep) 300" was stopped\. This is a new shell\./u);
  });

  it("is back after a crash, also what was there before the last start", async () => {
    await app.runAsync("echo kept-word-one");
    await app.waitForKeptAsync("kept-word-one");
    await app.crashAsync();
    await app.startAsync();
    await app.runAsync("echo kept-word-two");
    await app.waitForKeptAsync("kept-word-two");

    await app.crashAsync();
    await app.startAsync();

    const text: string = await app.readTextAsync();
    assert.match(text, /^kept-word-one\s*$/mu);
    assert.match(text, /^kept-word-two\s*$/mu);
  });

  it("is gone from the screen and the disk once it is cleared", async () => {
    await app.runAsync("echo kept-word-one");
    await app.waitForKeptAsync("kept-word-one");

    await app.runCommandAsync("Clear terminal");

    await expect.poll(async () => await app.readTextAsync(), { timeout: 20_000 }).not.toContain("kept-word-one");
    await app.waitForKeptAsync("kept-word-one", false);
  });
});
