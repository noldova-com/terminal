/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import "@noldova/context.core";

import assert from "node:assert/strict";
import path from "node:path";

import { describe, it } from "vitest";

import { Resources } from "../../src/resources.ts";
import { PosixShellAdapter } from "../../src/services/posix-shell-adapter.ts";

describe("PosixShellAdapter", () => {
  it("reads and writes words with POSIX quotes, expanding the home folder only outside quotes and escaping no wildcards", () => {
    const adapter: PosixShellAdapter = new PosixShellAdapter(false, null, null, false);

    assert.deepEqual([adapter.readWords("cat 'my f").value, adapter.writeWord("my file", "\"", true, false, false), adapter.escapesWildcards(),
      adapter.expandsHome(false), adapter.expandsHome(true)], ["my f", "\"my file\"", false, true, false]);
  });

  it("takes the names the shell reported and its builtins once each, without helpers, autocd and suffix aliases", () => {
    const adapter: PosixShellAdapter = new PosixShellAdapter(false, null, null, false);

    assert.deepEqual(adapter.listBuiltins(new Set<string>(["mkcd", "_helper", Resources.autocdName, `${Resources.suffixAliasNameStart}txt`]),
      new Set<string>(["cd", "mkcd"])), ["cd", "mkcd"]);
    assert.deepEqual(adapter.listBuiltins(null, null), []);
  });

  it("uses slashes, keeps paths as they are, ignores case only on Windows, and has the options and folder keys it was given", () => {
    const windows: PosixShellAdapter = new PosixShellAdapter(true, "keys", "folder", false);
    const linux: PosixShellAdapter = new PosixShellAdapter(false, null, null, false);

    assert.deepEqual([windows.separator, windows.toLocalPath("/c/work", null), windows.ignoresCase, linux.ignoresCase, windows.optionsKeys, linux.optionsKeys,
      windows.folderKeys, linux.folderKeys, linux.takesBareNames, linux.looksUpMissing], [Resources.posixSeparator, "/c/work", true, false, "keys", null, "folder", null,
      false, false]);
  });

  it("reads Git Bash's drive and temporary folders as the Windows folders they name, refuses other absolute paths, and takes bare program names", () => {
    const adapter: PosixShellAdapter = new PosixShellAdapter(true, null, null, true);
    const temporary: string = path.win32.join("C:", "Temp");

    assert.deepEqual([adapter.toLocalPath("/c/work/src", temporary), adapter.toLocalPath("/tmp/x", temporary), adapter.toLocalPath("/tmp", temporary),
      adapter.toLocalPath("/tmpx", temporary), adapter.toLocalPath("/tmp/x", null), adapter.toLocalPath("/usr/bin", temporary), adapter.toLocalPath("src", temporary),
      adapter.takesBareNames], [path.win32.join("C:", "work", "src"), path.win32.join(temporary, "x"), temporary, null, null, null, "src", true]);
  });

  it("reads Git Bash's other absolute paths under Git's folder, with /bin as Git's usr/bin, and keeps drives and the temporary folder first", () => {
    const root: string = path.win32.join("C:", "Program Files", "Git");
    const adapter: PosixShellAdapter = new PosixShellAdapter(true, null, null, true, root);
    const temporary: string = path.win32.join("C:", "Temp");

    assert.deepEqual([adapter.toLocalPath("/", temporary), adapter.toLocalPath("/etc/profile.d/", temporary), adapter.toLocalPath("/bin", temporary),
      adapter.toLocalPath("/bin/ls", temporary), adapter.toLocalPath("/binx", temporary), adapter.toLocalPath("/c/work", temporary), adapter.toLocalPath("/tmp/x", temporary),
      adapter.toLocalPath("/tmp/x", null), adapter.toLocalPath("/tmp", "Temp"), adapter.toLocalPath("/tmpx", temporary)],
    [root, path.win32.join(root, "etc", "profile.d"), path.win32.join(root, "usr", "bin"), path.win32.join(root, "usr", "bin", "ls"), path.win32.join(root, "binx"),
      path.win32.join("C:", "work"), path.win32.join(temporary, "x"), null, null, path.win32.join(root, "tmpx")]);
  });

  it.each([
    ["/./bin/ls", "C:\\Git\\usr\\bin\\ls"], ["/usr/../bin/", "C:\\Git\\usr\\bin"], ["/../etc", "C:\\Git\\etc"], ["/etc/../..", "C:\\Git"], ["/./tmp/x", "C:\\Temp\\x"], ["/./c/work", "C:\\work"],
    ["/c/../etc", "C:\\Git\\etc"], ["/c/work/../src", "C:\\src"], ["//usr/bin/", null], ["//server/share", null], ["//c/work", null], ["//tmp", null]
  ])("resolves the dots in Git Bash's path %s before it looks where that lies, and leaves a share alone", (value, expected) => {
    const adapter: PosixShellAdapter = new PosixShellAdapter(true, null, null, true, "C:\\Git");

    assert.equal(adapter.toLocalPath(value, "C:\\Temp"), expected);
  });

  it.each([
    ["/c/work", "C:\\work", "C:\\work"], ["/tmp", "C:\\Temp", "C:\\Temp"], ["/tmp/x", "C:\\Temp\\x", "C:\\Temp\\x"], ["/./c/work", "C:\\work", null],
    ["/./c/work/", "C:\\work\\", null], ["/./tmp", "C:\\Temp", null], ["/./tmp/x", "C:\\Temp\\x", null], ["/usr/../tmp/x", "C:\\Temp\\x", null]
  ])("reads %s as a drive or temporary folder with Git's folder known, and only without dots before it when not", (value, known, unknown) => {
    const git: PosixShellAdapter = new PosixShellAdapter(true, null, null, true, "C:\\Git");
    const other: PosixShellAdapter = new PosixShellAdapter(true, null, null, true);

    assert.deepEqual([git.toLocalPath(value, "C:\\Temp"), other.toLocalPath(value, "C:\\Temp")], [known, unknown]);
  });

  it("keeps a bash's paths as they are off Windows", () => {
    const adapter: PosixShellAdapter = new PosixShellAdapter(false, null, null, true);

    assert.deepEqual([adapter.toLocalPath("/c/work", null), adapter.takesBareNames], ["/c/work", false]);
  });
});
