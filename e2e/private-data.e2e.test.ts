/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, it } from "vitest";

import { TerminalApp } from "./fixtures/terminal-app.fixture.ts";

const databaseFiles: readonly string[] = ["terminal.sqlite", "terminal.sqlite-shm", "terminal.sqlite-wal"];
/** Windows itself and the computer's administrators, whom no user's folder keeps out. */
const windowsKeepers: readonly string[] = ["S-1-5-18", "S-1-5-32-544"];

describe("The terminal's data in the app", () => {
  let app: TerminalApp;

  beforeEach(async () => {
    app = await TerminalApp.createAsync();
    await app.startAsync();
  });

  afterEach(async () => {
    await app.disposeAsync();
  });

  it("has its database and the files beside it where no other user of the computer reads them", async () => {
    await app.runAsync("echo kept-word-one");

    const names: readonly string[] = await readdir(app.moduleFolder);

    assert.deepEqual(names.filter(t => t.startsWith("terminal.sqlite")).sort(), databaseFiles);
    if (process.platform === "win32") {
      // The app relies on the folder it is in there, so it may let in nobody whom that folder keeps out.
      const letIn: readonly string[] = await readOtherUsersAsync(app.baseFolder);
      for (const name of [".", ...databaseFiles])
        assert.deepEqual((await readOtherUsersAsync(path.join(app.moduleFolder, name))).filter(t => !letIn.includes(t)), [], name);
    }
    else
      assert.equal((await stat(app.moduleFolder)).mode & 0o777, 0o700);
  });

  async function readOtherUsersAsync(file: string): Promise<readonly string[]> {
    const script: string = "[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; " +
      "(Get-Acl -LiteralPath $env:NOLDOVA_TEST_FILE).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.IdentityReference.Value }";
    const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script],
      { env: { ...process.env, NOLDOVA_TEST_FILE: file } });
    const [user, ...holders]: readonly string[] = stdout.split(/\r?\n/u).filter(t => t.length > 0);
    assert.ok(holders.length > 0);
    return holders.filter(t => t !== user && !windowsKeepers.includes(t));
  }
});
