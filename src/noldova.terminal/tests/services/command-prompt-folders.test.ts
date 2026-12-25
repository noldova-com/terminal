/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { ProcessExit } from "@noldova/desktop.runtime";
import { describe, it } from "vitest";

import { CommandExitedException } from "../../src/exceptions/command-exited.exception.ts";
import { CommandPromptFolders } from "../../src/services/command-prompt-folders.ts";
import { FakeCommandRunner } from "../fixtures/fake-command-runner.fixture.ts";
import { FakeDriveReader } from "../fixtures/fake-drive-reader.fixture.ts";
import { FakeFileSystemReader } from "../fixtures/fake-file-system-reader.fixture.ts";

const REG: string = "C:\\Windows\\System32\\reg.exe";
const MACHINE: string = "HKLM\\Software\\Microsoft\\Command Processor";
const PERSON: string = "HKCU\\Software\\Microsoft\\Command Processor";
const PERSON_PARENT: string = "HKCU\\Software\\Microsoft";

class FoldersFixture {
  public readonly files: FakeFileSystemReader = new FakeFileSystemReader();
  public readonly drives: FakeDriveReader = new FakeDriveReader();
  public readonly runner: FakeCommandRunner = new FakeCommandRunner();
  public readonly folders: CommandPromptFolders;

  public constructor(environment: Readonly<Record<string, string>> = { SystemRoot: "C:\\Windows" }) {
    this.folders = new CommandPromptFolders(this.files, this.drives, this.runner, environment["SystemRoot"]);
    this.files.folders.add("C:\\work").add("C:\\work\\").add("C:\\");
    this.runner.answersByLastArgument
      .set(MACHINE, `\r\nHKEY_LOCAL_MACHINE\\Software\\Microsoft\\Command Processor\r\n    CompletionChar    REG_DWORD    0x40\r\n    EnableExtensions    REG_DWORD    0x1\r\n`)
      .set(PERSON, "\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Command Processor\r\n    NotAutoRun    REG_SZ    x\r\n");
  }
}

const missing: CommandExitedException = new CommandExitedException("reg.exe", new ProcessExit(1, null));

describe("CommandPromptFolders", () => {
  it("finds a folder of this computer as the shell will name it", async () => {
    const fixture: FoldersFixture = new FoldersFixture();
    fixture.drives.targets.set("Q:", "\\??\\C:\\work");
    fixture.files.folders.add("C:\\it's (a) & b=c, d; ^x ü");

    const found: readonly (string | null)[] = await Promise.all(["C:\\work", "C:/work/", "C:\\work\\gone\\..\\", "C:\\", "Q:\\", "C:\\it's (a) & b=c, d; ^x ü"]
      .map(t => fixture.folders.findOrNullAsync(t)));

    assert.deepEqual(found, ["C:\\work", "C:\\work", "C:\\work", "C:\\", "Q:\\", "C:\\it's (a) & b=c, d; ^x ü"]);
  });

  it.each(["\\\\server\\share", "//server/share", "Z:\\share", "\\\\?\\C:\\work", "C:\\100%", "C:\\hey!", "C:\\a\"b", "C:\\a\u0007b", "C:\\work.", "C:\\work ", "C:\\work.\\x",
    "C:\\aux", "C:\\far\\x"])("refuses %s without asking the disk whether it exists", async folder => {
    const fixture: FoldersFixture = new FoldersFixture();
    fixture.drives.targets.set("Z:", "\\Device\\LanmanRedirector\\;Z:0000\\server\\share");
    fixture.files.linkTargets.set("C:\\far", "\\\\server\\share");
    fixture.files.isFolderAsync = t => Promise.reject(new Error(`The disk was asked for ${t}.`));

    assert.equal(await fixture.folders.findOrNullAsync(folder), null);
  });

  it("refuses a folder that doesn't exist", async () => {
    assert.equal(await new FoldersFixture().folders.findOrNullAsync("C:\\gone"), null);
  });

  it("asks the system folder's reg.exe for an AutoRun value of the machine and of the person", async () => {
    const none: FoldersFixture = new FoldersFixture();
    const machine: FoldersFixture = new FoldersFixture();
    machine.runner.answersByLastArgument.set(MACHINE, "\r\nHKEY_LOCAL_MACHINE\\Software\\Microsoft\\Command Processor\r\n    AutoRun    REG_SZ    C:\\start.cmd\r\n");
    const person: FoldersFixture = new FoldersFixture();
    person.runner.answersByLastArgument.set(PERSON, "\r\n    autorun    REG_EXPAND_SZ    %X%\r\n");

    assert.deepEqual([await none.folders.hasAutoRunAsync(), await machine.folders.hasAutoRunAsync(), await person.folders.hasAutoRunAsync()], [false, true, true]);
    assert.deepEqual(none.runner.runs.map(t => [t.file, ...t.args]), [[REG, "query", MACHINE], [REG, "query", PERSON]]);
  });

  it("counts a key that isn't there as no value, and one that can't be read as set", async () => {
    const absent: FoldersFixture = new FoldersFixture();
    absent.runner.answersByLastArgument.set(PERSON, missing).set(PERSON_PARENT, "\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Clipboard\r\n");
    const locked: FoldersFixture = new FoldersFixture();
    locked.runner.answersByLastArgument.set(PERSON, missing).set(PERSON_PARENT, "\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Command Processor\r\n");
    const failing: FoldersFixture = new FoldersFixture();
    failing.runner.answersByLastArgument.clear();
    const rootless: readonly FoldersFixture[] = [new FoldersFixture({}), new FoldersFixture({ SystemRoot: String.empty })];

    assert.deepEqual(await Promise.all([absent, locked, failing, ...rootless].map(t => t.folders.hasAutoRunAsync())), [false, true, true, true, true]);
    assert.deepEqual(rootless.flatMap(t => t.runner.runs), []);
  });

  it("compares folders without case and a last separator", () => {
    assert.deepEqual([CommandPromptFolders.isSame("C:\\Work\\", "c:\\work"), CommandPromptFolders.isSame("C:\\", "c:\\"), CommandPromptFolders.isSame("C:\\work", "C:\\w")],
      [true, true, false]);
  });
});
