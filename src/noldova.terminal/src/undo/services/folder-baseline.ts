/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { BigIntStats, Dirent } from "node:fs";
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";

import { BaselineEntry } from "../models/baseline-entry.ts";
import { PathChange } from "../enums/path-change.ts";
import { BaselineRefresh } from "../models/baseline-refresh.ts";
import { ChangedPath } from "../models/changed-path.ts";
import type { FolderBeforeMark } from "../models/folder-before-mark.ts";
import { FileFingerprint } from "../models/file-fingerprint.ts";
import type { SnapshotBlob } from "../models/snapshot-blob.ts";
import { SnapshotChange } from "../models/snapshot-change.ts";
import type { HeldFiles } from "./held-files.ts";
import { IgnoreRules } from "./ignore-rules.ts";
import { KnownNames } from "./known-names.ts";
import type { SnapshotBlobs } from "./snapshot-blobs.ts";

export class FolderBaseline {
  private static readonly separator: string = "/";
  private static readonly concurrency: number = 64;
  private static readonly goneCodes: ReadonlySet<unknown> = new Set<unknown>(["ENOENT", "ENOTDIR"]);
  private static readonly copyTries: number = 3;
  private static readonly silentPlatform: NodeJS.Platform = "darwin";
  private static readonly clockStepNs: bigint = 20_000_000n;
  private static readonly gitFile: RegExp = /(?:^|\/)\.git(?:\/|$)/u;
  public static readonly walkMilliseconds: number = 60_000;
  private static readonly gitObject: RegExp = /(?:^|\/)\.git\/(?:.+\/)?objects\/(?:[0-9a-f]{2}(?:\/[0-9a-f]{38})?|pack\/pack-[0-9a-f]+\.(?:pack|idx))$/u;

  public readonly folder: string;
  private readonly blobs: SnapshotBlobs;
  private readonly maximumFileBytes: bigint;
  private readonly rules: IgnoreRules;
  private readonly held: HeldFiles | null;
  private readonly entries: Map<string, BaselineEntry> = new Map<string, BaselineEntry>();
  private readonly unreadable: Set<string> = new Set<string>();
  private readonly large: Map<string, FileFingerprint> = new Map<string, FileFingerprint>();
  private readonly links: Set<string> = new Set<string>();
  private readonly names: KnownNames = new KnownNames();
  /** For this look, whether each folder is one inside the recorded folder: true, null when it's gone, and false when it can lead or be anywhere else. */
  private readonly inside: Map<string, Promise<boolean | null>> = new Map<string, Promise<boolean | null>>();
  private readonly platform: NodeJS.Platform;
  /** The folder's disk. What is on another one that is mounted inside the folder is left out; null, which leaves out everything, while it isn't known. */
  private device: bigint | null = null;
  private realFolder: string;
  /** The recorded folder's own id. Another folder that is at its path, or that its path leads to, isn't it. */
  private folderId: bigint | null = null;
  /** When the changes were last taken. The system's clock moves in steps, so a little before it. */
  private takenNs: bigint = BaselineEntry.nowNs() - FolderBaseline.clockStepNs;

  /** Up to when it's known that the system told of every removed file. */
  private foldersSeenNs: bigint = this.takenNs;

  private constructor(folder: string, blobs: SnapshotBlobs, maximumFileBytes: bigint, rules: IgnoreRules, held: HeldFiles | null = null, platform: NodeJS.Platform = process.platform) {
    this.folder = folder;
    this.realFolder = folder;
    this.blobs = blobs;
    this.maximumFileBytes = maximumFileBytes;
    this.rules = rules;
    this.held = held;
    this.platform = platform;
  }

  public get size(): number {
    return this.entries.size;
  }

  public static empty(folder: string, blobs: SnapshotBlobs, maximumFileBytes: bigint): FolderBaseline {
    return new FolderBaseline(folder, blobs, maximumFileBytes, IgnoreRules.none(folder));
  }

