/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { readdir, stat } from "node:fs/promises";

/** The watched folder as it was just before a mark was written into it, which makes its modified time new. It dates what was removed straight from the folder. */
export class FolderBeforeMark {
  private static readonly nanosecondsPerMillisecond: bigint = 1_000_000n;
  private readonly names: ReadonlySet<string>;
  private readonly listedAtNs: bigint;
  private readonly modifiedNs: bigint;

  public constructor(names: ReadonlySet<string>, listedAtNs: bigint, modifiedNs: bigint) {
    this.names = names;
    this.listedAtNs = listedAtNs;
    this.modifiedNs = modifiedNs;
  }

  /** The names come first: one that is removed between the two reads is in the list, and in the time. */
  public static async readAsync(folder: string): Promise<FolderBeforeMark | null> {
    const listedAtNs: bigint = BigInt(Date.now()) * FolderBeforeMark.nanosecondsPerMillisecond;
    try {
      const names: ReadonlySet<string> = new Set<string>(await readdir(folder));
      return new FolderBeforeMark(names, listedAtNs, (await stat(folder, { bigint: true })).mtimeNs);
    }
    catch {
      return null;
    }
  }

  /** When a name was removed, or a time it was surely not removed before: one that was still listed went after the list was read. */
  public removedAtNs(name: string): bigint {
    return this.names.has(name) && this.listedAtNs > this.modifiedNs ? this.listedAtNs : this.modifiedNs;
  }
}
