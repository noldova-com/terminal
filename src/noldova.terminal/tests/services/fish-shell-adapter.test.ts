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

import { ProgramCall } from "../../src/models/program-call.ts";
import { ShellLine } from "../../src/models/shell-line.ts";
import { Resources } from "../../src/resources.ts";
import { FishShellAdapter } from "../../src/services/fish-shell-adapter.ts";

describe("FishShellAdapter", () => {
  it("reads words as fish does: escapes inside single and double quotes, the backslash outside, and a new command after a pipe, a parenthesis or and, or and not", () => {
    const adapter: FishShellAdapter = new FishShellAdapter();

    assert.deepEqual([adapter.readWords("cat 'it\\'s a\\\\b"), adapter.readWords("cat 'x\\y"), adapter.readWords("echo \"a\\\"b\\$c\\n"), adapter.readWords("ls | and not grep x\\ y"), adapter.readWords("echo (ls 'a"),
      adapter.readWords("cat 'a b'c"), adapter.readWords("git and "), adapter.readWords("echo a\\")], [
      new ShellLine(["cat"], 4, "it's a\\b", Resources.singleQuote, true),
      new ShellLine(["cat"], 4, "x\\y", Resources.singleQuote, true),
      new ShellLine(["echo"], 5, "a\"b$c\\n", Resources.doubleQuote, true),
      new ShellLine(["grep"], 18, "x y", null, false),
      new ShellLine(["ls"], 9, "a", Resources.singleQuote, true),
      new ShellLine(["cat"], 4, "a bc", null, true),
      new ShellLine(["git", "and"], 8, String.empty, null, false),
      new ShellLine(["echo"], 5, "a\\", null, false)
    ]);
  });

  it("writes a word as fish reads it: escapes its special characters and a leading ~ outside quotes, and a quote and a backslash inside single quotes", () => {
    const adapter: FishShellAdapter = new FishShellAdapter();

    assert.deepEqual([adapter.writeWord("my src/", null, true, false, false), adapter.writeWord("~/a b", null, true, false, false),
      adapter.writeWord("~/a", null, true, false, true), adapter.writeWord("{x}#*", null, true, false, false),
      adapter.writeWord("it's a\\b", Resources.singleQuote, true, false, false), adapter.writeWord("a\"b$c\\", Resources.doubleQuote, false, false, false)],
    ["my\\ src/", "\\~/a\\ b", "~/a", "\\{x\\}\\#\\*", "'it\\'s a\\\\b'", "\"a\\\"b\\$c\\\\"]);
  });

  it("lists fish's builtins, functions and abbreviations but its helpers, keeps case and paths, and asks for options with its own keys but folders with none", () => {
    const adapter: FishShellAdapter = new FishShellAdapter();

    assert.deepEqual([adapter.listBuiltins(new Set(["fish_config", "_helper"]), new Set(["cd"])), adapter.listBuiltins(null, null), adapter.ignoresCase,
      adapter.toLocalPath("/work"), adapter.separator, adapter.optionsKeys, adapter.takesBareNames, adapter.looksUpMissing, adapter.folderKeys, adapter.takesWindowsNames,
      adapter.escapesWildcards(), adapter.expandsHome(false), adapter.expandsHome(true)],
    [["cd", "fish_config"], [], false, "/work", Resources.posixSeparator, Resources.fishOptionsKeys, false, false, null, false, false, true, false]);
  });

  it("reads PATH's absolute folders and calls a program as it is", () => {
    const adapter: FishShellAdapter = new FishShellAdapter();

    assert.deepEqual([adapter.readSearchFolders("/usr/bin::bin:/opt/my tools"), adapter.toProgramCall("/usr/bin/git", ["status"])],
      [["/usr/bin", "/opt/my tools"], new ProgramCall("/usr/bin/git", ["status"])]);
  });
});