  public static async buildAsync(folder: string, blobs: SnapshotBlobs, maximumFiles: number, maximumFileBytes: bigint,
    maximumBytes: number, walkMilliseconds: number, stop: AbortSignal, followsIgnoreFiles: boolean = true,
    held: HeldFiles | null = null): Promise<FolderBaseline | null> {
    const baseline: FolderBaseline = new FolderBaseline(folder, blobs, maximumFileBytes, await IgnoreRules.loadAsync(folder, followsIgnoreFiles), held);
    baseline.realFolder = await realpath(folder).catch(() => folder);
    const root: BigIntStats | null = await FolderBaseline.statAsync(baseline.realFolder);
    baseline.device = root?.dev ?? null;
    baseline.folderId = root?.ino ?? null;
    if (Object.isNull(baseline.device))
      return null;
    const files: string[] = [];
    const now: KnownNames = new KnownNames();
    const deadline: number = Date.now() + walkMilliseconds;
    if (!await baseline.walkAsync("", files, maximumFiles, () => stop.aborted || Date.now() >= deadline, new Set<string>(), now) || stop.aborted)
      return null;
    await baseline.refreshPathsAsync(await baseline.fittingAsync(files, BigInt(maximumBytes)), new BaselineRefresh([], false), now, true, () => stop.aborted);
    await baseline.dropOutsideAsync([...baseline.large.keys()], new BaselineRefresh([], false), now);
    baseline.names.renew(new Set<string>(), now);
    return stop.aborted ? null : baseline;
  }

  /** The files whose contents found no room, but aren't too large to keep one by one. */
  public filesWithoutRoom(): ReadonlyMap<string, FileFingerprint> {
    return new Map<string, FileFingerprint>([...this.large].filter(([, t]) => t.size <= this.maximumFileBytes));
  }

  /** Gives the files that neither the pack nor Git has files of their own, where the disk can do it without taking space. */
  public async cloneRestAsync(stop: AbortSignal): Promise<void> {
    if (!this.blobs.canClone)
      return;
    const rest: Map<string, FileFingerprint> = new Map<string, FileFingerprint>();
    const paths: Map<string, string> = new Map<string, string>();
    for (const [relativePath, fingerprint] of this.large)
      if (this.held?.has(relativePath, fingerprint) !== true) {
        const absolute: string = this.absolutePathOf(relativePath);
        rest.set(absolute, fingerprint);
        paths.set(absolute, relativePath);
      }
    await this.blobs.cloneAllAsync(rest, (absolute, entry) => {
      const relativePath: string = paths.get(absolute)!;
      if (this.large.get(relativePath)?.equals(entry.fingerprint) !== true)
        return false;
      this.large.delete(relativePath);
      this.entries.set(relativePath, entry);
      return true;
    }, stop);
  }

  public keptBlobs(): readonly SnapshotBlob[] {
    return [...this.entries.values()].map(t => t.blob);
  }

  public entryOf(relativePath: string): BaselineEntry | null {
    return this.entries.get(relativePath) ?? null;
  }

  public set(relativePath: string, entry: BaselineEntry | null): void {
    if (Object.isNull(entry))
      this.entries.delete(relativePath);
    else
      this.entries.set(relativePath, entry);
  }

  public absolutePathOf(relativePath: string): string {
    return path.join(this.folder, ...relativePath.split(FolderBaseline.separator));
  }

  /** A removed file has no time of its own, so the nearest folder left of its path tells when a name in it last came or went. A mark written in the watched folder renews its time, so what was there before the mark is given for it. */
  public async removedAtNsAsync(relativePath: string, beforeMark: FolderBeforeMark | null = null): Promise<bigint> {
    let parent: string = path.dirname(this.absolutePathOf(relativePath));
    let stats: BigIntStats | null = await FolderBaseline.statAsync(parent);
    while (Object.isNull(stats) && parent !== this.folder && parent !== path.dirname(parent)) {
      parent = path.dirname(parent);
      stats = await FolderBaseline.statAsync(parent);
    }
    if (parent === this.folder && !Object.isNull(beforeMark))
      return beforeMark.removedAtNs(relativePath.split(FolderBaseline.separator)[0] ?? relativePath);
    return stats?.mtimeNs ?? 0n;
  }

