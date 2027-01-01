/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import path from "node:path";

import { Resources } from "../resources.ts";
import { CommandPromptFolders } from "./command-prompt-folders.ts";

/** Whether a Windows PATH still has the folder of the system's own programs, which it only loses by a fault or by the person's hand. */
export class SystemPath {
  public static folderOf(systemRoot: string): string {
    return path.win32.join(systemRoot, Resources.systemFolder);
  }

  public static hasSystemFolder(value: string, systemRoot: string): boolean {
    const folder: string = SystemPath.folderOf(systemRoot);
    return SystemPath.split(value).some(t => CommandPromptFolders.isSame(t, folder));
  }

  public static count(value: string | null): number {
    return Object.isNull(value) ? 0 : SystemPath.split(value).length;
  }

  private static split(value: string): readonly string[] {
    return value.split(path.win32.delimiter).filter(t => t !== String.empty);
  }
}
