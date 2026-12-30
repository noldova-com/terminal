/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { RecordingNotFoundException } from "../../exceptions/recording-not-found.exception.ts";
import { EntryKind } from "../enums/entry-kind.ts";
import { EntryState } from "../enums/entry-state.ts";
import { NotUndoableReason } from "../enums/not-undoable-reason.ts";
import { PathChange } from "../enums/path-change.ts";
import { UndoRefusal } from "../enums/undo-refusal.ts";
import type { ICommandJournal } from "../interfaces/i-command-journal.ts";
import type { IJournalEntry } from "../interfaces/i-journal-entry.ts";
import type { IUndoResult } from "../interfaces/i-undo-result.ts";
import { ChangedPath } from "../models/changed-path.ts";
import type { BaselineEntry } from "../models/baseline-entry.ts";
import { FolderPlace } from "../models/folder-place.ts";
import { JournalEntry } from "../models/journal-entry.ts";
import { JournalRecord } from "../models/journal-record.ts";
import { PathContents } from "../models/path-contents.ts";
import type { SnapshotChange } from "../models/snapshot-change.ts";
import { SnapshotEnd } from "../models/snapshot-end.ts";
import { SnapshotSpace } from "../models/snapshot-space.ts";
import { SnapshotOmissions } from "../models/snapshot-omissions.ts";
import { UndoOutcome } from "../models/undo-outcome.ts";
import { UndoResult } from "../models/undo-result.ts";
import { FileCloner } from "./file-cloner.ts";
import { FolderSnapshot } from "./folder-snapshot.ts";
import type { RemovedFiles } from "./removed-files.ts";
import type { SnapshotBlobs } from "./snapshot-blobs.ts";
import { SnapshotUndo } from "./snapshot-undo.ts";
import { UndoHistory } from "./undo-history.ts";

export class SnapshotJournal implements ICommandJournal {
  public static readonly entriesPerFolder: number = 500;
  public static readonly maximumFiles: number = 1_000_000;
  public static readonly maximumFileBytes: bigint = 64n * 1024n * 1024n;
  public static readonly maximumFolderBytes: number = 512 * 1024 * 1024;
  public static readonly maximumTotalBytes: number = 2 * 1024 * 1024 * 1024;
  private static readonly storeNameLength: number = 16;
  private static readonly expiryMilliseconds: number = 60 * 60 * 1_000;

  private readonly store: string;
  private readonly history: UndoHistory;
  private readonly platform: NodeJS.Platform;
  private readonly removed: RemovedFiles;
  private readonly space: SnapshotSpace;
  private readonly maximumFiles: number;
  private readonly maximumFileBytes: bigint;
  private readonly entriesPerFolder: number;
  private readonly maximumFolderBytes: number;
  private readonly followsIgnoreFiles: () => boolean;
  private readonly makeStoreAsync: (store: string) => Promise<void>;
  private storeMade: Promise<void> | null = null;
  private readonly cloner: FileCloner;
  private readonly snapshots: Map<string, Promise<FolderSnapshot>> = new Map<string, Promise<FolderSnapshot>>();
  private readonly records: JournalRecord[] = [];
  private maintaining: Promise<void> = Promise.resolve();
  /** One undo at a time, since two in folders that share files would take each other's. */
  private undos: Promise<unknown> = Promise.resolve();
  private undoing: JournalRecord | null = null;
  private expiryTimer: NodeJS.Timeout | null = null;
  /** The last hourly removal of what is too old. */
  private expiring: Promise<unknown> = Promise.resolve();
  private readonly listeners: Set<(entry: IJournalEntry) => void> = new Set<(entry: IJournalEntry) => void>();

