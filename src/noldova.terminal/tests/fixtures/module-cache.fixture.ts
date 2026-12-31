/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";

/**
 * The file in which PowerShell on Windows keeps what it learned about the computer's modules, one for all PowerShells the tests start. Without it, each start and
 * each lookup goes through every module again, which takes tens of seconds of a slow computer with many modules. PowerShell doesn't always keep all it found: it
 * writes the file seconds after a scan, only while it runs, and tells nobody whether it did. So it is filled before the first test, and looked at once more.
 */
export class ModuleCache {
  private static readonly PROGRAMS: readonly string[] = ["powershell.exe", "pwsh.exe"];
  private static readonly MAXIMUM_SCANS: number = 5;
  /** A PowerShell that finds the cache whole looks a name up in a fraction of this. */
  private static readonly QUICK_MILLISECONDS: number = 2_000;
  /** PowerShell writes the cache up to 13 seconds after its last find. */
  private static readonly WRITE_MILLISECONDS: number = 15_000;
  private static readonly SLOW_EXIT_CODE: number = 3;

  /** Has each installed PowerShell look through all modules until it does so quickly. */
  public static async fillAsync(): Promise<void> {
    for (let scans: number = 0; scans < ModuleCache.MAXIMUM_SCANS; scans++)
      if ((await Promise.all(ModuleCache.PROGRAMS.map(t => ModuleCache.isQuickAsync(t)))).every(t => t))
        return;
    throw new Error(`PowerShell kept no whole module cache in ${ModuleCache.MAXIMUM_SCANS} scans.`);
  }

  /** Whether this PowerShell looks through all modules quickly, or isn't installed. One that took long stays until it has written what it found. */
  private static async isQuickAsync(program: string): Promise<boolean> {
    const lookup: ChildProcess = spawn(program, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
      "$time = [Diagnostics.Stopwatch]::StartNew(); Get-Command -Name '[n]oldovawarm' -ErrorAction SilentlyContinue | Out-Null; " +
      `if ($time.ElapsedMilliseconds -lt ${ModuleCache.QUICK_MILLISECONDS}) { exit 0 }; Start-Sleep -Milliseconds ${ModuleCache.WRITE_MILLISECONDS}; exit ${ModuleCache.SLOW_EXIT_CODE}`],
    { stdio: "ignore", windowsHide: true });
    let code: unknown;
    try {
      [code] = await once(lookup, "exit");
    }
    catch (error: unknown) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT")
        return true;
      throw error;
    }
    if (code !== 0 && code !== ModuleCache.SLOW_EXIT_CODE)
      throw new Error(`${program} ended with ${String(code)} while it filled the module cache.`);
    return code === 0;
  }
}
