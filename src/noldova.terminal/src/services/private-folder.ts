/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { ICommandRunner } from "../interfaces/i-command-runner.ts";
import type { IFolderAccess } from "../interfaces/i-folder-access.ts";
import { Resources } from "../resources.ts";
import { FailureText } from "./failure-text.ts";

/** Folders for what only this user may read. Tools that search in files leave them out, and so do macOS's backups. */
export class PrivateFolder {
  private static readonly backupTool: string = "/usr/bin/xattr";
  /** The mark macOS's backups look for: the property list "com.apple.backupd". */
  private static readonly backupMark: readonly string[] = ["-wx", "com.apple.metadata:com_apple_backup_excludeItem", "62706c69737430305f1011636f6d2e6170706c652e6261636b75706408000000000000010100000000000000010000000000000000000000000000001c"];
  private static readonly backupMilliseconds: number = 10_000;

  /** Closes a folder Noldova Desktop made to the computer's other users, with every file in it. Windows does that for a folder in the user's own profile. */
  public static async closeToOthersAsync(folder: string, access: IFolderAccess | null, platform: string, log: (message: string) => void): Promise<void> {
    if (platform === Resources.windowsPlatform)
      return;
    try {
      chmodSync(folder, 0o700);
      await access?.restrictAsync(folder);
    }
    catch (error: unknown) {
      log(`The folder ${path.basename(folder)} could not be closed to other users: ${FailureText.read(error)}`);
    }
  }

  public static async prepareAsync(folder: string, access: IFolderAccess | null, runner: ICommandRunner, platform: string, log: (message: string) => void): Promise<void> {
    const isNew: boolean = !Object.isUndefined(mkdirSync(folder, { recursive: true, mode: 0o700 }));
    chmodSync(folder, 0o700);
    await access?.restrictAsync(folder);
    writeFileSync(path.join(folder, ".ignore"), "*\n", { mode: 0o600 });
    if (isNew && platform === "darwin")
      void runner.runAsync(PrivateFolder.backupTool, [...PrivateFolder.backupMark, folder], PrivateFolder.backupMilliseconds)
        .catch((error: unknown) => log(`The folder ${path.basename(folder)} could not be left out of backups: ${FailureText.read(error)}`));
  }
}