  /** `makeStoreAsync` makes the folder of the working copies, which only this user may read, when the first of them is made. */
  public constructor(store: string, platform: NodeJS.Platform, removed: RemovedFiles, maximumFiles: number = SnapshotJournal.maximumFiles,
    maximumFileBytes: bigint = SnapshotJournal.maximumFileBytes, entriesPerFolder: number = SnapshotJournal.entriesPerFolder,
    maximumFolderBytes: number = SnapshotJournal.maximumFolderBytes, maximumTotalBytes: number = SnapshotJournal.maximumTotalBytes,
    history: UndoHistory = new UndoHistory(`${store}-history`), followsIgnoreFiles: () => boolean = () => true,
    cloner: FileCloner = new FileCloner(),
    makeStoreAsync: (store: string) => Promise<void> = async t => void await mkdir(t, { recursive: true, mode: 0o700 })) {
    this.cloner = cloner;
    this.makeStoreAsync = makeStoreAsync;
    this.followsIgnoreFiles = followsIgnoreFiles;
    this.history = history;
    this.removed = removed;
    this.space = new SnapshotSpace(maximumTotalBytes);
    this.store = store;
    this.platform = platform;
    this.maximumFiles = maximumFiles;
    this.maximumFileBytes = maximumFileBytes;
    this.entriesPerFolder = entriesPerFolder;
    this.maximumFolderBytes = maximumFolderBytes;
  }

  /** Brings back the commands from before the restart, and ends what an undo that was cut off left in the folders. */
  public async openAsync(): Promise<void> {
    this.records.push(...await this.history.openAsync());
    for (const record of this.records.filter(t => t.isUndoing)) {
      await this.cleanAsync(record);
      record.isUndoing = false;
      // Without this, the entry still says that the undo has to be ended.
      await this.history.writeAsync(record).catch(() => undefined);
    }
    for (const record of this.records)
      record.isFromBefore = true;
    // No undo may put files there while the ones of before leave.
    this.undos = this.removed.trashLeftoversAsync([...this.records.filter(t => t.hasLeftover).map(t => t.entry.id), ...this.history.unreadIds]).catch(() => undefined);
    await this.maintainAsync();
    this.expiryTimer = setInterval(() => {
      this.expiring = Promise.all([this.history.refreshPeriodAsync().catch(() => undefined), this.maintainAsync(), this.inTurnAsync(() => this.endInvalidAsync()).catch(() => undefined)]);
    }, SnapshotJournal.expiryMilliseconds);
    this.expiryTimer.unref();
  }

  /** Ends what undos of commands that aren't valid any more left, and removes those of which nothing is left. */
  private async endInvalidAsync(): Promise<void> {
    const invalid: readonly JournalRecord[] = this.invalidRecords();
    for (const record of invalid)
      if (record.hasLeftover) {
        await this.cleanAsync(record);
        // Only what gives the files back stays on the disk, not what was typed.
        record.isHidden = true;
        await this.writeAsync(record).catch(() => undefined);
      }
    await this.forgetFreeAsync(invalid);
  }

  public async prepareAsync(folder: string): Promise<void> {
    await (await this.snapshotOf(path.resolve(folder))).readyAsync();
  }

  /** Ends when it's known which files of the folder are in Git. */
  public async lookedAsync(folder: string): Promise<void> {
    await (await this.snapshotOf(path.resolve(folder))).lookedAsync();
  }

  public async catchUpAsync(folder: string): Promise<void> {
    await (await this.snapshotOf(path.resolve(folder))).catchUpAsync();
  }

  public async leaveAsync(folder: string): Promise<void> {
    const resolved: string = path.resolve(folder);
    const known: Promise<FolderSnapshot> | undefined = this.snapshots.get(resolved);
    if (Object.isUndefined(known) || this.records.some(t => t.folder === resolved && t.entry.state === EntryState.Recording))
      return;
    this.snapshots.delete(resolved);
    await (await known).discardAsync();
  }

