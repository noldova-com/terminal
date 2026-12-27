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

import { Resources } from "../../src/resources.ts";
import { PowerShellBinding } from "../../src/services/powershell-binding.ts";
import { PowerShellShellAdapter } from "../../src/services/powershell-shell-adapter.ts";

describe("PowerShellShellAdapter", () => {
  it("round trips apostrophes and typographic quotes inside PowerShell paths", () => {
    const adapter: PowerShellShellAdapter = new PowerShellShellAdapter(true);
    for (const mark of ["'", "‘", "’", "‚", "‛"]) {
      const name: string = `Bob${mark}s`;
      const text: string = adapter.writeWord(name, null, true, false, false);
      assert.equal(text, `'Bob${mark}${mark}s'`);
      assert.equal(adapter.readWords(text).value, name);
    }
    for (const mark of ["\"", "“", "”", "„"]) {
      const name: string = `Bob${mark}s`;
      const text: string = adapter.writeWord(name, "\"", true, false, false);
      assert.equal(text, `"Bob\`${mark}s"`);
      assert.equal(adapter.readWords(text).value, name);
    }
  });

  it("reads and writes words with PowerShell's quotes, always expands the home folder, and escapes wildcards where a cmdlet binds them", () => {
    const adapter: PowerShellShellAdapter = new PowerShellShellAdapter(false);

    const binding: PowerShellBinding = new PowerShellBinding(false);
    const commands: readonly (readonly string[])[] = [["Get-Content"], ["Get-Content", "-LiteralPath"], ["git", "add"]];

    assert.deepEqual([adapter.readWords("cat 'it''s").value, adapter.writeWord("a b", null, true, false, false), adapter.writeWord("a[1]", null, true, true, false),
      adapter.expandsHome()], ["it's", "'a b'", "'a`[1`]'", true]);
    assert.deepEqual(commands.map(t => adapter.escapesWildcards(t)), commands.map(t => binding.bindsWildcardPath(t)));
  });

  it("lists its own builtins, looks missing names up itself, ignores case, keeps paths and uses Windows' separator only on Windows", () => {
    const windows: PowerShellShellAdapter = new PowerShellShellAdapter(true);
    const linux: PowerShellShellAdapter = new PowerShellShellAdapter(false);

    assert.deepEqual([windows.listBuiltins(), windows.looksUpMissing, windows.ignoresCase, windows.toLocalPath("/c/work"), windows.separator, linux.separator,
      windows.optionsKeys, windows.folderKeys, windows.takesBareNames], [Resources.powerShellBuiltins, true, true, "/c/work", Resources.windowsSeparator,
      Resources.posixSeparator, Resources.powerShellOptionsKeys, Resources.powerShellFolderKeys, false]);
  });
});
