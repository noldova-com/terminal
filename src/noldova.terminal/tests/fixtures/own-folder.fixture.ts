/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { vi } from "vitest";

/** A temporary folder and a changed environment for one test. */
export class OwnFolder {
  /** Runs the test and then its end; the folder goes and the environment is back however either of them fails, and the failure reaches the test. */
  public static async useAsync(prefix: string, runAsync: (folder: string) => Promise<void>, endAsync: () => Promise<void>): Promise<void> {
    const folder: string = await mkdtemp(join(tmpdir(), prefix));
    try {
      try {
        await runAsync(folder);
      }
      finally {
        await endAsync();
      }
    }
    finally {
      vi.unstubAllEnvs();
      await rm(folder, { force: true, recursive: true });
    }
  }
}
