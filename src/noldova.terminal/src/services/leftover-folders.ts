/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import path from "node:path";

import type { IFileSystemReader } from "../interfaces/i-file-system-reader.ts";
import type { IProcessSignaller } from "../interfaces/i-process-signaller.ts";
import { Resources } from "../resources.ts";

export class LeftoverFolders {
  private readonly reader: IFileSystemReader;
  private readonly signaller: IProcessSignaller;
  private readonly temporaryFolder: string;
  private readonly pid: number;

  public constructor(reader: IFileSystemReader, signaller: IProcessSignaller, temporaryFolder: string, pid: number) {
    this.reader = reader;
    this.signaller = signaller;
    this.temporaryFolder = temporaryFolder;
    this.pid = pid;
  }

  public async findAsync(prefix: string, isWithoutPidLeftover: boolean = false): Promise<readonly string[]> {
    const found: string[] = [];
    for (const name of await this.reader.readFolderNamesAsync(this.temporaryFolder)) {
      if (!name.startsWith(prefix))
        continue;
      const suffix: string = name.slice(prefix.length);
      const pid: number | null = LeftoverFolders.toPid(suffix);
      const isLeftover: boolean = Object.isNull(pid)
        ? isWithoutPidLeftover && Resources.leftoverFolderSuffixWithoutPid.test(suffix)
        : pid !== this.pid && !this.signaller.isRunning(pid);
      if (isLeftover)
        found.push(path.join(this.temporaryFolder, name));
    }
    return found;
  }

  private static toPid(suffix: string): number | null {
    const match: RegExpExecArray | null = Resources.leftoverFolderSuffix.exec(suffix);
    const pid: number = Number(match?.[1]);
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  }
}
