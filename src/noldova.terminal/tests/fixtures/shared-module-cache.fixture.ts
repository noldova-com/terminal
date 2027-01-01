/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { chmod, copyFile } from "node:fs/promises";
import path from "node:path";

/**
 * The file in which PowerShell keeps what it learned about the computer's modules, where all PowerShells share the one that `PSModuleAnalysisCachePath` names, as
 * on GitHub's Windows machines. PowerShell empties and locks that file while it saves it, seconds after it found something new. Another one that starts meanwhile
 * can't read it, and goes through every module again, which takes more than 20 seconds of processor time. So the tests' PowerShells read a copy that none can save.
 */
export class SharedModuleCache {
  public static readonly VARIABLE: string = "PSModuleAnalysisCachePath";

  /** Copies the file the variable names into the folder and has the variable name the copy. Without one there is nothing to share. */
  public static async copyAsync(environment: Record<string, string | undefined>, folder: string): Promise<boolean> {
    const shared: string | undefined = environment[SharedModuleCache.VARIABLE];
    if (Object.isUndefined(shared) || shared === String.empty)
      return false;
    const copy: string = path.join(folder, "ModuleAnalysisCache");
    try {
      await copyFile(shared, copy);
    }
    catch (error: unknown) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT")
        return false;
      throw error;
    }
    await chmod(copy, 0o444);
    environment[SharedModuleCache.VARIABLE] = copy;
    return true;
  }
}