  /**
   * The files that are gone without a word of the system: a Mac tells nothing when the last name of a file goes that once had two, as each file has that undo put
   * back. The folder's own time tells it, and no program can set that one.
   */
  public async silentlyGoneAsync(): Promise<readonly string[]> {
    if (this.platform !== FolderBaseline.silentPlatform)
      return [];
    const sinceNs: bigint = this.foldersSeenNs;
    this.foldersSeenNs = BaselineEntry.nowNs() - FolderBaseline.clockStepNs;
    const changed: Set<string> = new Set<string>();
    await FolderBaseline.eachAsync(this.names.readFolders, async folder => {
      // The person can have come to the folder itself through a link, whose own times tell nothing.
      const stats: BigIntStats | null = folder === "" ? await stat(this.folder, { bigint: true }).catch(() => null) : await FolderBaseline.statAsync(this.absolutePathOf(folder));
      if (!Object.isNull(stats) && stats.ctimeNs >= sinceNs)
        changed.add(folder);
    });
    if (changed.size === 0)
      return [];
    const gone: string[] = [];
    await FolderBaseline.eachAsync([...this.entries.keys(), ...this.large.keys(), ...this.links, ...this.unreadable].filter(t => changed.has(KnownNames.parentOf(t))), async file => {
      if (Object.isNull(await FolderBaseline.lookAsync(this.absolutePathOf(file))))
        gone.push(file);
    });
    return gone;
  }

  /** `takenNs` is when the paths were taken from the watcher. */
  public async refreshAsync(dirtyPaths: readonly string[], takenNs: bigint | null = null): Promise<BaselineRefresh> {
    const before: bigint = this.takenNs;
    if (!Object.isNull(takenNs))
      this.takenNs = takenNs - FolderBaseline.clockStepNs;
    const skipped: string[] = [];
    const dirty: Set<string> = new Set<string>();
    let isRulesChanged: boolean = false;
    for (const given of dirtyPaths) {
      const relativePath: string = given.replaceAll("\\", FolderBaseline.separator);
      isRulesChanged ||= this.rules.followsFiles && IgnoreRules.isRulesFile(relativePath);
      if (this.rules.isIgnored(relativePath, false)) {
        if (!await this.isWholeGitObjectAsync(relativePath) && !await this.isOnlyReadAsync(relativePath, before))
          skipped.push(relativePath);
      }
      else
        dirty.add(relativePath);
    }
    const refresh: BaselineRefresh = new BaselineRefresh(skipped, isRulesChanged);
    // A new folder can tell only of what is in it. It's read whole all the same, so that it's known what it holds.
    for (const relativePath of [...dirty])
      dirty.add(this.names.topUnread(relativePath));
    const now: KnownNames = new KnownNames();
    this.inside.clear();
    const candidates: Set<string> = new Set<string>();
    const unknown: ReadonlySet<string> = new Set<string>([...dirty].filter(t => !this.entries.has(t)));
    if (unknown.size > 0)
      for (const known of [...this.entries.keys(), ...this.unreadable, ...this.large.keys(), ...this.links])
        if (KnownNames.isUnder(known, unknown))
          candidates.add(known);
    await FolderBaseline.eachAsync([...dirty], async t => {
      if (await this.isInsideAsync(KnownNames.parentOf(t)) !== true) {
        candidates.add(t);
        return;
      }
      // One look decides: a second one could find a folder that nobody walks then.
      const stats: BigIntStats | null | undefined = await FolderBaseline.lookAsync(this.absolutePathOf(t));
      if (Object.isUndefined(stats)) {
        this.markUnknown(t, refresh, now);
        return;
      }
      if (stats?.isDirectory() !== true) {
        candidates.add(t);
        return;
      }
      // A folder that took a file's place: the file itself is gone.
      if (this.entries.has(t) || this.large.has(t) || this.links.has(t))
        candidates.add(t);
      if (this.rules.isIgnored(t, true)) {
        now.addUnknown(t);
        refresh.skippedPaths.push(t);
        return;
      }
      // Looked at once more after the walk, since another folder can have come in its place.
      candidates.add(t);
      const found: string[] = [];
      const unknown: Set<string> = new Set<string>();
      await this.walkAsync(t, found, Number.POSITIVE_INFINITY, () => false, unknown, now);
      // The folder itself is told of by the last look.
      for (const folder of unknown)
        if (folder !== t)
          refresh.skippedPaths.push(folder);
      for (const file of found)
        candidates.add(file);
    });
    this.names.addSpellings([...candidates].filter(t => !this.isKept(t)), [this.entries.keys(), this.large.keys(), this.links, this.unreadable]);
    await this.refreshPathsAsync([...candidates], refresh, now, false);
    this.names.renew(dirty, now);
    return refresh;
  }

