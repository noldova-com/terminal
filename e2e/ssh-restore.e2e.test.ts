/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TerminalApp } from "./fixtures/terminal-app.fixture.ts";

const WAIT: { readonly timeout: number } = { timeout: 20_000 };

// Windows takes its own ssh before any other, and the home folder with its config can't be another one there.
describe.skipIf(process.platform === "win32")("An SSH tab in the app", () => {
  const searchPath: string | undefined = process.env["PATH"];
  let app: TerminalApp;
  let starts: string;

  /** A stand-in for ssh writes down each connection and gives a shell, so no other computer is needed. */
  beforeEach(async () => {
    app = await TerminalApp.createAsync();
    const home: string = path.dirname(app.work);
    const programs: string = path.join(home, "programs");
    starts = path.join(home, "connections");
    await mkdir(programs);
    await mkdir(path.join(home, ".ssh"), { mode: 0o700 });
    await writeFile(path.join(home, ".ssh", "config"), "Host lab\n  HostName lab.invalid\n", { mode: 0o600 });
    await writeFile(starts, "");
    await writeFile(path.join(programs, "ssh"),
      `#!/bin/sh\ncase "$1" in -*) exit 1;; esac\necho "$1" >> "${starts}"\necho "text of the other computer"\nPS1='$ ' ENV= exec /bin/sh -i\n`, { mode: 0o755 });
    process.env["PATH"] = `${programs}:${searchPath ?? String.empty}`;
    await app.startAsync();
  });

  afterEach(async () => {
    process.env["PATH"] = searchPath;
    await app.disposeAsync();
  });

  it("is back after a crash without a connection and without its old text, and connects at Enter", async () => {
    const local: string = await app.page.getByRole("tab").first().getAttribute("aria-label") ?? String.empty;
    await app.runCommandAsync("Machines");
    // The list of machines is closed until a person opens it.
    await app.page.locator("[aria-controls='nol-terminal-machines-machines'][aria-expanded='false']").click();
    await app.page.getByRole("button", { name: /^lab/u }).first().click();
    await expect.poll(async () => await app.readTextAsync(), WAIT).toContain("text of the other computer");
    await app.page.getByRole("tab", { name: local, exact: true }).click();
    await expect.poll(async () => await app.readTextAsync(), WAIT).not.toContain("text of the other computer");
    // The text of this tab is written after that of the other, so its file shows that the other's would be there too.
    await app.runAsync("echo kept-word-one");
    await app.waitForKeptAsync("kept-word-one");
    assert.doesNotMatch(await app.readKeptAsync(), /text of the other computer/u);

    await app.crashAsync();
    await app.startAsync(false, /(?:[$%#>]|Press Enter to connect\.)$/u);
    await app.page.getByRole("tab", { name: "lab", exact: true }).click();
    await expect.poll(async () => await app.readTextAsync(), WAIT).toContain("Not connected. Press Enter to connect.");
    assert.doesNotMatch(await app.readTextAsync(), /text of the other computer/u);
    await app.page.keyboard.type("ls");
    const before: string = await readFile(starts, "utf8");
    await app.page.keyboard.press("Enter");

    await expect.poll(async () => await app.readTextAsync(), WAIT).toContain("text of the other computer");
    assert.deepEqual([before, await readFile(starts, "utf8")], ["lab\n", "lab\nlab\n"]);
  });
});
