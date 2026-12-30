/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { randomUUID } from "node:crypto";
import type { BigIntStats, Dirent, FSWatcher, WatchEventType } from "node:fs";
import { constants, watch } from "node:fs";
import { lstat, open, readdir, rm, type FileHandle } from "node:fs/promises";
import path from "node:path";

import { FolderBeforeMark } from "../models/folder-before-mark.ts";
import { WatchedChanges } from "../models/watched-changes.ts";
import { FlushMarks } from "./flush-marks.ts";

export class FolderWatcher {
  public static readonly sentinelPrefix: string = ".noldova-flush-";
  public static readonly maximumFolders: number = 10_000;
  public static readonly startFlushMilliseconds: number = 500;
  private static readonly perFolderPlatform: NodeJS.Platform = "linux";
  private static readonly sharedStreamPlatform: NodeJS.Platform = "darwin";
  private static readonly live: Set<FolderWatcher> = new Set<FolderWatcher>();
  private static starting: Promise<unknown> = Promise.resolve();
  private static readonly createdOrRemoved: WatchEventType = "rename";
  private static readonly separator: string = "/";
  /** Has Windows remove the file by itself when it's closed, also when the app is ended (`_O_TEMPORARY`). */
  private static readonly removedOnClose: number = 0x40;
  private static readonly sentinelFlags: number = constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | (process.platform === "win32" ? FolderWatcher.removedOnClose : 0);
  private static readonly ignore: () => void = (): void => undefined;

  public readonly folder: string;
  private readonly isPerFolder: boolean;
  private readonly maximumFolders: number;
  private marks: FlushMarks | null = null;
  private readonly watches: Map<string, FSWatcher> = new Map<string, FSWatcher>();
  private readonly sentinels: Map<string, () => void> = new Map<string, () => void>();
  private readonly following: Set<Promise<void>> = new Set<Promise<void>>();
  private dirty: Set<string> = new Set<string>();
  private isComplete: boolean = true;
  private isClosed: boolean = false;
  private isOverLimit: boolean = false;
  private folderBefore: FolderBeforeMark | null = null;
  private changed: () => void = FolderWatcher.ignore;

  private constructor(folder: string, isPerFolder: boolean, maximumFolders: number) {
    this.folder = folder;
    this.isPerFolder = isPerFolder;
    this.maximumFolders = maximumFolders;
  }

  public get isTooLarge(): boolean {
    return this.isOverLimit;
  }

  /** The folder as it was before the last flush wrote its mark in it; null when the marks have a folder of their own. */
  public get beforeMark(): FolderBeforeMark | null {
    return this.folderBefore;
  }

  public static async startAsync(folder: string, platform: NodeJS.Platform, maximumFolders: number = FolderWatcher.maximumFolders): Promise<FolderWatcher | null> {
    const watcher: FolderWatcher = new FolderWatcher(folder, platform === FolderWatcher.perFolderPlatform, maximumFolders);
    const isShared: boolean = platform === FolderWatcher.sharedStreamPlatform;
    const started: Promise<boolean> = FolderWatcher.starting.then(async () => {
      if (isShared || watcher.isPerFolder) {
        watcher.marks = FlushMarks.open();
        if (Object.isNull(watcher.marks))
          return false;
      }
      if (isShared)
        await Promise.all([...FolderWatcher.live].map(t => t.flushAsync(FolderWatcher.startFlushMilliseconds)));
      return watcher.watchTreeAsync("");
    });
    FolderWatcher.starting = started.catch(FolderWatcher.ignore);
    if (await started) {
      FolderWatcher.live.add(watcher);
      return watcher;
    }
    await watcher.closeAsync();
    return null;
  }

  public onChanged(listener: () => void): void {
    this.changed = listener;
  }

  public takeChanges(): WatchedChanges {
    const changes: WatchedChanges = new WatchedChanges([...this.dirty], this.isComplete);
    this.dirty = new Set<string>();
    this.isComplete = true;
    return changes;
  }

  public async flushAsync(timeoutMilliseconds: number): Promise<boolean> {
    if (!Object.isNull(this.marks)) {
      const isSeen: boolean = await this.marks.flushAsync(timeoutMilliseconds);
      if (this.isPerFolder)
        await this.settleAsync();
      const isFlushed: boolean = isSeen && (!this.isPerFolder || this.watches.has(""));
      this.isComplete &&= isFlushed;
      return isFlushed;
    }
    const name: string = `${FolderWatcher.sentinelPrefix}${randomUUID()}`;
    const sentinel: string = path.join(this.folder, name);
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const timer: NodeJS.Timeout = setTimeout(() => resolve(false), timeoutMilliseconds);
    this.sentinels.set(name, () => resolve(true));
    this.folderBefore = await FolderBeforeMark.readAsync(this.folder);
    // It never opens a file that is there already, so what it removes below is its own.
    const handle: FileHandle | null = await open(sentinel, FolderWatcher.sentinelFlags).catch(() => null);
    if (Object.isNull(handle))
      resolve(false);
    // The system can tell of a file of that name that somebody else made.
    const isSeen: boolean = await promise && !Object.isNull(handle);
    clearTimeout(timer);
    await this.settleAsync();
    this.sentinels.delete(name);
    if (!Object.isNull(handle))
      await FolderWatcher.removeAsync(sentinel, handle);
    if (!isSeen)
      this.isComplete = false;
    return isSeen;
  }

