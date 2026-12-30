/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import path from "node:path";

import { NotUndoableReason } from "../enums/not-undoable-reason.ts";
import { BaselineEntry } from "../models/baseline-entry.ts";
import type { BaselineRefresh } from "../models/baseline-refresh.ts";
import type { FileFingerprint } from "../models/file-fingerprint.ts";
import { FolderPlace } from "../models/folder-place.ts";
import { ReadyFolder } from "../models/ready-folder.ts";
import type { SnapshotBlob } from "../models/snapshot-blob.ts";
import type { SnapshotChange } from "../models/snapshot-change.ts";
import { JournalRecord } from "../models/journal-record.ts";
import { SnapshotEnd } from "../models/snapshot-end.ts";
import type { SnapshotOmissions } from "../models/snapshot-omissions.ts";
import type { SnapshotRecording } from "../models/snapshot-recording.ts";
import type { UndoOutcome } from "../models/undo-outcome.ts";
import type { WatchedChanges } from "../models/watched-changes.ts";
import type { SnapshotSpace } from "../models/snapshot-space.ts";
import { FileCloner } from "./file-cloner.ts";
import { FolderBaseline } from "./folder-baseline.ts";
import { FolderWatcher } from "./folder-watcher.ts";
import { HeldFiles } from "./held-files.ts";
import { IgnoreRules } from "./ignore-rules.ts";
import { SnapshotBlobs } from "./snapshot-blobs.ts";

export class FolderSnapshot {
  /** How long the system may take to tell of a change. A change told of late is not lost, and nobody waits for this; one never told of makes the folder be read again. */
  public static readonly beginFlushMilliseconds: number = 5_000;
  public static readonly liveFlushMilliseconds: number = 1_000;
  public static readonly endFlushMilliseconds: number = 5_000;
  public static readonly idleCatchUpMilliseconds: number = 50;
  private static readonly heldFolder: string = "git";
  private static readonly nanosecondsPerMillisecond: bigint = 1_000_000n;

  public readonly folder: string;
  /** Which folder the copies are of. */
  public readonly place: FolderPlace | null;
  private readonly blobs: SnapshotBlobs;
  private readonly held: HeldFiles;
  private readonly watcher: FolderWatcher | null;
  private readonly maximumFiles: number;
  private readonly maximumFileBytes: bigint;
  private readonly maximumBytes: number;
  private readonly followsIgnoreFiles: () => boolean;
  private baseline: FolderBaseline;
  private isTooLarge: boolean = false;
  private isLeftOut: boolean = false;
  private building: Promise<void> = Promise.resolve();
  private isBuilding: boolean = false;
  private looking: Promise<void> = Promise.resolve();
  private stopping: AbortController = new AbortController();
  private queue: Promise<unknown> = Promise.resolve();
  private recordings: number = 0;
  private readonly open: Set<SnapshotRecording> = new Set<SnapshotRecording>();
  /** For each command that waits for its beginning, what the folder's other work found meanwhile: its first changes can be among it. */
  private readonly waiting: Set<BaselineRefresh[]> = new Set<BaselineRefresh[]>();
  private idleTimer: NodeJS.Timeout | null = null;
  private isClosed: boolean = false;

  private constructor(folder: string, place: FolderPlace | null, blobs: SnapshotBlobs, held: HeldFiles, watcher: FolderWatcher | null, maximumFiles: number,
    maximumFileBytes: bigint, maximumBytes: number, followsIgnoreFiles: () => boolean) {
    this.followsIgnoreFiles = followsIgnoreFiles;
    this.folder = folder;
    this.place = place;
    this.blobs = blobs;
    this.held = held;
    this.watcher = watcher;
    this.maximumFiles = maximumFiles;
    this.maximumFileBytes = maximumFileBytes;
    this.maximumBytes = maximumBytes;
    this.baseline = FolderBaseline.empty(folder, blobs, maximumFileBytes);
  }

  public get size(): number {
    return this.blobs.size;
  }

