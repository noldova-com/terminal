/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { statfs } from "node:fs/promises";

/** How many bytes a disk has, and how many of them this user can still write. */
export type DiskSpace = { readonly free: number; readonly total: number };

/** Tells when the disk is almost full, so that what the app keeps for later stops growing before other programs run out of room. */
export class DiskRoom {
  private static readonly leastBytes: number = 2_000_000_000;
  private static readonly leastShare: number = 0.02;
  /** It counts as full until this much more is free, so that it doesn't change back and forth. */
  private static readonly margin: number = 1.1;
  private static readonly pollMilliseconds: number = 15_000;

  private readonly readAsync: () => Promise<DiskSpace>;
  private readonly listeners: ((isLow: boolean) => void)[] = [];
  private timer: NodeJS.Timeout | null = null;
  private isFull: boolean = false;

  public constructor(folder: string, readAsync: () => Promise<DiskSpace> = async () => {
    const { bavail, blocks, bsize } = await statfs(folder);
    return { free: bavail * bsize, total: blocks * bsize };
  }) {
    this.readAsync = readAsync;
  }

  public get isLow(): boolean {
    return this.isFull;
  }

  public onChanged(listener: (isLow: boolean) => void): void {
    this.listeners.push(listener);
  }

  public async startAsync(): Promise<void> {
    await this.checkAsync();
    this.timer = setInterval(() => void this.checkAsync(), DiskRoom.pollMilliseconds);
    this.timer.unref();
  }

  public stop(): void {
    if (!Object.isNull(this.timer))
      clearInterval(this.timer);
    this.timer = null;
  }

  /** A disk that can't be read counts as it did before. */
  public async checkAsync(): Promise<void> {
    const space: DiskSpace | null = await this.readAsync().catch(() => null);
    if (Object.isNull(space))
      return;
    const least: number = Math.max(DiskRoom.leastBytes, space.total * DiskRoom.leastShare);
    const isFull: boolean = space.free < (this.isFull ? least * DiskRoom.margin : least);
    if (isFull === this.isFull)
      return;
    this.isFull = isFull;
    for (const listener of this.listeners)
      listener(isFull);
  }
}