  public async closeAsync(): Promise<void> {
    this.isClosed = true;
    FolderWatcher.live.delete(this);
    await this.settleAsync();
    for (const watcher of this.watches.values())
      watcher.close();
    this.watches.clear();
  }

  /** Removes the file that the handle made, unless another one has its name by now. */
  private static async removeAsync(file: string, handle: FileHandle): Promise<void> {
    const made: BigIntStats | null = await handle.stat({ bigint: true }).catch(() => null);
    await handle.close();
    const now: BigIntStats | null = await lstat(file, { bigint: true }).catch(() => null);
    if (!Object.isNull(made) && !Object.isNull(now) && now.dev === made.dev && now.ino === made.ino)
      await rm(file, { force: true });
  }

  private async watchTreeAsync(relativeFolder: string): Promise<boolean> {
    if (!this.isPerFolder)
      return this.watchOne(relativeFolder);
    let level: readonly string[] = [relativeFolder];
    while (level.length > 0) {
      if (this.watches.size + level.length > this.maximumFolders) {
        this.overLimit();
        return true;
      }
      if (!level.every(t => this.watchOne(t)))
        return false;
      const found: readonly (readonly string[])[] = await Promise.all(level.map(async folder =>
        (await this.namesOfAsync(folder)).filter(t => t.isDirectory()).map(t => this.join(folder, t.name))));
      level = found.flat();
    }
    return true;
  }

  private watchOne(relativeFolder: string): boolean {
    if (this.isClosed || this.isOverLimit || this.watches.has(relativeFolder))
      return true;
    let watcher: FSWatcher;
    try {
      watcher = watch(this.absolutePathOf(relativeFolder), { recursive: !this.isPerFolder }, (event, name) => this.note(relativeFolder, event, name));
    }
    catch {
      return false;
    }
    watcher.on("error", () => this.track(this.lostAsync(relativeFolder)));
    this.watches.set(relativeFolder, watcher);
    return true;
  }

  private note(relativeFolder: string, event: WatchEventType, name: string | null): void {
    if (Object.isNull(name)) {
      this.isComplete = false;
      return;
    }
    const relativePath: string = this.join(relativeFolder, name.replaceAll("\\", FolderWatcher.separator));
    if (!relativePath.startsWith(FolderWatcher.sentinelPrefix)) {
      this.dirty.add(relativePath);
      this.changed();
      if (this.isPerFolder && event === FolderWatcher.createdOrRemoved)
        this.track(this.followAsync(relativePath));
      return;
    }
    const seen: (() => void) | undefined = this.sentinels.get(relativePath);
    if (!Object.isUndefined(seen))
      seen();
  }

  private track(work: Promise<void>): void {
    this.following.add(work);
    void work.finally(() => this.following.delete(work));
  }

  private async settleAsync(): Promise<void> {
    while (this.following.size > 0)
      await Promise.all(this.following);
  }

  private overLimit(): void {
    this.isOverLimit = true;
    this.isComplete = false;
    for (const watcher of this.watches.values())
      watcher.close();
    this.watches.clear();
  }

  private async followAsync(relativePath: string): Promise<void> {
    if (this.isOverLimit)
      return;
    if (!await this.isFolderAsync(relativePath))
      this.forget(relativePath);
    else if (!await this.watchTreeAsync(relativePath))
      this.isComplete = false;
  }

  private async lostAsync(relativeFolder: string): Promise<void> {
    this.forget(relativeFolder);
    if (relativeFolder === "") {
      this.isComplete = false;
      return;
    }
    this.dirty.add(relativeFolder);
    await this.followAsync(relativeFolder);
  }

  private forget(relativePath: string): void {
    for (const [folder, watcher] of this.watches)
      if (folder === relativePath || folder.startsWith(`${relativePath}${FolderWatcher.separator}`)) {
        watcher.close();
        this.watches.delete(folder);
      }
  }

  private async isFolderAsync(relativePath: string): Promise<boolean> {
    try {
      return (await lstat(this.absolutePathOf(relativePath))).isDirectory();
    }
    catch {
      return false;
    }
  }

  private async namesOfAsync(relativeFolder: string): Promise<readonly Dirent[]> {
    try {
      return await readdir(this.absolutePathOf(relativeFolder), { withFileTypes: true });
    }
    catch {
      return [];
    }
  }

  private join(relativeFolder: string, name: string): string {
    return relativeFolder === "" ? name : `${relativeFolder}${FolderWatcher.separator}${name}`;
  }

  private absolutePathOf(relativePath: string): string {
    return path.join(this.folder, ...relativePath.split(FolderWatcher.separator));
  }
}