  public static async startAsync(folder: string, store: string, platform: NodeJS.Platform, maximumFiles: number, maximumFileBytes: bigint,
    maximumBytes: number, space: SnapshotSpace, followsIgnoreFiles: () => boolean = () => true,
    cloner: FileCloner = new FileCloner()): Promise<FolderSnapshot> {
    const place: FolderPlace | null = await FolderPlace.readAsync(folder);
    const snapshot: FolderSnapshot = new FolderSnapshot(folder, place, await SnapshotBlobs.openAsync(store, 2 * maximumBytes, space, folder, maximumFileBytes, cloner), new HeldFiles(folder, path.join(store, FolderSnapshot.heldFolder), platform),
      await FolderWatcher.startAsync(folder, platform), maximumFiles, maximumFileBytes, maximumBytes, followsIgnoreFiles);
    snapshot.watch();
    return snapshot;
  }

  public readyAsync(): Promise<void> {
    return this.building;
  }

  /** Ends when it's known which of the files that found no room are in Git. Commands needn't wait for it. */
  public async lookedAsync(): Promise<void> {
    await this.building;
    await this.looking;
  }

  public catchUpAsync(): Promise<void> {
    return this.runAsync(() => this.idleCatchUpAsync(FolderSnapshot.beginFlushMilliseconds));
  }

  public beginAsync(recording: SnapshotRecording, enteredAt: number): Promise<NotUndoableReason | null> {
    this.recordings++;
    this.cancelCatchUp();
    const found: BaselineRefresh[] = [];
    this.waiting.add(found);
    return this.runAsync(() => this.beginNowAsync(recording, enteredAt, found).finally(() => this.waiting.delete(found)));
  }

  /** `keep` gets what the command changed while the blobs are still there. */
  public async endAsync(recording: SnapshotRecording, keep: (end: SnapshotEnd, blobs: SnapshotBlobs) => Promise<SnapshotEnd> = t => Promise.resolve(t)): Promise<SnapshotEnd> {
    try {
      return await this.runAsync(async () => {
        try {
          return await keep(await this.endNowAsync(recording), this.blobs);
        }
        finally {
          this.open.delete(recording);
          await this.compactWhenWastefulAsync();
        }
      });
    }
    finally {
      this.open.delete(recording);
      this.recordings--;
      this.scheduleCatchUp();
    }
  }

  /** Runs an undo between the folder's other work. What it changes counts for no command, also not for one that runs. */
  public undoAsync(undo: () => Promise<UndoOutcome>, paths: readonly string[]): Promise<UndoOutcome> {
    return this.runAsync(async () => {
      await this.building;
      const before: ReadyFolder | NotUndoableReason = this.ready();
      if (before instanceof ReadyFolder)
        await this.refreshAsync(before, FolderSnapshot.beginFlushMilliseconds);
      const outcome: UndoOutcome = await undo();
      const after: ReadyFolder | NotUndoableReason = this.ready();
      if (after instanceof ReadyFolder)
        await after.baseline.refreshAsync(paths);
      return outcome;
    });
  }

  public compactAsync(): Promise<boolean> {
    return this.runAsync(async () => {
      await this.building;
      return this.blobs.compactAsync(this.keptBlobs());
    });
  }

  public async discardAsync(): Promise<void> {
    await this.closeAsync();
    await this.blobs.removeAsync();
  }

  public async closeAsync(): Promise<void> {
    this.isClosed = true;
    this.cancelCatchUp();
    this.stopping.abort();
    await this.queue;
    await this.building;
    await this.looking;
    await this.held.closeAsync();
    await this.watcher?.closeAsync();
    await this.blobs.closeAsync();
  }

  /** The pack only grows, so it's written anew once more than half of it is no longer needed. */
  private async compactWhenWastefulAsync(): Promise<void> {
    if (this.isBuilding)
      return;
    const kept: readonly SnapshotBlob[] = this.keptBlobs();
    await (this.blobs.isFull || this.blobs.size > 2 * this.blobs.liveBytesOf(kept) ? this.blobs.compactAsync(kept) : this.blobs.pruneAsync(kept));
  }

