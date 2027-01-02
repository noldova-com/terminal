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
const ownFiles: readonly string[] = ["terminals.sqlite", "terminals.sqlite-shm", "terminals.sqlite-wal"];

describe("The terminal's data in the app", () => {
  const promise: string = process.platform === "win32" ? "nobody reads them whom the folder the app is in keeps out" : "no other user of the computer reads them";

  it(`has its databases and the files beside it where ${promise}`, async () => {
    const app: TerminalApp = await TerminalApp.createAsync();
    try {
      await app.startAsync();
      await app.runAsync("echo kept-word-one");

      const names: readonly string[] = await readdir(app.moduleFolder);

      assert.deepEqual(names.filter(t => t.startsWith("terminal.sqlite")).sort(), databaseFiles);
      assert.deepEqual((await readdir(path.join(app.moduleFolder, "terminals"))).sort(), ownFiles);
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
      for (const name of [...databaseFiles, ...ownFiles.map(t => path.join("terminals", t))])
        assert.deepEqual(await WindowsReaders.readAddedAsync(path.join(app.moduleFolder, name), file), [], name);
    }
    finally {
      await app.disposeAsync();
    }
  });
});

describe.runIf(process.platform === "win32")("Who may read a file on Windows", () => {
  const guests: string = "S-1-5-32-546";
  const users: string = "S-1-5-32-545";
  // Git for Windows has a program of the same name, which can come first on the search path.
  const windowsWhoami: string = path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "whoami.exe");

  it("is one more account once it may read, though the folder names it already, and no other for a denial", async () => {
    const folder: string = await makeFolderAsync();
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

  it("is one more account once a denial is gone that kept it out, itself or a group it can be in", async () => {
    const folder: string = await makeFolderAsync();
    try {
      await grantAsync(folder, "/grant", "(OI)(CI)(R)");
      const [open, control, groupControl] = [await makeAsync(folder, "open", null), await makeAsync(folder, "control", guests),
        await makeAsync(folder, "group", "S-1-5-32-547")];

      // Who is in the group a denial names isn't known, so each account that is let in after it counts.
      for (const file of [control, groupControl])
        assert.deepEqual([...await WindowsReaders.readAddedAsync(open, file)].sort(), [users, guests]);
      assert.deepEqual(await WindowsReaders.readAddedAsync(control, open), []);
    }
    finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("leaves no folder when its rules can't be set", async () => {
    const before: readonly string[] = await listAsync();

    await assert.rejects(makeFolderAsync("no-such-program.exe"));

    assert.deepEqual(await listAsync(), before);
  });

  async function listAsync(): Promise<readonly string[]> {
    return (await readdir(tmpdir())).filter(t => t.startsWith("readers-"));
  }

  /** A folder whose readers are known, whatever the folder it is in lets in: the person, the ones nothing keeps out, and the computer's users. */
  async function makeFolderAsync(whoami: string = windowsWhoami): Promise<string> {
    const folder: string = await mkdtemp(path.join(tmpdir(), "readers-"));
    try {
      const { stdout } = await promisify(execFile)(whoami, ["/user", "/fo", "csv", "/nh"]);
      const person: string | undefined = /S-1-[\d-]+/u.exec(stdout)?.[0];
      assert.ok(!Object.isUndefined(person));
      const keepers: readonly string[] = [person, "S-1-5-18", "S-1-5-32-544"];
      await promisify(execFile)("icacls.exe", [folder, "/inheritance:r", "/grant:r", ...keepers.map(t => `*${t}:(OI)(CI)(F)`), `*${users}:(OI)(CI)(R)`]);
    }
    catch (error) {
      await rm(folder, { recursive: true, force: true });
      throw error;
    }
    return folder;
  }

  /** A file with the rules of its folder and, before them, a denial for `denied`. */
  async function makeAsync(folder: string, name: string, denied: string | null): Promise<string> {
    const file: string = path.join(folder, name);
    await writeFile(file, String.empty);
    if (!Object.isNull(denied))
      await grantAsync(file, "/deny", "(R)", denied);
    return file;
  }

  async function grantAsync(file: string, option: string, rights: string, account: string = guests): Promise<void> {
    await promisify(execFile)("icacls.exe", [file, option, `*${account}:${rights}`]);
  }
});
