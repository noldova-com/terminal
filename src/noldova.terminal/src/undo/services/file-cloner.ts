/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */


import "@noldova/context.core";

import { execFile } from "node:child_process";
import type { BigIntStats } from "node:fs";
import { constants, copyFile, lstat, open, rm, stat, statfs, writeFile } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";

import { FileFingerprint } from "../models/file-fingerprint.ts";

/** Copies that share their content with the file until one of the two is changed, so they take no space and no time. Only some disks can do it. */
export class FileCloner {
  private static readonly macPlatform: NodeJS.Platform = "darwin";
  private static readonly windowsPlatform: NodeJS.Platform = "win32";
  private static readonly linuxPlatform: NodeJS.Platform = "linux";
  private static readonly openFiles: string = "/proc/self/fd/";
  /** A Mac opens a file here by the numbers of its disk and its own, whatever its path is by now. */
  private static readonly macFiles: string = "/.vol";
  private static readonly macCopy: string = "/bin/cp";
  private static readonly probeName: string = "clone-probe";

  private readonly platform: NodeJS.Platform;

  public constructor(platform: NodeJS.Platform = process.platform) {
    this.platform = platform;
  }

  /** Whether files of the one folder can be cloned into the other. */
  public async canCloneAsync(from: string, to: string): Promise<boolean> {
    try {
      if (this.platform === FileCloner.windowsPlatform || (await stat(from)).dev !== (await stat(to)).dev)
        return false;
      // The system's own disk of a Mac is always one that can.
      if (this.platform === FileCloner.macPlatform)
        return (await statfs(to)).type === (await statfs("/")).type;
      const probe: string = path.join(to, FileCloner.probeName);
      try {
        await writeFile(probe, "x");
        await copyFile(probe, `${probe}-2`, constants.COPYFILE_FICLONE_FORCE);
        return true;
      }
      finally {
        await rm(probe, { force: true });
        await rm(`${probe}-2`, { force: true });
      }
    }
    catch {
      return false;
    }
  }

  /** Clones the file, or copies it where the disk can't clone. */
  public async copyAsync(source: string, target: string): Promise<void> {
    if (this.platform === FileCloner.macPlatform)
      await FileCloner.runAsync(["-c", "-P", source, target]);
    else
      await copyFile(source, target, constants.COPYFILE_FICLONE);
  }

  /** As {@link copyAsync}, but only of the file the fingerprint is of, whatever stands at its path by now. {@link isOfAsync} tells whether it was. */
  public async copyOnlyAsync(source: string, fingerprint: FileFingerprint, target: string): Promise<void> {
    if (this.platform === FileCloner.linuxPlatform)
      await FileCloner.copyOpenedAsync(source, fingerprint, target, constants.COPYFILE_FICLONE);
    else if (this.platform === FileCloner.macPlatform)
      await FileCloner.copyOnMacAsync(fingerprint, target);
    else
      await this.copyAsync(source, target);
  }

  /** The name {@link cloneIntoAsync} gives the clone of the file. */
  public nameOf(source: string, fingerprint: FileFingerprint): string {
    return this.platform === FileCloner.macPlatform ? fingerprint.fileId.toString() : path.basename(source);
  }

  /** Clones files into a folder, each only as its fingerprint says and with the name of {@link nameOf}, which no two may share. One that can't be read is left out. */
  public async cloneIntoAsync(sources: ReadonlyMap<string, FileFingerprint>, folder: string): Promise<void> {
    if (this.platform === FileCloner.macPlatform)
      await FileCloner.cloneOnMacAsync([...sources.values()], folder).catch(() => undefined);
    else
      for (const [source, fingerprint] of sources)
        await FileCloner.copyOpenedAsync(source, fingerprint, path.join(folder, this.nameOf(source, fingerprint)), constants.COPYFILE_FICLONE_FORCE).catch(() => undefined);
  }

  /** Whether the copy is of the file with this fingerprint. A Mac clones whatever the file holds by then, but gives the clone the file's own time, to the nanosecond. */
  public async isOfAsync(copy: string, fingerprint: FileFingerprint): Promise<boolean> {
    const stats: BigIntStats = await lstat(copy, { bigint: true });
    return stats.isFile() && stats.size === fingerprint.size && (this.platform !== FileCloner.macPlatform || stats.mtimeNs === fingerprint.modifiedNs);
  }

  /** Files are cloned only within one disk. */
  private static async copyOnMacAsync(fingerprint: FileFingerprint, target: string): Promise<void> {
    if ((await stat(path.dirname(target), { bigint: true })).dev !== fingerprint.device)
      throw new RangeError("The file is on another disk.");
    await FileCloner.runAsync(["-c", "-P", FileCloner.macFileOf(fingerprint), target]);
  }

  private static async cloneOnMacAsync(files: readonly FileFingerprint[], folder: string): Promise<void> {
    const { dev } = await stat(folder, { bigint: true });
    const here: readonly FileFingerprint[] = files.filter(t => t.device === dev);
    if (here.length > 0)
      await FileCloner.runAsync(["-c", "-P", ...here.map(t => FileCloner.macFileOf(t)), folder]);
  }

  private static macFileOf(fingerprint: FileFingerprint): string {
    if (Object.isNull(fingerprint.device))
      throw new RangeError("The file's disk isn't known.");
    return `${FileCloner.macFiles}/${fingerprint.device}/${fingerprint.fileId}`;
  }

  /** Copies from the open file, so nothing that comes to its path meanwhile is read. */
  private static async copyOpenedAsync(source: string, fingerprint: FileFingerprint, target: string, mode: number): Promise<void> {
    const file: FileHandle = await open(source, "r");
    try {
      if (!FileFingerprint.fromStats(await file.stat({ bigint: true })).isSameFile(fingerprint))
        throw new RangeError("The file isn't the one that was looked at.");
      await copyFile(`${FileCloner.openFiles}${file.fd}`, target, mode);
    }
    finally {
      await file.close();
    }
  }

  private static runAsync(args: readonly string[]): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      execFile(FileCloner.macCopy, args, { env: { LC_ALL: "C" } }, error => Object.isNull(error) ? resolve() : reject(error));
    });
  }
}