  private async refreshPathsAsync(relativePaths: readonly string[], refresh: BaselineRefresh, now: KnownNames, isFirst: boolean, isStopped: () => boolean = () => false): Promise<void> {
    await FolderBaseline.eachAsync(relativePaths, async t => {
      if (isStopped())
        return;
      const change: SnapshotChange | null = await this.refreshPathAsync(t, refresh, now, isFirst);
      if (!Object.isNull(change))
        refresh.changes.push(change);
    });
    await this.dropOutsideAsync(refresh.readPaths, refresh, now);
  }

  /**
   * A file is only read through real folders. One of them can still become a link while the file is read, and then what was read can be of any other folder,
   * so it's thrown away.
   */
  private async dropOutsideAsync(readPaths: readonly string[], refresh: BaselineRefresh, now: KnownNames): Promise<void> {
    this.inside.clear();
    const outside: Set<string> = new Set<string>();
    await FolderBaseline.eachAsync(readPaths, async t => {
      if (await this.isInsideAsync(KnownNames.parentOf(t)) === true)
        return;
      outside.add(t);
      this.skipUnknown(t, refresh, now);
    });
    if (outside.size > 0)
      refresh.changes.splice(0, refresh.changes.length, ...refresh.changes.filter(t => !outside.has(t.path)));
  }

  private isInsideAsync(folder: string): Promise<boolean | null> {
    const known: Promise<boolean | null> | undefined = this.inside.get(folder);
    if (!Object.isUndefined(known))
      return known;
    const look = async (): Promise<boolean | null> => {
      if (folder === "")
        return this.isRecordedFolderAsync();
      const above: boolean | null = await this.isInsideAsync(KnownNames.parentOf(folder));
      if (above !== true)
        return above;
      const stats: BigIntStats | null | undefined = await FolderBaseline.lookAsync(this.absolutePathOf(folder));
      if (Object.isUndefined(stats) || stats?.isSymbolicLink() === true || this.isOnOtherDisk(stats))
        return false;
      return stats?.isDirectory() === true ? true : null;
    };
    const looked: Promise<boolean | null> = look();
    this.inside.set(folder, looked);
    return looked;
  }

  /** `now` gets what this look tells of the names. The first look finds what is there, so no file counts as made. */
  private async refreshPathAsync(relativePath: string, refresh: BaselineRefresh, now: KnownNames, isFirst: boolean): Promise<SnapshotChange | null> {
    const absolute: string = this.absolutePathOf(relativePath);
    const isInside: boolean | null = await this.isInsideAsync(KnownNames.parentOf(relativePath));
    if (isInside === false) {
      this.skipUnknown(relativePath, refresh, now);
      return null;
    }
    const stats: BigIntStats | null | undefined = Object.isNull(isInside) ? null : await FolderBaseline.lookAsync(absolute);
    if (Object.isUndefined(stats)) {
      this.markUnknown(relativePath, refresh, now);
      return null;
    }
    // A folder that wasn't read just before came after the look that found the paths, and of what is neither file nor folder nothing is kept.
    if (!Object.isNull(stats) && !stats.isFile() && !stats.isSymbolicLink() && !(stats.isDirectory() && now.isRead(relativePath, stats.ino))) {
      now.addUnknown(relativePath);
      if (stats.isDirectory())
        refresh.skippedPaths.push(relativePath);
    }
    // The one rule for what a command made: the look before proves that the name was missing.
    const isUnproven: boolean = stats?.isFile() === true && !isFirst && !this.isKept(relativePath) && !this.names.wasMissing(relativePath);
    if (this.isOnOtherDisk(stats) || this.names.isInUnknown(relativePath) || now.isInUnknown(relativePath) || isUnproven) {
      this.forget(relativePath);
      if (!Object.isNull(stats) && !stats.isDirectory())
        now.addUnknown(relativePath);
      refresh.skippedPaths.push(relativePath);
      return null;
    }
    if (!Object.isNull(stats) && stats.isSymbolicLink()) {
      this.forget(relativePath);
      this.links.add(relativePath);
      // It can lead to a folder, and nothing in that one is known or read.
      now.addUnknown(relativePath);
      refresh.linkPaths.push(relativePath);
      return null;
    }
    const wasLink: boolean = this.links.delete(relativePath);
    if (wasLink)
      refresh.linkPaths.push(relativePath);
    let before: BaselineEntry | null = this.entryOf(relativePath);
    if (this.unreadable.has(relativePath))
      return await this.refreshUnreadableAsync(relativePath, stats, refresh);
    const file: BigIntStats | null = stats?.isFile() === true ? stats : null;
    const large: FileFingerprint | undefined = this.large.get(relativePath);
    if (!Object.isUndefined(large) && !Object.isNull(file) && (this.isTooLarge(file.size) || FileFingerprint.fromStats(file).equals(large)))
      return this.refreshLarge(relativePath, file, large, refresh);
    this.large.delete(relativePath);
    if (!Object.isUndefined(large) && !Object.isNull(this.held))
      before = await this.held.takeAsync(relativePath, large, this.blobs);
    const isBeforeUnknown: boolean = !Object.isUndefined(large) && Object.isNull(before);
    if (isBeforeUnknown)
      refresh.tooLargeChanges.push(new ChangedPath(relativePath, Object.isNull(file) ? PathChange.Deleted : PathChange.Modified));
    if (Object.isNull(file)) {
      if (Object.isNull(before))
        return null;
      this.entries.delete(relativePath);
      return new SnapshotChange(relativePath, before, null);
    }
    if (!Object.isNull(before) && FileFingerprint.fromStats(file).equals(before.fingerprint) && await this.isUnchangedAsync(relativePath, absolute, before))
      return null;
    if (this.isTooLarge(file.size)) {
      this.entries.delete(relativePath);
      return this.refreshLarge(relativePath, file, Object.isNull(before) ? null : before.fingerprint, refresh);
    }
    refresh.readPaths.push(relativePath);
    const after: BaselineEntry | null = await this.keepAsync(relativePath);
    if (Object.isNull(after)) {
      this.entries.delete(relativePath);
      this.unreadable.add(relativePath);
      refresh.unreadablePaths.push(relativePath);
      return null;
    }
    this.entries.set(relativePath, after);
    return isBeforeUnknown || wasLink ? null : new SnapshotChange(relativePath, before, after);
  }

