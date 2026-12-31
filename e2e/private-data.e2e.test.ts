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
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { describe, it } from "vitest";

import { TerminalApp } from "./fixtures/terminal-app.fixture.ts";
import { WindowsReaders } from "./fixtures/windows-readers.fixture.ts";

const databaseFiles: readonly string[] = ["terminal.sqlite", "terminal.sqlite-shm", "terminal.sqlite-wal"];

describe("The terminal's data in the app", () => {
  const promise: string = process.platform === "win32" ? "nobody reads them whom the folder the app is in keeps out" : "no other user of the computer reads them";

  it(`has its database and the files beside it where ${promise}`, async () => {
    const app: TerminalApp = await TerminalApp.createAsync();
    try {
      await app.startAsync();
      await app.runAsync("echo kept-word-one");

      const names: readonly string[] = await readdir(app.moduleFolder);

      assert.deepEqual(names.filter(t => t.startsWith("terminal.sqlite")).sort(), databaseFiles);
      if (process.platform !== "win32") {
        assert.equal((await stat(app.moduleFolder)).mode & 0o777, 0o700);
        return;
      }
      // What any program makes in that folder has its rules, and the app's files may let in nobody more.
      const folder: string = path.join(app.baseFolder, "control");
      const file: string = path.join(folder, "file");
      await mkdir(folder);
      await writeFile(file, String.empty);
      assert.deepEqual(await WindowsReaders.readAddedAsync(app.moduleFolder, folder), []);
      for (const name of databaseFiles)
        assert.deepEqual(await WindowsReaders.readAddedAsync(path.join(app.moduleFolder, name), file), [], name);
    }
    finally {
      await app.disposeAsync();
    }
  });
});

describe.runIf(process.platform === "win32")("Who may read a file on Windows", () => {
  const guests: string = "S-1-5-32-546";

  it("is one more account once it may read, though the folder names it already, and no other for a denial", async () => {
    const folder: string = await mkdtemp(path.join(tmpdir(), "readers-"));
    try {
      await grantAsync(folder, "/grant", "(OI)(CI)(RA)");
      const [control, granted, denied] = ["control", "granted", "denied"].map(t => path.join(folder, t));
      assert.ok(!Object.isUndefined(control) && !Object.isUndefined(granted) && !Object.isUndefined(denied));
      for (const file of [control, granted, denied])
        await writeFile(file, String.empty);
      await grantAsync(granted, "/grant", "(R)");
      await grantAsync(denied, "/deny", "(R)");

      assert.deepEqual([await WindowsReaders.readAddedAsync(granted, control), await WindowsReaders.readAddedAsync(denied, control)], [[guests], []]);
    }
    finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  async function grantAsync(file: string, option: string, rights: string): Promise<void> {
    await promisify(execFile)("icacls.exe", [file, option, `*${guests}:${rights}`]);
  }
});
