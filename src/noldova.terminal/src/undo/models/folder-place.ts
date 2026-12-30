/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { BigIntStats } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";

/** Which folder stands at a path, so that another one put there later is known as another one. */
export class FolderPlace {
  private static readonly macPlatform: string = "darwin";

  public readonly realPath: string;
  public readonly fileId: bigint;
  /** When the folder was made; 0 where the system doesn't say, or where it needn't, since it never gives a number twice. */
  public readonly madeNs: bigint;
  /** A disk's own number can be another one after a restart, but whether it's the home folder's disk stays. */
  public readonly isOnHomeDisk: boolean;
  /** The disk now; null in a place read from the history. */
  public readonly device: bigint | null;

  public constructor(realPath: string, fileId: bigint, madeNs: bigint, isOnHomeDisk: boolean, device: bigint | null = null) {
    this.realPath = realPath;
    this.fileId = fileId;
    this.madeNs = madeNs;
    this.isOnHomeDisk = isOnHomeDisk;
    this.device = device;
  }

  public static async readAsync(folder: string): Promise<FolderPlace | null> {
    try {
      const realPath: string = await realpath(folder);
      const [stats, home]: readonly BigIntStats[] = await Promise.all([stat(realPath, { bigint: true }), stat(homedir(), { bigint: true })]);
      return new FolderPlace(realPath, stats!.ino, process.platform === FolderPlace.macPlatform ? 0n : stats!.birthtimeNs, stats!.dev === home!.dev, stats!.dev);
    }
    catch {
      return null;
    }
  }

  public equals(other: FolderPlace | null): boolean {
    return !Object.isNull(other) && other.realPath === this.realPath && other.fileId === this.fileId && other.madeNs === this.madeNs
      && other.isOnHomeDisk === this.isOnHomeDisk;
  }
}