  public async beginAsync(source: string, folder: string, label: string, enteredAt: number, startedAt: number = Date.now(),
    isHidden: boolean = false): Promise<string> {
    const resolved: string = path.resolve(folder);
    const entry: JournalEntry = new JournalEntry(randomUUID(), EntryKind.Snapshot, label, [resolved], new Date(startedAt).toISOString(), null,
      EntryState.Recording, [], [], source);
    let pending: Promise<FolderSnapshot>;
    let snapshot: FolderSnapshot;
    // The folder's copy can have been let go meanwhile, such as when undo was switched off and on again.
    do {
      pending = this.snapshotOf(resolved);
      snapshot = await pending;
    } while (this.snapshots.get(resolved) !== pending);
    const record: JournalRecord = new JournalRecord(resolved, snapshot, entry);
    record.isHidden = isHidden;
    record.place = snapshot.place;
    // An undo in the same folder has the command wait; one in a folder around it or in it changes files under the command.
    record.isOverlapped = !Object.isNull(this.undoing) && this.undoing.folder !== resolved && SnapshotJournal.isOverlapping(this.undoing, record);
    for (const other of this.records)
      if (other.entry.state === EntryState.Recording && SnapshotJournal.isOverlapping(other, record)) {
        other.isOverlapped = true;
        record.isOverlapped = true;
      }
    this.records.unshift(record);
    record.begun = snapshot.beginAsync(record.recording, enteredAt);
    await record.begun;
    this.emit(record.entry);
    return entry.id;
  }

  public async endAsync(token: string): Promise<IJournalEntry> {
    const record: JournalRecord | undefined = this.records.find(t => t.entry.id === token && t.entry.state === EntryState.Recording);
    if (Object.isUndefined(record) || Object.isNull(record.snapshot))
      throw new RecordingNotFoundException(token);
    let isLost: boolean = false;
    let isReplaced: boolean = false;
    const begun: NotUndoableReason | null = await record.begun;
    const end: SnapshotEnd = await record.snapshot.endAsync(record.recording, async (t, blobs) => {
      // The copies are of the folder that was there first, so they say nothing about another one with its path.
      isReplaced = !await SnapshotJournal.isInPlaceAsync(record);
      if (isReplaced)
        return new SnapshotEnd([], [NotUndoableReason.EventsLost]);
      try {
        return new SnapshotEnd(await this.history.keepChangesAsync(token, t.changes, blobs), t.reasons, t.omissions);
      }
      catch {
        isLost = true;
        return t;
      }
    });
    record.snapshot = null;
    const changes: readonly SnapshotChange[] = end.changes;
    const reasons: readonly NotUndoableReason[] = [...new Set<NotUndoableReason>([
      ...Object.isNull(begun) ? [] : [begun],
      ...end.reasons,
      ...isLost ? [NotUndoableReason.NotKept] : [],
      ...record.isOverlapped && changes.length > 0 ? [NotUndoableReason.OtherShellWrote] : []
    ])];
    record.changes = isLost ? [] : changes;
    record.omissions = end.omissions;
    this.history.date(record);
    record.entry = record.entry.ended(new Date().toISOString(), reasons.length > 0 ? EntryState.NotUndoable : EntryState.Undoable, reasons, [
      ...changes.map(t => this.changedPathOf(record.folder, t)),
      ...end.omissions.tooLargeChanges.map(t => new ChangedPath(path.join(record.folder, t.path), t.change))
    ].sort((x, y) => x.path.localeCompare(y.path)));
    if (record.isKept)
      await this.writeAsync(record).catch(() => this.loseAsync(record));
    if (isReplaced)
      await this.leaveAsync(record.folder);
    await this.maintainAsync(record);
    this.emit(record.entry);
    return record.entry;
  }

  public async nameAsync(id: string, label: string): Promise<void> {
    const record: JournalRecord | undefined = this.records.find(t => t.entry.id === id);
    if (Object.isUndefined(record))
      return;
    record.entry = record.entry.named(label);
    if (record.isKept && record.entry.state !== EntryState.Recording)
      await this.writeAsync(record);
  }

  public listAsync(): Promise<readonly IJournalEntry[]> {
    return Promise.resolve(this.records.filter(t => this.isShown(t)).map(t => t.entry));
  }

  public undoAsync(id: string, basedOn: string | null): Promise<IUndoResult> {
    return this.inTurnAsync(async () => {
      const record: JournalRecord | undefined = this.shownOf(id);
      return Object.isUndefined(record) ? new UndoResult(false, UndoRefusal.Unknown) : await this.withStrandedAsync(record, await this.undoNowAsync(record, basedOn));
    });
  }

