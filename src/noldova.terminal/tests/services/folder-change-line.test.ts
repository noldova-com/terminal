/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";

import { TerminalShellKind } from "@noldova/terminal.protocol";
import { describe, it } from "vitest";

import { FolderChangeLine } from "../../src/services/folder-change-line.ts";

describe("FolderChangeLine", () => {
  it("quotes a folder for bash and zsh in single quotes, closing and reopening them around each single quote", () => {
    for (const kind of [TerminalShellKind.Bash, TerminalShellKind.Zsh])
      assert.deepEqual(["/work/my app", "/work/it's \"here\"", "/tmp/日本 語/Документы", "/work/$HOME `x` !1 \\ *"].map(t => FolderChangeLine.format(kind, t)), [
        "cd -- '/work/my app'",
        "cd -- '/work/it'\\''s \"here\"'",
        "cd -- '/tmp/日本 語/Документы'",
        "cd -- '/work/$HOME `x` !1 \\ *'"
      ]);
  });

  it("quotes a folder for PowerShell in single quotes as a literal path, doubling each single quote it reads as one, curly ones too", () => {
    assert.deepEqual(["C:\\Work\\my app", "C:\\Work\\it's \"here\"", "C:\\Users\\Пётр\\日本", "C:\\a\u2018b\u2019c\u201ad\u201be", "C:\\$env:x `n [1]"]
      .map(t => FolderChangeLine.format(TerminalShellKind.PowerShell, t)), [
      "Set-Location -LiteralPath 'C:\\Work\\my app'",
      "Set-Location -LiteralPath 'C:\\Work\\it''s \"here\"'",
      "Set-Location -LiteralPath 'C:\\Users\\Пётр\\日本'",
      "Set-Location -LiteralPath 'C:\\a\u2018\u2018b\u2019\u2019c\u201a\u201ad\u201b\u201be'",
      "Set-Location -LiteralPath 'C:\\$env:x `n [1]'"
    ]);
  });

  it("quotes a folder for fish in single quotes, escaping each backslash and single quote", () => {
    assert.deepEqual(["/work/my app", "/work/it's \\ \"q\" $x"].map(t => FolderChangeLine.format(TerminalShellKind.Fish, t)),
      ["cd -- '/work/my app'", "cd -- '/work/it\\'s \\\\ \"q\" $x'"]);
  });

  it("gives no line for a shell whose folder Terminal can't follow", () => {
    for (const kind of [TerminalShellKind.CommandPrompt, TerminalShellKind.Wsl, TerminalShellKind.Other])
      assert.equal(FolderChangeLine.format(kind, "/work"), null);
  });
});