  /** What can't be looked at can still be there, so it mustn't count as gone now or as made later. It can be a folder too. */
  private markUnknown(relativePath: string, refresh: BaselineRefresh, now: KnownNames): void {
    now.addUnknown(relativePath);
    this.forget(relativePath);
    this.unreadable.add(relativePath);
    refresh.unreadablePaths.push(relativePath);
  }

  private skipUnknown(relativePath: string, refresh: BaselineRefresh, now: KnownNames): void {
    this.forget(relativePath);
    now.addUnknown(relativePath);
    refresh.skippedPaths.push(relativePath);
  }

  private isKept(relativePath: string): boolean {
    return this.entries.has(relativePath) || this.large.has(relativePath) || this.links.has(relativePath) || this.unreadable.has(relativePath);
  }

  private forget(relativePath: string): void {
    this.entries.delete(relativePath);
    this.large.delete(relativePath);
    this.links.delete(relativePath);
    this.unreadable.delete(relativePath);
  }

  private async isUnchangedAsync(relativePath: string, absolute: string, before: BaselineEntry): Promise<boolean> {
    if (!before.isRacy)
      return true;
    const readAtNs: bigint = BaselineEntry.nowNs();
    if (!await this.blobs.holdsAsync(before.blob, absolute))
      return false;
    if (!before.isRacyAt(readAtNs))
      this.entries.set(relativePath, new BaselineEntry(before.fingerprint, before.blob, readAtNs));
    return true;
  }

  private refreshLarge(relativePath: string, file: BigIntStats, known: FileFingerprint | null, refresh: BaselineRefresh): null {
    const fingerprint: FileFingerprint = FileFingerprint.fromStats(file);
    if (fingerprint.equals(known))
      return null;
    this.large.set(relativePath, fingerprint);
    refresh.readPaths.push(relativePath);
    refresh.tooLargeChanges.push(new ChangedPath(relativePath, Object.isNull(known) ? PathChange.Created : PathChange.Modified));
    return null;
  }

