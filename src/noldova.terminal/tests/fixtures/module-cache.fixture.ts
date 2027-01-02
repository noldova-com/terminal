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
import path from "node:path";

import type { Shell } from "../../src/models/shell.ts";
import type { ShellLocator } from "../../src/services/shell-locator.ts";
import { SharedModuleCache } from "./shared-module-cache.fixture.ts";

/**
 * Fills the module cache that `PSModuleAnalysisCachePath` names. The file GitHub's Windows arm64 machines come with lacks some of Windows PowerShell's modules, so
 * each of its lookups there goes through modules for 24 to 32 seconds, and takes less than one with the file filled. PowerShell writes the file seconds after such
 * a scan, only while it runs, and tells nobody whether it did. So a slow scan waits for that, and another one looks whether it helped.
 */
export class ModuleCache {
  public static readonly SLOW_EXIT_CODE: number = 3;
  public static readonly MAXIMUM_SCANS: number = 5;
  private static readonly SHELL_IDS: readonly string[] = ["powershell", "pwsh"];
  /** A PowerShell that finds the cache whole looks a name up in a fraction of this. */
  private static readonly QUICK_MILLISECONDS: number = 2_000;
  /** PowerShell writes the cache up to 13 seconds after its last find. */
  private static readonly WRITE_MILLISECONDS: number = 15_000;
  /** The slowest scan measured took 37 seconds, and the wait for the write comes on top. */
  private static readonly SCAN_LIMIT_MILLISECONDS: number = 120_000;
  private static readonly SCAN: readonly string[] = ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
    "$time = [Diagnostics.Stopwatch]::StartNew(); Get-Command -Name '[n]oldovawarm' -ErrorAction SilentlyContinue | Out-Null; " +
    `if ($time.ElapsedMilliseconds -lt ${ModuleCache.QUICK_MILLISECONDS}) { exit 0 }; Start-Sleep -Milliseconds ${ModuleCache.WRITE_MILLISECONDS}; exit ${ModuleCache.SLOW_EXIT_CODE}`];

  private readonly formatScan: (scan: number) => readonly string[];
  private readonly limitMilliseconds: number;

  public constructor(formatScan: (scan: number) => readonly string[] = () => ModuleCache.SCAN, limitMilliseconds: number = ModuleCache.SCAN_LIMIT_MILLISECONDS) {
    this.formatScan = formatScan;
    this.limitMilliseconds = limitMilliseconds;
  }

  /** The PowerShells the tests start: the files the terminal itself picks. */
  public static async locateAsync(locator: ShellLocator): Promise<readonly string[]> {
    const shells: readonly (Shell | undefined)[] = await Promise.all(ModuleCache.SHELL_IDS.map(t => locator.findAsync(t)));
    return shells.filter(t => !Object.isUndefined(t)).map(t => t.file);
  }

  /**
   * Has each PowerShell look through all modules until it does so quickly, one after the other, since one can't read the file while another saves it. Gives a line
   * for each that never did, with its name and no path; such a line fails nothing, as the tests then only start with a colder cache.
   */
  public async fillAsync(files: readonly string[]): Promise<readonly string[]> {
    const problems: string[] = [];
    for (const file of files) {
      const problem: string | null = await this.fillFromAsync(file);
      if (!Object.isNull(problem))
        problems.push(problem);
    }
    return problems;
  }

  private async fillFromAsync(file: string): Promise<string | null> {
    const name: string = path.parse(file).name;
    for (let scan: number = 1; scan <= ModuleCache.MAXIMUM_SCANS; scan++) {
      const lookup: ChildProcess = spawn(file, this.formatScan(scan), { stdio: "ignore", timeout: this.limitMilliseconds, windowsHide: true });
      let code: unknown;
      try {
        [code] = await once(lookup, "exit");
      }
      catch (error: unknown) {
        return `${name} did not start for scan ${scan} (${SharedModuleCache.codeOf(error)}).`;
      }
      if (code === 0)
        return null;
      if (lookup.killed)
        return `${name} was ended in scan ${scan}, which took longer than ${this.limitMilliseconds} ms.`;
      if (code !== ModuleCache.SLOW_EXIT_CODE)
        return `${name} ended scan ${scan} with ${String(code)}.`;
    }
    return `${name} was still slow in scan ${ModuleCache.MAXIMUM_SCANS}.`;
  }
}
