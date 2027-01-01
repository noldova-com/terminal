/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { chmod, copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setInterval as ticks } from "node:timers/promises";

/**
 * The file in which PowerShell keeps what it learned about the computer's modules, where all PowerShells share the one that `PSModuleAnalysisCachePath` names, as
 * on GitHub's Windows machines. PowerShell empties and locks that file while it saves it, seconds after it found something new. Another one that starts meanwhile
 * can't read it, and goes through every module again, which takes more than 20 seconds of processor time. So the tests' PowerShells read a copy that none can save.
 * What the file lacks is filled into the copy first, since otherwise each of them would look for it again and could never keep it.
 */
export class SharedModuleCache {
  public static readonly VARIABLE: string = "PSModuleAnalysisCachePath";
  public static readonly TRIES: number = 25;
  private static readonly TRY_MS: number = 200;

  /**
   * Copies the file the variable names, has the variable name the copy, fills that, and returns what undoes both. While a PowerShell saves the file, it tries the
   * copy again, for 5 seconds at most. A file that still can't be copied is reported and the variable stays as it is, so that the tests run as they would without
   * a copy, and so does one whose filling or locking fails. What the filling gives as problems is reported, and the copy is used as it is.
   */
  public static async shareAsync(
    environment: Record<string, string | undefined>,
    fillAsync: () => Promise<readonly string[]>,
    parent: string = tmpdir(),
    report: (message: string) => void = t => process.emitWarning(t),
    copyAsync: (from: string, to: string) => Promise<void> = copyFile,
    pauses: AsyncIterator<unknown> = ticks(SharedModuleCache.TRY_MS)): Promise<() => Promise<void>> {
    const shared: string | undefined = environment[SharedModuleCache.VARIABLE];
    if (Object.isUndefined(shared) || shared === String.empty)
      return () => Promise.resolve();
    const folder: string = await mkdtemp(path.join(parent, "noldova-module-cache-"));
    const copy: string = path.join(folder, "ModuleAnalysisCache");
    try {
      await SharedModuleCache.copyOnceFreeAsync(() => copyAsync(shared, copy), pauses);
    }
    catch (error: unknown) {
      await rm(folder, { recursive: true, force: true });
      const code: string = SharedModuleCache.codeOf(error);
      if (code !== "ENOENT")
        report(`The tests' PowerShells share the computer's module cache, since it could not be copied (${code}).`);
      return () => Promise.resolve();
    }
    const undoAsync = async (): Promise<void> => {
      environment[SharedModuleCache.VARIABLE] = shared;
      await rm(folder, { recursive: true, force: true });
    };
    environment[SharedModuleCache.VARIABLE] = copy;
    try {
      for (const problem of await fillAsync())
        report(`PowerShell's module cache may lack modules, so its tests may be slow: ${problem}`);
      await chmod(copy, 0o444);
    }
    catch (error: unknown) {
      await undoAsync();
      report(`The tests' PowerShells share the computer's module cache, since its copy could not be filled and locked (${SharedModuleCache.codeOf(error)}).`);
      return () => Promise.resolve();
    }
    return undoAsync;
  }

  /** The environment a shell starts with, naming the tests' file, since the app takes each variable's value from the registry on Windows, past the tests' own. */
  public static keepIn(
    environment: Readonly<Record<string, string>>,
    tests: Readonly<Record<string, string | undefined>> = process.env): Readonly<Record<string, string>> {
    const kept: string | undefined = tests[SharedModuleCache.VARIABLE];
    if (Object.isUndefined(kept))
      return environment;
    const name: string = SharedModuleCache.VARIABLE.toUpperCase();
    return Object.fromEntries(Object.entries(environment).map(([key, value]) => [key, key.toUpperCase() === name ? kept : value]));
  }

  private static async copyOnceFreeAsync(copyAsync: () => Promise<void>, pauses: AsyncIterator<unknown>): Promise<void> {
    try {
      for (let left: number = SharedModuleCache.TRIES - 1; ; left--) {
        try {
          return await copyAsync();
        }
        catch (error: unknown) {
          if (left === 0 || SharedModuleCache.codeOf(error) !== "EBUSY")
            throw error;
        }
        await pauses.next();
      }
    }
    finally {
      await pauses.return?.();
    }
  }

  /** What an error is, without the path its message may hold. */
  public static codeOf(error: unknown): string {
    return error instanceof Error && "code" in error ? String(error.code) : "unknown";
  }
}
