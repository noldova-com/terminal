/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { execFile } from "node:child_process";
import { chmod, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

/** A folder no file can be made in, until it is opened again. Windows passes over a folder's mode, so there an access rule refuses new files. */
export class UnwritableFolder {
  private static readonly everyone: string = "*S-1-1-0";

  /** Answers whether the folder refuses files now: an account that writes past every access rule, as an administrator's on Windows can, isn't stopped. */
  public static async closeAsync(folder: string): Promise<boolean> {
    if (process.platform === "win32")
      await UnwritableFolder.icaclsAsync(folder, "/deny", `${UnwritableFolder.everyone}:(WD,AD)`);
    else
      await chmod(folder, 0o555);
    const probe: string = path.join(folder, "probe.txt");
    try {
      await writeFile(probe, "");
    }
    catch {
      return true;
    }
    await UnwritableFolder.openAsync(folder);
    await rm(probe);
    return false;
  }

  public static async openAsync(folder: string): Promise<void> {
    if (process.platform === "win32")
      await UnwritableFolder.icaclsAsync(folder, "/remove:d", UnwritableFolder.everyone);
    else
      await chmod(folder, 0o755);
  }

  private static async icaclsAsync(...values: readonly string[]): Promise<void> {
    await promisify(execFile)(path.join(process.env["SystemRoot"] ?? "", "System32", "icacls.exe"), [...values]);
  }
}
