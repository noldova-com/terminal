/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import path from "node:path";

import type { IFolderProtector, IModuleLog } from "@noldova/desktop.runtime";

import type { IFileSystemReader } from "../interfaces/i-file-system-reader.ts";
import type { IFolderAccess } from "../interfaces/i-folder-access.ts";
import { Resources } from "../resources.ts";
import { FailureText } from "./failure-text.ts";

/** A folder that only the person who runs the app may open. */
export class PrivateFolder {
  /**
   * Closes a folder to the computer's other users, with every file in it, by the rule Noldova Desktop has for its own data, and logs why when it can't.
   * On Windows it changes nothing, since a folder in the person's own profile is closed already.
   */
  public static async closeToOthersAsync(folder: string, protector: IFolderProtector, access: IFolderAccess | null, reader: IFileSystemReader,
    platform: string, log: IModuleLog): Promise<void> {
    if (platform === Resources.windowsPlatform)
      return;
    const name: string = path.basename(folder);
    try {
      try {
        await access?.restrictAsync(folder);
      }
      finally {
        await protector.protectAsync(folder);
      }
      const reason: string | null = Resources.explainFolderRights(await reader.readRightsAsync(folder));
      if (!Object.isNull(reason))
        log.write(Resources.formatFolderNotPrivate(name, reason));
    }
    catch (error: unknown) {
      log.write(Resources.formatFolderNotPrivate(name, FailureText.read(error)));
    }
  }
}