  private keptBlobs(): readonly SnapshotBlob[] {
    return [...this.baseline.keptBlobs(), ...[...this.open].flatMap(t => t.keptBlobs()),
      ...JournalRecord.blobsOf([...this.waiting].flat().flatMap(t => t.changes))];
  }

  private async beginNowAsync(recording: SnapshotRecording, enteredAt: number, found: readonly BaselineRefresh[]): Promise<NotUndoableReason | null> {
    const ready: ReadyFolder | NotUndoableReason = this.ready();
    const refresh: BaselineRefresh | null = ready instanceof ReadyFolder ? await this.refreshAsync(ready, FolderSnapshot.beginFlushMilliseconds) : null;
    this.open.add(recording);
    if (!(ready instanceof ReadyFolder))
      return ready;
    if (Object.isNull(refresh))
      return NotUndoableReason.SnapshotNotReady;
    const entered: bigint = BigInt(enteredAt) * FolderSnapshot.nanosecondsPerMillisecond;
    const carried: SnapshotChange[] = [];
    for (const change of found.flatMap(t => t.changes))
      if ((change.after?.fingerprint.modifiedNs ?? await ready.baseline.removedAtNsAsync(change.path, ready.watcher.beforeMark)) >= entered)
        carried.push(change);
    recording.add(carried);
    const isUnsure: boolean = found.some(t => [t.skippedPaths, t.unreadablePaths, t.linkPaths, t.tooLargeChanges].some(u => u.length > 0));
    return isUnsure || carried.length < found.reduce((sum, t) => sum + t.changes.length, 0) ? NotUndoableReason.ChangedJustBefore : null;
  }

  private async idleCatchUpAsync(timeoutMilliseconds: number | null): Promise<void> {
    const ready: ReadyFolder | NotUndoableReason = this.ready();
    if (this.recordings > 0 || !(ready instanceof ReadyFolder))
      return;
    const refresh: BaselineRefresh | null = await this.refreshAsync(ready, timeoutMilliseconds);
    if (this.blobs.isFull || refresh?.changes.some(t => !Object.isNullOrUndefined(t.before?.blob.file)) === true)
      await this.compactWhenWastefulAsync();
  }

