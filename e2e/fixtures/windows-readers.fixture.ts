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
import { promisify } from "node:util";

/** Who may read a file on Windows. */
export class WindowsReaders {
  /** Windows itself and the computer's administrators, whom no user's folder keeps out. */
  private static readonly keepers: readonly string[] = ["S-1-5-18", "S-1-5-32-544"];
  // Reading a file's data or a folder's list is right 1, and all rights and reading as a whole have bits of their own. A rule with flag 2 is only for what
  // the folder will hold, and one that denies lets nobody in.
  private static readonly script: string = "[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; " +
    "(Get-Acl -LiteralPath $env:NOLDOVA_TEST_FILE).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | " +
    "Where-Object { $_.AccessControlType -eq 'Allow' -and -not ([int]$_.PropagationFlags -band 2) -and " +
    "([int]$_.FileSystemRights -band (1 -bor 0x10000000 -bor 0x80000000)) } | ForEach-Object { $_.IdentityReference.Value }";

  /** The accounts that may read a file or list a folder, but for the person's own and the ones nothing keeps out. */
  public static async readOthersAsync(file: string): Promise<readonly string[]> {
    const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WindowsReaders.script],
      { env: { ...process.env, NOLDOVA_TEST_FILE: file } });
    const [user, ...readers]: readonly string[] = stdout.split(/\r?\n/u).filter(t => t.length > 0);
    assert.ok(readers.length > 0, `Nobody may read ${file}, so its rules weren't read.`);
    return [...new Set(readers)].filter(t => t !== user && !WindowsReaders.keepers.includes(t));
  }

  /** The accounts that may read `file` but not `control`, which only has the rules of the folder both are in. */
  public static async readAddedAsync(file: string, control: string): Promise<readonly string[]> {
    const inherited: readonly string[] = await WindowsReaders.readOthersAsync(control);
    return (await WindowsReaders.readOthersAsync(file)).filter(t => !inherited.includes(t));
  }
}
