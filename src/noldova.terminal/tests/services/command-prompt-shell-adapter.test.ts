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
import { CommandPromptShellAdapter } from "../../src/services/command-prompt-shell-adapter.ts";

const ADAPTER: CommandPromptShellAdapter = new CommandPromptShellAdapter();

describe("CommandPromptShellAdapter", () => {
  it("reads words as Command Prompt does, with its quotes, its escape and its own word and command breaks", () => {
    assert.deepEqual(["", "dir", "cd /d C:\\my", "type \"a b\\c", "type a\" \"b", "echo a^&b", "echo ^", "echo \"^&\" x", "cls&&(dir|find ", "copy a,b;c=d>e"].map(t => ADAPTER.readWords(t)), [
      new ShellLine([], 0, "", null, false),
      new ShellLine([], 0, "dir", null, false),
      new ShellLine(["cd", "/d"], 6, "C:\\my", null, false),
      new ShellLine(["type"], 5, "a b\\c", "\"", true),
      new ShellLine(["type"], 5, "a b", null, false),
      new ShellLine(["echo"], 5, "a&b", null, false),
      new ShellLine(["echo"], 5, "^", null, false),
      new ShellLine(["echo", "^&"], 10, "x", null, false),
      new ShellLine(["find"], 15, "", null, false),
      new ShellLine(["copy", "a", "b", "c", "d"], 13, "e", null, false)
    ]);
  });

  it("quotes a name with a space or a character Command Prompt reads itself, and closes the quote of a whole word only", () => {
    assert.deepEqual(["plain.txt", "a b", "a&b", "a^b", "a(b", "a)b"].map(t => ADAPTER.writeWord(t, null, true)), ["plain.txt", "\"a b\"", "\"a&b\"", "\"a^b\"", "\"a(b\"", "\"a)b\""]);
    assert.deepEqual([ADAPTER.writeWord("my src\\", null, false), ADAPTER.writeWord("plain", "\"", true)], ["\"my src\\", "\"plain\""]);
  });

  it("splits PATH with its quotes left out, lists its own commands, expands no home and escapes no wildcard", () => {
    assert.deepEqual([ADAPTER.readSearchFolders("C:\\a;;\"C:\\b c\";"), ADAPTER.listBuiltins().includes("dir"), ADAPTER.expandsHome(), ADAPTER.escapesWildcards(), ADAPTER.toLocalPath("C:\\a"),
      ADAPTER.toProgramCall("a", ["b"])], [["C:\\a", "C:\\b c"], true, false, false, "C:\\a", new ProgramCall("a", ["b"])]);
  });
});