  /** After the undos that were asked for before. */
  private inTurnAsync<T>(work: () => Promise<T>): Promise<T> {
    const done: Promise<T> = this.undos.then(work);
    this.undos = done.catch(() => undefined);
    return done;
  }

  /** Nobody would look for a file in the store, so every refusal names the ones that are still there, whatever it is for. */
  private async withStrandedAsync(record: JournalRecord, result: IUndoResult): Promise<IUndoResult> {
    if (result.undone || !record.hasLeftover)
      return result;
    const stranded: readonly string[] = await this.removed.strandedAsync(record.entry.id, record.changes.filter(t => Object.isNull(t.before)).map(t => t.path));
    return new UndoResult(false, result.refusal, result.paths, [...result.keptPaths, ...stranded], result.unfinishedPaths);
  }

  private async undoNowAsync(record: JournalRecord, basedOn: string | null): Promise<IUndoResult> {
    const refusal: UndoRefusal | null = SnapshotJournal.refusalOf(record.entry.state);
    if (!Object.isNull(refusal))
      return new UndoResult(false, refusal);
    if (basedOn !== record.entry.endedAt || this.hasNewer(record))
      return new UndoResult(false, UndoRefusal.NewerEntry);
    if (record.isFromBefore && this.history.mayHoldNewer(record.entry.startedAt))
      return new UndoResult(false, UndoRefusal.Unread);
    // From here on, until the answer is known, its entry stays.
    this.undoing = record;
    try {
      return await this.undoHeldAsync(record);
    }
    finally {
      this.undoing = null;
    }
  }

  private async undoHeldAsync(record: JournalRecord): Promise<IUndoResult> {
    if (!await SnapshotJournal.isInPlaceAsync(record))
      return new UndoResult(false, UndoRefusal.OtherFolder);
    const outcome: UndoOutcome | null = await this.undoRecordAsync(record);
    if (Object.isNull(outcome))
      return new UndoResult(false, UndoRefusal.NewerEntry);
    const lost: UndoRefusal | null = SnapshotJournal.refusalOf(record.entry.state);
    if (!Object.isNull(lost))
      return new UndoResult(false, lost);
    const absolute: (paths: readonly string[]) => readonly string[] = (paths: readonly string[]): readonly string[] => paths.map(t => path.join(record.folder, t));
    const kept: readonly string[] = absolute(outcome.keptPaths);
    if (!outcome.isUndone && outcome.unfinishedPaths.length > 0)
      return new UndoResult(false, UndoRefusal.Unfinished, absolute(outcome.unfinishedPaths), kept);
    if (!outcome.isUndone && !this.history.isValid(record))
      return new UndoResult(false, UndoRefusal.Unknown, [], kept);
    if (outcome.stalePaths.length > 0)
      return new UndoResult(false, UndoRefusal.Stale, absolute(outcome.stalePaths), kept);
    if (!outcome.isUndone)
      return new UndoResult(false, UndoRefusal.Unwritable, absolute(outcome.unwritablePaths), kept);
    record.entry = record.entry.inState(EntryState.Undone);
    await this.writeAsync(record).catch(() => undefined);
    this.emit(record.entry);
    return new UndoResult(true, null, record.entry.changes.map(t => t.path), kept, absolute(outcome.unfinishedPaths));
  }

  public async contentsAsync(id: string, absolutePath: string, maximumBytes: number): Promise<PathContents | null> {
    const record: JournalRecord | undefined = this.shownOf(id);
    if (Object.isUndefined(record))
      return null;
    if (record.omissions.tooLargeChanges.some(t => path.join(record.folder, t.path) === absolutePath))
      return new PathContents(null, null, true);
    const change: SnapshotChange | undefined = record.changes.find(t => path.join(record.folder, t.path) === absolutePath);
    if (Object.isUndefined(change))
      return null;
    if ([change.before, change.after].some(t => !Object.isNull(t) && t.blob.length > maximumBytes))
      return new PathContents(null, null, true);
    return await this.withPackAsync(record, async t => new PathContents(await SnapshotJournal.readAsync(t, change.before), await SnapshotJournal.readAsync(t, change.after), false))
      .catch(() => null);
  }