  private scheduleCatchUp(): void {
    if (this.recordings > 0 || this.isClosed || !Object.isNull(this.idleTimer))
      return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      void this.runAsync(() => this.idleCatchUpAsync(null));
    }, FolderSnapshot.idleCatchUpMilliseconds);
    this.idleTimer.unref();
  }

  private cancelCatchUp(): void {
    if (!Object.isNull(this.idleTimer))
      clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private async endNowAsync(recording: SnapshotRecording): Promise<SnapshotEnd> {
    const ready: ReadyFolder | NotUndoableReason = this.ready();
    if (!(ready instanceof ReadyFolder))
      return new SnapshotEnd([], [ready]);
    const refresh: BaselineRefresh | null = await this.refreshAsync(ready, FolderSnapshot.endFlushMilliseconds);
    if (Object.isNull(refresh) || recording.isLost)
      return new SnapshotEnd([], [NotUndoableReason.EventsLost]);
    const omissions: SnapshotOmissions = recording.omissions;
    return new SnapshotEnd(recording.changes, [
      ...recording.isSkipped ? [NotUndoableReason.IgnoredFiles] : [],
      ...omissions.tooLargeChanges.length > 0 ? [NotUndoableReason.FileTooLarge] : [],
      ...omissions.unreadablePaths.length > 0 ? [NotUndoableReason.UnreadableFiles] : [],
      ...omissions.linkPaths.length > 0 ? [NotUndoableReason.Links] : [],
      ...this.blobs.isFull ? [NotUndoableReason.FolderTooLarge] : []
    ], omissions);
  }

  private runAsync<T>(work: () => Promise<T>): Promise<T> {
    const result: Promise<T> = this.queue.then(work);
    this.queue = Promise.allSettled([result]);
    return result;
  }

  private ready(): ReadyFolder | NotUndoableReason {
    if (Object.isNull(this.watcher))
      return NotUndoableReason.EventsLost;
    if (this.isBuilding)
      return NotUndoableReason.SnapshotNotReady;
    if (this.isLeftOut)
      return NotUndoableReason.FolderNotRecorded;
    return this.isTooLarge ? NotUndoableReason.FolderTooLarge : new ReadyFolder(this.watcher, this.baseline);
  }

  private watch(): void {
    if (Object.isNull(this.watcher))
      return;
    this.watcher.onChanged(() => this.scheduleCatchUp());
    this.isBuilding = true;
    this.building = this.buildAsync(this.watcher, this.nextStop());
  }

  private async refreshAsync(ready: ReadyFolder, timeoutMilliseconds: number | null): Promise<BaselineRefresh | null> {
    if (!Object.isNull(timeoutMilliseconds))
      await ready.watcher.flushAsync(timeoutMilliseconds);
    const takenNs: bigint = BaselineEntry.nowNs();
    const changes: WatchedChanges = ready.watcher.takeChanges();
    // Idle work leaves it to the next command, since it takes a look at every folder.
    const gone: readonly string[] = Object.isNull(timeoutMilliseconds) ? [] : await ready.baseline.silentlyGoneAsync();
    const refresh: BaselineRefresh = await ready.baseline.refreshAsync([...changes.paths, ...gone], takenNs);
    if (changes.isComplete && !refresh.isRulesChanged) {
      for (const recording of this.open)
        recording.addRefresh(refresh);
      for (const found of this.waiting)
        found.push(refresh);
      return refresh;
    }
    this.rebuild(ready.watcher);
    return null;
  }

  private rebuild(watcher: FolderWatcher): void {
    this.isBuilding = true;
    for (const recording of this.open)
      recording.lose();
    this.building = this.buildAsync(watcher, this.nextStop());
  }

  private static async untilStoppedAsync(work: Promise<unknown>, stop: AbortSignal): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    stop.addEventListener("abort", () => resolve(), { once: true });
    if (stop.aborted)
      resolve();
    await Promise.race([work, promise]);
  }

  private nextStop(): AbortSignal {
    this.stopping.abort();
    this.stopping = new AbortController();
    if (this.isClosed)
      this.stopping.abort();
    return this.stopping.signal;
  }

  private async buildAsync(watcher: FolderWatcher, stop: AbortSignal): Promise<void> {
    await FolderSnapshot.untilStoppedAsync(watcher.flushAsync(FolderSnapshot.liveFlushMilliseconds), stop);
    if (stop.aborted) {
      this.isBuilding = false;
      return;
    }
    watcher.takeChanges();
    await this.blobs.compactAsync([]);
    const followsIgnoreFiles: boolean = this.followsIgnoreFiles();
    this.isLeftOut = followsIgnoreFiles && await IgnoreRules.leavesOutAsync(this.folder);
    const built: FolderBaseline | null = watcher.isTooLarge || this.isLeftOut ? null
      : await FolderBaseline.buildAsync(this.folder, this.blobs, this.maximumFiles, this.maximumFileBytes, this.maximumBytes, FolderBaseline.walkMilliseconds, stop,
        followsIgnoreFiles, this.held);
    if (stop.aborted) {
      this.isBuilding = false;
      return;
    }
    this.baseline = built ?? this.baseline;
    this.isTooLarge = Object.isNull(built) || this.blobs.isFull || this.blobs.liveBytesOf(this.keptBlobs()) > this.maximumBytes;
    if (this.isTooLarge) {
      this.baseline = FolderBaseline.empty(this.folder, this.blobs, this.maximumFileBytes);
      await watcher.closeAsync();
      await this.blobs.compactAsync([]);
    }
    this.isBuilding = false;
    const files: ReadonlyMap<string, FileFingerprint> = this.baseline.filesWithoutRoom();
    const { baseline } = this;
    this.looking = this.looking.then(() => this.held.lookAsync(files, stop)).then(() => baseline.cloneRestAsync(stop)).catch(() => undefined);
  }
}
