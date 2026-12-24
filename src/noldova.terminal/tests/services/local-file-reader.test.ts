/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { FolderEntry } from "../../src/models/folder-entry.ts";
import { LocalFileReader } from "../../src/services/local-file-reader.ts";
import { FakeDriveReader } from "../fixtures/fake-drive-reader.fixture.ts";
import { FakeFileSystemReader } from "../fixtures/fake-file-system-reader.fixture.ts";

class ReaderFixture {
  public readonly files: FakeFileSystemReader = new FakeFileSystemReader();
  public readonly drives: FakeDriveReader = new FakeDriveReader();
  public readonly reader: LocalFileReader = new LocalFileReader(this.files, this.drives);

  public link(from: string, to: string): void {
    this.files.links.set(from, false);
    this.files.linkTargets.set(from, to);
  }

  public async readAllAsync(path: string): Promise<readonly unknown[]> {
    return [await this.reader.readRealPathOrNullAsync(path), await this.reader.readEntriesAsync(path, true), await this.reader.readTextOrNullAsync(path),
      await this.reader.isProgramAsync(path), await this.reader.isLinkAsync(`${path}\\x`)];
  }
}

const REFUSED: readonly unknown[] = [null, [], null, false, true];

describe("LocalFileReader", () => {
  it.each(["\\\\server\\share", "\\\\?\\C:\\work", "\\\\.\\C:\\work", "C:work", "\\work", "work", "C:/work", "C:\\a\u0001b", "C:\\a.", "C:\\a \\b", "C:\\a:b",
    "C:\\aux", "C:\\con.txt", "C:\\Nul \\a", "C:\\CONIN$", "C:\\conout$", "C:\\COM1", "C:\\com¹.log", "C:\\COM²", "C:\\COM³", "C:\\lpt9", "C:\\LPT¹", `C:\\${"a".repeat(4_096)}`])(
    "refuses %s without asking the disk", async path => {
      const fixture: ReaderFixture = new ReaderFixture();
      fixture.files.refusesAll = true;

      assert.deepEqual(await fixture.readAllAsync(path), REFUSED);
    });

  it.each([["a share", "\\Device\\LanmanRedirector\\;D:0000\\server\\share"], ["a disc", "\\Device\\CdRom0"], ["a substituted share", "\\??\\UNC\\server\\share"],
    ["a substituted drive that is a share", "\\??\\E:\\work"], ["a substituted drive's own substitute", "\\??\\F:\\work"], ["a drive that is gone", "\\??\\X:\\work"],
    ["a substituted device", "\\??\\C:\\aux"]])("refuses a drive that stands for %s without asking the disk", async (_name, target) => {
    const fixture: ReaderFixture = new ReaderFixture();
    fixture.files.refusesAll = true;
    fixture.drives.targets.set("D:", target).set("E:", "\\Device\\Mup\\server\\share").set("F:", "\\??\\C:\\work");

    assert.deepEqual([await fixture.readAllAsync("D:\\a"), await fixture.readAllAsync("Y:\\a")], [REFUSED, REFUSED]);
  });

  it("reads a local folder, a file, a program and a link, and a folder of a substituted drive at its own place", async () => {
    const fixture: ReaderFixture = new ReaderFixture();
    fixture.drives.targets.set("Q:", "\\??\\C:\\work");
    fixture.files.files.set("C:\\work\\a.txt", "text");
    fixture.link("C:\\work\\out", "\\\\server\\share");
    const reader: LocalFileReader = fixture.reader;

    assert.deepEqual([await reader.readRealPathOrNullAsync("C:\\work\\"), await reader.readRealPathOrNullAsync("q:\\"), await reader.readTextOrNullAsync("Q:\\a.txt"),
      await reader.isProgramAsync("Q:\\a.txt"), await reader.isLinkAsync("C:\\work\\out"), await reader.isLinkAsync("C:\\work\\a.txt"), await reader.readRealPathOrNullAsync("C:")],
      ["C:\\work\\", "C:\\work\\", "text", true, true, false, null]);
  });

  it("follows a link to a local folder, one relative to its own folder too, and never opens one that leads anywhere else", async () => {
    const fixture: ReaderFixture = new ReaderFixture();
    fixture.files.folders.add("C:\\real");
    fixture.files.folders.add("C:\\real\\sub");
    fixture.files.files.set("C:\\real\\b.txt", "b");
    fixture.link("C:\\work\\near", "..\\real");
    fixture.link("C:\\work\\far", "C:\\work\\near\\sub\\");
    fixture.link("C:\\work\\file", "C:\\real\\b.txt");
    for (const [name, target] of [["share", "\\\\server\\share"], ["drive", "D:name"], ["device", "\\\\?\\Volume{1}\\"], ["unread", String.empty], ["loop", "loop"]] as const)
      fixture.link(`C:\\work\\${name}`, target);
    fixture.files.refusesTargets = true;

    assert.deepEqual([await fixture.reader.readRealPathOrNullAsync("C:\\work\\far"), await fixture.reader.readTextOrNullAsync("C:\\work\\near\\b.txt")],
      ["C:\\real\\sub", "b"]);
    for (const name of ["share", "drive", "device", "unread", "loop"])
      assert.deepEqual([await fixture.reader.readRealPathOrNullAsync(`C:\\work\\${name}\\deep`), await fixture.reader.readEntriesAsync(`C:\\work\\${name}`, true)], [null, []]);
    assert.deepEqual(await fixture.reader.readEntriesAsync("C:\\work", true), [new FolderEntry("near", true), new FolderEntry("far", true), new FolderEntry("file", false),
      ...["share", "drive", "device", "unread", "loop"].map(t => new FolderEntry(t, false, true))]);
  });
});