  public omissionsOf(id: string): SnapshotOmissions | null {
    const record: JournalRecord | undefined = this.shownOf(id);
    if (Object.isUndefined(record) || record.entry.state === EntryState.Recording)
      return null;
    const folder: string = record.folder;
    return new SnapshotOmissions(record.omissions.tooLargeChanges.map(t => new ChangedPath(path.join(folder, t.path), t.change)),
      record.omissions.unreadablePaths.map(t => path.join(folder, t)), record.omissions.linkPaths.map(t => path.join(folder, t)));
  }

  public onChanged(listener: (entry: IJournalEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public async closeAsync(): Promise<void> {
    if (!Object.isNull(this.expiryTimer))
      clearInterval(this.expiryTimer);
    await this.expiring;
    const snapshots: readonly Promise<FolderSnapshot>[] = [...this.snapshots.values()];
    this.snapshots.clear();
    for (const snapshot of snapshots)
      await (await snapshot).discardAsync();
  }

  /** To be called at each change of the settings: a number of days counts from then on, also when the next change comes before anything is removed. */
  public limitAsync(): Promise<void> {
    this.history.advance();
    return this.maintainAsync();
  }

  /**
   * From the call on, nothing shows or undoes the commands that have ended. An undo that has already changed a file ends first; one before that, or that only
   * waits, stops. Removing what is on the disk is only cleaning up: what can't go now goes within the hour or at a later start. The commands that run now and
   * those that come later stay.
   */
  public async clearAsync(): Promise<void> {
    const begun: Promise<unknown> = this.history.beginPeriodAsync().then(() => null, (error: unknown) => error);
    const invalid: readonly JournalRecord[] = this.invalidRecords();
    const left: Promise<unknown> = Promise.all([...this.snapshots.keys()].map(t => this.leaveAsync(t)));
    // It's waited for at the end, and tells there when it fails.
    left.catch(() => undefined);
    const failures: unknown[] = [await begun];
    failures.push(await this.forgetFreeAsync(invalid).then(() => null, (error: unknown) => error));
    failures.push(await this.inTurnAsync(() => this.endInvalidAsync()).then(() => null, (error: unknown) => error));
    await left;
    const failure: unknown = failures.find(t => !Object.isNull(t));
    if (!Object.isUndefined(failure))
      throw failure;
  }

  private forgetFreeAsync(records: readonly JournalRecord[]): Promise<void> {
    return this.forgetAllAsync(records.filter(t => this.records.includes(t) && !this.isHeld(t)));
  }

  /** The one way to a command for all that shows or undoes it. */
  private shownOf(id: string): JournalRecord | undefined {
    return this.records.find(t => t.entry.id === id && this.isShown(t));
  }

  private isShown(record: JournalRecord): boolean {
    return record.entry.state === EntryState.Recording || this.history.isValid(record);
  }

  /** The commands that aren't valid any more, told to who shows them. The one an undo is at is told of at its end. */
  private invalidRecords(): readonly JournalRecord[] {
    const invalid: readonly JournalRecord[] = this.records.filter(t => !this.isShown(t));
    for (const record of invalid)
      if (this.undoing !== record)
        this.withdraw(record);
    return invalid;
  }

  private withdraw(record: JournalRecord): void {
    if (record.entry.state !== EntryState.Undoable)
      return;
    record.entry = record.entry.becameNotUndoable(NotUndoableReason.Forgotten);
    this.emit(record.entry);
  }

  /** Whether an undo still needs it. Without its entry, nobody would know where a file is that still waits for its name. */
  private isHeld(record: JournalRecord): boolean {
    return record.isUndoing || record.hasLeftover || this.undoing === record;
  }

  /** A command that was forgotten meanwhile isn't written again. */
  private async writeAsync(record: JournalRecord): Promise<void> {
    if (this.records.includes(record))
      await this.history.writeAsync(record);
  }

  /** Ends what an undo left beside the files, and gives the files where it couldn't. With the folder away, such as when it was moved, it stays left. */
  private async cleanAsync(record: JournalRecord): Promise<readonly string[]> {
    const all: readonly string[] = record.changes.map(t => t.path);
    const left: readonly string[] = await SnapshotJournal.isInPlaceAsync(record)
      ? await this.withPackAsync(record, t => new SnapshotUndo(record.folder, t, this.removed, record.entry.id, record.place).cleanAsync(record.changes)).catch(() => all) : all;
    record.hasLeftover = left.length > 0;
    return left;
  }

  /** Whether a command after this one, which isn't undone, changed files in the same folder or in one around it or in it, or still runs there. */
  private hasNewer(record: JournalRecord): boolean {
    return this.records.slice(0, this.records.indexOf(record)).some(t => t.entry.state !== EntryState.Undone && (t.isKept || t.entry.state === EntryState.Recording)
      && SnapshotJournal.isOverlapping(t, record));
  }

  /**
   * While its files are renamed, the entry says so on disk, so that the next start can end what is left when this one is cut off. Gives null when a newer command
   * came while this one waited for the folder.
   */
  private async undoRecordAsync(record: JournalRecord): Promise<UndoOutcome | null> {
    record.isUndoing = true;
    let isLate: boolean = false;
    let hasBegun: boolean = false;
    let ended: UndoOutcome | null = null;
    try {
      const undo: () => Promise<UndoOutcome> = async () => {
        isLate = this.hasNewer(record);
        if (isLate)
          return new UndoOutcome(false, [], []);
        // Undo would need the names that what is left has.
        const left: readonly string[] = record.hasLeftover ? await this.cleanAsync(record) : [];
        if (left.length > 0)
          return new UndoOutcome(false, [], [], left);
        await this.writeAsync(record);
        hasBegun = true;
        return await this.withPackAsync(record, async t => {
          ended = await new SnapshotUndo(record.folder, t, this.removed, record.entry.id, record.place, () => this.history.isValid(record)).undoAsync(record.changes);
          record.hasLeftover = ended.unfinishedPaths.length > 0;
          return ended;
        });
      };
      const live: Promise<FolderSnapshot> | undefined = this.snapshots.get(record.folder);
      const outcome: UndoOutcome = Object.isUndefined(live) ? await undo() : await (await live).undoAsync(undo, record.changes.map(t => t.path));
      return isLate ? null : outcome;
    }
    catch {
      // What fails after the undo, such as closing the pack or a look at the folder, changes nothing about what it did.
      if (!Object.isNull(ended))
        return ended;
      return new UndoOutcome(false, [], [], hasBegun ? await this.cleanAsync(record) : []);
    }
    finally {
      record.isUndoing = false;
      await this.writeAsync(record).catch(() => undefined);
    }
  }

  private static async isInPlaceAsync(record: JournalRecord): Promise<boolean> {
    return (await FolderPlace.readAsync(record.folder))?.equals(record.place) === true;
  }

  private async withPackAsync<T>(record: JournalRecord, work: (pack: SnapshotBlobs) => Promise<T>): Promise<T> {
    const pack: SnapshotBlobs = await this.history.openPackAsync(record.entry.id);
    try {
      return await work(pack);
    }
    finally {
      await pack.closeAsync();
    }
  }

  /** All leave the list at once, also when the files of one can't be removed. */
  private async forgetAllAsync(records: readonly JournalRecord[]): Promise<void> {
    const results: readonly PromiseSettledResult<void>[] = await Promise.allSettled(records.map(t => this.forgetAsync(t)));
    const failed: PromiseRejectedResult | undefined = results.find(t => t.status === "rejected");
    if (!Object.isUndefined(failed))
      throw failed.reason;
  }

  private async forgetAsync(record: JournalRecord): Promise<void> {
    const index: number = this.records.indexOf(record);
    if (index < 0)
      return;
    this.records.splice(index, 1);
    this.withdraw(record);
    try {
      await this.history.removeAsync(record.entry.id);
    }
    catch (error: unknown) {
      // It's tried again within the hour.
      if (!this.history.isValid(record))
        this.records.push(record);
      throw error;
    }
  }

  private async loseAsync(record: JournalRecord): Promise<void> {
    record.changes = [];
    record.entry = record.entry.becameNotUndoable(NotUndoableReason.NotKept);
    await this.history.removeAsync(record.entry.id);
  }

  private snapshotOf(folder: string): Promise<FolderSnapshot> {
    const known: Promise<FolderSnapshot> | undefined = this.snapshots.get(folder);
    if (!Object.isUndefined(known)) {
      this.snapshots.delete(folder);
      this.snapshots.set(folder, known);
      return known;
    }
    const name: string = createHash("sha256").update(folder).digest("hex").slice(0, SnapshotJournal.storeNameLength);
    const started: Promise<FolderSnapshot> = this.prepareStoreAsync().then(() => FolderSnapshot.startAsync(folder, path.join(this.store, name), this.platform,
      this.maximumFiles, this.maximumFileBytes, this.maximumFolderBytes, this.space, this.followsIgnoreFiles, this.cloner));
    this.snapshots.set(folder, started);
    void started.catch(() => this.snapshots.delete(folder));
    return started;
  }

  private prepareStoreAsync(): Promise<void> {
    if (!Object.isNull(this.storeMade))
      return this.storeMade;
    const made: Promise<void> = this.makeStoreAsync(this.store);
    this.storeMade = made;
    void made.catch(() => this.storeMade = null);
    return made;
  }

  /** `ended` is the command that ended just now: one too large to keep stays in the list and says so. */
  private maintainAsync(ended: JournalRecord | null = null): Promise<void> {
    this.maintaining = this.maintaining.then(() => this.forgetExcessAsync(ended)).catch(() => undefined);
    return this.maintaining;
  }

  private async forgetExcessAsync(newest: JournalRecord | null): Promise<void> {
    await this.history.keepPeriodAsync().catch(() => undefined);
    await this.forgetFreeAsync(this.invalidRecords()).catch(() => undefined);
    const ended: readonly JournalRecord[] = this.records.filter(t => t.entry.state !== EntryState.Recording && !this.isHeld(t));
    for (const record of await this.history.excessOfAsync(ended))
      if (this.isHeld(record))
        continue;
      else if (record === newest)
        await this.loseAsync(record);
      else
        await this.forgetAsync(record);
    const counts: Map<string, number> = new Map<string, number>();
    for (const record of ended) {
      const count: number = (counts.get(record.folder) ?? 0) + 1;
      counts.set(record.folder, count);
      if (count > this.entriesPerFolder && !this.isHeld(record))
        await this.forgetAsync(record);
    }
  }

  private static readAsync(pack: SnapshotBlobs, side: BaselineEntry | null): Promise<Buffer | null> {
    return Object.isNull(side) ? Promise.resolve(null) : pack.readAsync(side.blob);
  }

  private changedPathOf(folder: string, change: SnapshotChange): ChangedPath {
    const absolute: string = path.join(folder, change.path);
    if (Object.isNull(change.before))
      return new ChangedPath(absolute, PathChange.Created);
    return new ChangedPath(absolute, Object.isNull(change.after) ? PathChange.Deleted : PathChange.Modified);
  }

  private emit(entry: IJournalEntry): void {
    for (const listener of this.listeners)
      listener(entry);
  }

  private static refusalOf(state: EntryState): UndoRefusal | null {
    switch (state) {
      case EntryState.Recording:
        return UndoRefusal.Recording;
      case EntryState.NotUndoable:
        return UndoRefusal.NotUndoable;
      case EntryState.Undone:
        return UndoRefusal.AlreadyUndone;
      default:
        return null;
    }
  }

  /** By the folders themselves, since one can be reached by more than one path. */
  private static isOverlapping(first: JournalRecord, second: JournalRecord): boolean {
    const [a, b] = [first.place?.realPath ?? first.folder, second.place?.realPath ?? second.folder];
    return a === b || a.startsWith(`${b}${path.sep}`) || b.startsWith(`${a}${path.sep}`);
  }
}