  private async refreshUnreadableAsync(relativePath: string, stats: BigIntStats | null, refresh: BaselineRefresh): Promise<null> {
    refresh.unreadablePaths.push(relativePath);
    if (Object.isNull(stats) || !stats.isFile() || this.isTooLarge(stats.size)) {
      this.unreadable.delete(relativePath);
      // It was there before, so it mustn't count as made by the command that makes it small enough.
      if (stats?.isFile() === true) {
        this.large.set(relativePath, FileFingerprint.fromStats(stats));
        refresh.readPaths.push(relativePath);
      }
      return null;
    }
    refresh.readPaths.push(relativePath);
    const after: BaselineEntry | null = await this.keepAsync(relativePath);
    if (!Object.isNull(after)) {
      this.unreadable.delete(relativePath);
      this.entries.set(relativePath, after);
    }
    return null;
  }

  private isOnOtherDisk(stats: BigIntStats | null): boolean {
    return !Object.isNull(stats) && stats.dev !== this.device;
  }

  private isTooLarge(size: bigint): boolean {
    return !this.blobs.canClone && size > this.maximumFileBytes;
  }

  private async keepAsync(relativePath: string): Promise<BaselineEntry | null> {
    const absolute: string = this.absolutePathOf(relativePath);
    for (let attempt = 0; attempt < FolderBaseline.copyTries; attempt++) {
      const seen: BigIntStats | null = await FolderBaseline.statAsync(absolute);
      if (seen?.isFile() !== true)
        return null;
      const entry: BaselineEntry | null = await this.blobs.keepAsync(absolute, async t => t.ino === seen.ino && t.dev === seen.dev && await this.isOwnFileAsync(relativePath, t));
      if (!Object.isNull(entry))
        return entry;
    }
    return null;
  }

  /** Whether the folder's path still leads to the very folder that was recorded. */
  private async isRecordedFolderAsync(): Promise<boolean> {
    const stats: BigIntStats | null = await FolderBaseline.statAsync(this.realFolder);
    return stats?.isDirectory() === true && stats.ino === this.folderId && stats.dev === this.device
      && await realpath(this.folder).catch(() => null) === this.realFolder;
  }

  /** Whether what was opened is the file that stands at the path itself, with only real folders above it up to the recorded one. */
  private async isOwnFileAsync(relativePath: string, opened: BigIntStats): Promise<boolean> {
    const absolute: string = this.absolutePathOf(relativePath);
    const stats: BigIntStats | null = await FolderBaseline.statAsync(absolute);
    if (stats?.isFile() !== true || stats.ino !== opened.ino || stats.dev !== opened.dev || this.isOnOtherDisk(stats) || !await this.isRecordedFolderAsync())
      return false;
    // One call tells it for nearly every file. Only a path in another spelling needs a look at each folder.
    if (await realpath(absolute).catch(() => null) === path.join(this.realFolder, ...relativePath.split(FolderBaseline.separator)))
      return true;
    for (let above = KnownNames.parentOf(relativePath); above !== ""; above = KnownNames.parentOf(above))
      if ((await FolderBaseline.statAsync(this.absolutePathOf(above)))?.isDirectory() !== true)
        return false;
    return true;
  }

  /** An object of Git never changes, since its name is the hash of what it holds. The system tells of it all the same when undo gives it a second name. The folder of an object tells nothing either: one that goes is told of by itself. */
  private async isWholeGitObjectAsync(relativePath: string): Promise<boolean> {
    return FolderBaseline.gitObject.test(relativePath) && !Object.isNull(await FolderBaseline.statAsync(this.absolutePathOf(relativePath)));
  }

  /**
   * Windows can tell of a file that was only read, as undo and every other reader of a repository does. Its times say that nobody wrote or moved it.
   * A folder whose two times are the same only had a name come or go in it, and that name is told of by itself.
   */
  private async isOnlyReadAsync(relativePath: string, sinceNs: bigint): Promise<boolean> {
    if (this.platform !== "win32" || !FolderBaseline.gitFile.test(relativePath))
      return false;
    const stats: BigIntStats | null = await FolderBaseline.statAsync(this.absolutePathOf(relativePath));
    if (Object.isNull(stats))
      return false;
    return stats.mtimeNs < sinceNs && stats.ctimeNs < sinceNs || stats.isDirectory() && stats.ctimeNs === stats.mtimeNs;
  }

