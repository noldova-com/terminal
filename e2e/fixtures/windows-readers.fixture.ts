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

/** An account a rule lets read a file, and the accounts whose denial stands before that rule. */
class Reader {
  public readonly account: string;
  public readonly denied: readonly string[];

  public constructor(account: string, denied: readonly string[]) {
    this.account = account;
    this.denied = denied;
  }
}

/** Who may read a file on Windows. */
export class WindowsReaders {
  /** Windows itself and the computer's administrators, whom no user's folder keeps out. */
  private static readonly keepers: readonly string[] = ["S-1-5-18", "S-1-5-32-544"];
  // Reading a file's data or a folder's list is right 1, and all rights and reading as a whole have bits of their own. A rule with flag 2 is only for what
  // the folder will hold. Windows goes through the rules in their order, so a denial counts for the rules after it.
  private static readonly script: string = "[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; " +
    "(Get-Acl -LiteralPath $env:NOLDOVA_TEST_FILE).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | " +
    "Where-Object { -not ([int]$_.PropagationFlags -band 2) -and " +
    "([int]$_.FileSystemRights -band (1 -bor 0x10000000 -bor 0x80000000)) } | ForEach-Object { [string]$_.AccessControlType + ' ' + $_.IdentityReference.Value }";

  /** The accounts that may read a file or list a folder, but for the person's own and the ones nothing keeps out. */
  private static async readOthersAsync(file: string): Promise<readonly Reader[]> {
    const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WindowsReaders.script],
      { env: { ...process.env, NOLDOVA_TEST_FILE: file } });
    const [user, ...rules]: readonly string[] = stdout.split(/\r?\n/u).filter(t => t.length > 0);
    const denied: string[] = [];
    const readers: Reader[] = [];
    for (const [kind, account = String.empty] of rules.map(t => t.split(" ")))
      if (kind === "Deny")
        denied.push(account);
      else if (!denied.includes(account))
        readers.push(new Reader(account, [...denied]));
    assert.ok(readers.length > 0, `Nobody may read ${file}, so its rules weren't read.`);
    return readers.filter(t => t.account !== user && !WindowsReaders.keepers.includes(t.account));
  }

  /** The other accounts that may read a file or list a folder. */
  public static async readNamesAsync(file: string): Promise<readonly string[]> {
    return (await WindowsReaders.readOthersAsync(file)).map(t => t.account);
  }

  /**
   * The accounts that may read `file` but not `control`, which only has the rules of the folder both are in. Who is in a group isn't looked up, so an
   * account that both let in counts too, once `file` lacks a denial that stands before its rule in `control`.
   */
  public static async readAddedAsync(file: string, control: string): Promise<readonly string[]> {
    const inherited: readonly Reader[] = await WindowsReaders.readOthersAsync(control);
    const added: readonly Reader[] = (await WindowsReaders.readOthersAsync(file))
      .filter(t => !inherited.some(u => u.account === t.account && u.denied.every(v => t.denied.includes(v))));
    return [...new Set(added.map(t => t.account))];
  }
}