  /** Puts the folders it can't look into in `unknown`. */
  private async walkAsync(relativeFolder: string, files: string[], maximumFiles: number, isStopped: () => boolean, unknown: Set<string>, now: KnownNames): Promise<boolean> {
    let level: readonly string[] = [relativeFolder];
    let isCut: boolean = false;
    while (level.length > 0) {
      const next: string[] = [];
      await FolderBaseline.eachAsync(level, async folder => {
        isCut ||= files.length > maximumFiles || isStopped();
        if (isCut)
          return;
        const entries: readonly Dirent[] | null = await this.entriesOfAsync(folder, now);
        if (Object.isNull(entries)) {
          now.addUnknown(folder);
          unknown.add(folder);
          return;
        }
        await this.rules.readFolderAsync(folder);
        for (const entry of entries) {
          const relativePath: string = folder === "" ? entry.name : `${folder}${FolderBaseline.separator}${entry.name}`;
          if (!(entry.isDirectory() || entry.isFile() || entry.isSymbolicLink()) || this.rules.matches(relativePath, entry.isDirectory()))
            now.addUnknown(relativePath);
          else if (entry.isDirectory())
            next.push(relativePath);
          else
            files.push(relativePath);
        }
      });
      if (isCut || files.length > maximumFiles)
        return false;
      level = next;
    }
    return true;
  }

  /** The files whose contents fit, the smallest first, so that most files can be undone. Of the others only what tells a change is kept, as of a large file. */
  private async fittingAsync(files: readonly string[], maximumBytes: bigint): Promise<readonly string[]> {
    const known: (readonly [string, FileFingerprint])[] = [];
    const others: string[] = [];
    await FolderBaseline.eachAsync(files, async file => {
      const stats: BigIntStats | null = await FolderBaseline.statAsync(this.absolutePathOf(file));
      if (stats?.isFile() === true && stats.size <= this.maximumFileBytes)
        known.push([file, FileFingerprint.fromStats(stats)]);
      else if (stats?.isFile() === true && this.blobs.canClone)
        this.large.set(file, FileFingerprint.fromStats(stats));
      else
        others.push(file);
    });
    let bytes: bigint = 0n;
    for (const [file, fingerprint] of known.sort(([, x], [, y]) => Number(x.size - y.size))) {
      bytes += fingerprint.size;
      if (bytes > maximumBytes)
        this.large.set(file, fingerprint);
      else
        others.push(file);
    }
    return others;
  }

  /** Gives none for a folder that is gone or on another disk, and null for one that can't be looked into: it can be on any disk and hold anything. */
  private async entriesOfAsync(relativeFolder: string, now: KnownNames): Promise<readonly Dirent[] | null> {
    const absolute: string = relativeFolder === "" ? this.folder : this.absolutePathOf(relativeFolder);
    try {
      const stats: BigIntStats = await lstat(absolute, { bigint: true });
      // A link that came in its place would lead to another folder's names.
      if (relativeFolder !== "" && !stats.isDirectory())
        return null;
      if (relativeFolder !== "" && this.isOnOtherDisk(stats)) {
        now.addUnknown(relativeFolder);
        return [];
      }
      const entries: readonly Dirent[] = await readdir(absolute, { withFileTypes: true });
      now.addRead(relativeFolder, stats.ino);
      return entries;
    }
    catch (error: unknown) {
      // Something else than a folder can stand there by now.
      return FolderBaseline.isGone(error) && relativeFolder !== "" && Object.isNull(await FolderBaseline.lookAsync(absolute)) ? [] : null;
    }
  }

  private static async eachAsync(items: readonly string[], action: (item: string) => Promise<void>): Promise<void> {
    const queue: IterableIterator<string> = items.values();
    await Promise.all(Array.from({ length: Math.min(FolderBaseline.concurrency, items.length) }, async () => {
      for (const item of queue)
        await action(item);
    }));
  }

  /** Gives null for a file that is gone, and undefined for one that can't be looked at. */
  private static async lookAsync(absolute: string): Promise<BigIntStats | null | undefined> {
    try {
      return await lstat(absolute, { bigint: true });
    }
    catch (error: unknown) {
      return FolderBaseline.isGone(error) ? null : undefined;
    }
  }

  private static isGone(error: unknown): boolean {
    return error instanceof Error && "code" in error && FolderBaseline.goneCodes.has(error.code);
  }

  private static async statAsync(absolute: string): Promise<BigIntStats | null> {
    try {
      return await lstat(absolute, { bigint: true });
    }
    catch {
      return null;
    }
  }
}
