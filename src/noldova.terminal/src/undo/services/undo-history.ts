/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { mkdir, open, readdir, readFile, rename, rm, stat, statfs } from "node:fs/promises";
import path from "node:path";

import type { EntryKind } from "../enums/entry-kind.ts";
import type { EntryState } from "../enums/entry-state.ts";
import type { NotUndoableReason } from "../enums/not-undoable-reason.ts";
import type { PathChange } from "../enums/path-change.ts";
import { BaselineEntry } from "../models/baseline-entry.ts";
import { ChangedPath } from "../models/changed-path.ts";
import { FileFingerprint } from "../models/file-fingerprint.ts";
import { FolderPlace } from "../models/folder-place.ts";
import { JournalEntry } from "../models/journal-entry.ts";
import { JournalRecord } from "../models/journal-record.ts";
import { SnapshotBlob } from "../models/snapshot-blob.ts";
import { SnapshotChange } from "../models/snapshot-change.ts";
import { SnapshotOmissions } from "../models/snapshot-omissions.ts";
import { SnapshotBlobs } from "./snapshot-blobs.ts";

type KeptSide = { readonly size: string; readonly modifiedNs: string; readonly fileId: string; readonly permissions: number; readonly keptAtNs: string;
  readonly offset: number; readonly length: number; readonly file?: string };
type KeptPlace = { readonly realPath: string; readonly fileId: string; readonly madeNs: string; readonly isOnHomeDisk: boolean };
type KeptPath = { readonly path: string; readonly change: PathChange };
type KeptPeriod = { readonly id: string; readonly takesOlder: boolean; readonly cutoff: string; readonly days: number };
type KeptEntry = {
  readonly version: number;
  readonly period?: string;
  readonly kind: EntryKind;
  readonly label: string;
  readonly folder: string;
  readonly place?: KeptPlace;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly state: EntryState;
  readonly reasons: readonly NotUndoableReason[];
  readonly source: string;
  readonly isUndoing: boolean;
  readonly paths: readonly KeptPath[];
  readonly changes: readonly { readonly path: string; readonly before: KeptSide | null; readonly after: KeptSide | null }[];
  readonly tooLarge: readonly KeptPath[];
  readonly unreadable: readonly string[];
  readonly links: readonly string[];
};

/**
 * What commands changed, on disk, so that an undo works after a restart too: for each command one file with what its files held before and after it, and one
 * that describes them. Only this user can read the folder. The second file is written last and all at once, so a command is there whole or not at all.
 *
 * Each command belongs to the period in which it ended, which one small file names. Switching undo off begins a new period with one write, so nothing of before
 * is shown or undone from then on, also when its files can't be read or removed. A period file that is missing or damaged means a new period. The same file
 * holds a cutoff, before which no command counts, and the number of days it goes by. The cutoff only moves forward.
 */
export class UndoHistory {
  private static readonly version: number = 1;
  /** An entry with files of its own, which a version before it can't read. */
  private static readonly versionWithFiles: number = 2;
  private static readonly fileName: RegExp = /^([0-9a-f-]{36})\.(json|pack|\d+\.file)$/u;
  private static readonly periodName: string = "period";
  private static readonly periodId: RegExp = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
  /** With this file, an earlier version noted that everything had to go. */
  private static readonly clearName: string = "cleared";
  private static readonly folderMode: number = 0o700;
  private static readonly fileMode: number = 0o600;
  private static readonly maximumBytes: number = 5_000_000_000;
  private static readonly freeShare: number = 0.1;
  private static readonly dayMilliseconds: number = 24 * 60 * 60 * 1_000;
  private static readonly windowsPlatform: string = "win32";
  /** What a disk answers that can't flush a folder. */
  private static readonly noFlushCodes: ReadonlySet<unknown> = new Set<unknown>(["EINVAL", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"]);

  private readonly folder: string;
  private readonly limit: () => number | null;
  private readonly days: () => number;
  private readonly makeFolderAsync: () => Promise<void>;
  private readonly earlier: string | null;
  private prepared: Promise<void> | null = null;
  /** With when each was last written, as far as that is known. */
  private unread: ReadonlyMap<string, string | null> = new Map<string, string | null>();
  /** Undo shows and undoes only the commands of this period. Switching undo off begins another one. */
  private period: string = randomUUID();
  /** Whether the commands that were kept before there were periods belong to this one. */
  private takesOlder: boolean = false;
  /** Whether the period was read or begun, so what is on the disk doesn't decide it any more. */
  private isKnown: boolean = false;
  /** No command that ended before is valid, whatever number of days is chosen later. */
  private cutoff: string = String.empty;
  /** The cutoff the disk has. It needn't be the newest: with the number of days, a later start finds that itself. */
  private writtenCutoff: string = String.empty;
  /** The number of days the cutoff moves by. */
  private countedDays: number | null = null;
  /** Goes up with each change the disk has to know. */
  private revision: number = 0;
  private writtenRevision: number | null = null;
  private periodTurn: Promise<unknown> = Promise.resolve();
  /** The last write of each command's entry: two at once would take each other's file. */
  private readonly turns: Map<string, Promise<void>> = new Map<string, Promise<void>>();

  /**
   * `limit` gives how many bytes the history may take; null leaves it to the room on the disk. `days` gives how long a command stays. The folder is made when
   * there is something to keep. `earlier` is the folder of a version without periods: it's taken over once, by giving it the new name, so that its commands
   * never come back later.
   */
  public constructor(folder: string, limit: () => number | null = () => null, days: () => number = () => 14,
    makeFolderAsync: () => Promise<void> = async () => void await mkdir(folder, { recursive: true, mode: UndoHistory.folderMode }), earlier: string | null = null) {
    this.folder = folder;
    this.limit = limit;
    this.days = days;
    this.makeFolderAsync = makeFolderAsync;
    this.earlier = earlier;
  }

  /** The commands that are there but couldn't be read, or not understood. Their files stay, since an undo of one may still have to be ended. */
  public get unreadIds(): readonly string[] {
    return [...this.unread.keys()];
  }

  /** Whether one of those may be newer than a command that started then. An entry is written when its command ends. */
  public mayHoldNewer(startedAt: string): boolean {
    return [...this.unread.values()].some(t => Object.isNull(t) || t >= startedAt);
  }

  /** The one rule for what may be shown and undone: the command ended in the current period, and isn't too old. */
  public isValid(record: JournalRecord): boolean {
    this.advance();
    return (Object.isNull(record.period) ? this.takesOlder : record.period === this.period) && !this.isTooOld(record);
  }

  /** Puts a command that ends now into the current period. */
  public date(record: JournalRecord): void {
    this.advance();
    // The clock was ahead when it moved, and all that comes until then would be left out.
    if (this.cutoff > new Date().toISOString())
      this.setPeriod(randomUUID(), false);
    record.period = this.period;
  }

  /** From the call on, no command that has ended is valid. When this ends, the disk says so too. */
  public async beginPeriodAsync(): Promise<void> {
    this.setPeriod(randomUUID(), false);
    await this.keepPeriodAsync();
  }

  /**
   * Moves the cutoff up to now by the number of days that counted so far, and only then goes by the one that is set now. So a command that got too old while fewer
   * days were set stays gone. It has to be called at each change of the setting, before anything is waited for.
   */
  public advance(): void {
    if (!Object.isNull(this.countedDays))
      this.moveCutoff(this.countedDays);
    const days: number = this.days();
    if (days === this.countedDays)
      return;
    this.countedDays = days;
    this.moveCutoff(days);
    this.revision++;
  }

  /** Has the disk say which period it is and what counts in it. Where it can't be written, the file goes, so that after a start nothing of before counts. */
  public async keepPeriodAsync(): Promise<void> {
    this.advance();
    // Before it's read, nothing takes the place of what the disk says.
    if (!this.isKnown || this.isWritten)
      return;
    await this.inPeriodTurnAsync(async () => {
      if (this.isWritten || await this.isNothingKeptAsync().catch(() => false))
        return;
      try {
        await this.adoptAsync();
        await this.writePeriodAsync(this.folder);
      }
      catch {
        if (!this.isWritten)
          await this.removePeriodAsync();
      }
    });
  }

  /** Writes how far the cutoff is by now, for a clock that is set back later. What the disk had stays right when it can't be written. */
  public async refreshPeriodAsync(): Promise<void> {
    await this.keepPeriodAsync();
    await this.inPeriodTurnAsync(async () => {
      if (this.isWritten && this.cutoff > this.writtenCutoff)
        await this.savePeriodAsync(this.folder).catch(() => undefined);
    });
  }

  /** Every command still there, the newest first. Files that no entry names are removed. */
  public async openAsync(): Promise<readonly JournalRecord[]> {
    const isEmpty: boolean = await this.isNothingKeptAsync();
    if (!isEmpty)
      await this.prepareAsync();
    await this.readPeriodAsync();
    // What replaces a file that couldn't be read holds for the next start too. It's tried again later when that fails now. An empty history knows its period from
    // here on, and gets the file with its first command.
    await this.refreshPeriodAsync().catch(() => undefined);
    if (isEmpty)
      return [];
    const records: JournalRecord[] = [];
    const whole: Set<string> = new Set<string>();
    const unread: Map<string, string | null> = new Map<string, string | null>();
    const names: readonly string[] = await readdir(this.folder);
    for (const name of names) {
      const id: string | undefined = UndoHistory.fileName.exec(name)?.[1];
      if (Object.isUndefined(id) || !name.endsWith(".json"))
        continue;
      const file: string = path.join(this.folder, name);
      try {
        records.push(this.read(id, JSON.parse(await readFile(file, "utf8")) as KeptEntry));
      }
      catch (error: unknown) {
        if (UndoHistory.isGone(error))
          continue;
        unread.set(id, await stat(file).then(t => t.mtime.toISOString(), () => null));
      }
      whole.add(id);
    }
    for (const name of names) {
      const id: string | undefined = /^[0-9a-f-]{36}(?=\.)/u.exec(name)?.[0];
      if (!Object.isUndefined(id) && (!whole.has(id) || !UndoHistory.fileName.test(name)))
        await rm(path.join(this.folder, name), { force: true });
    }
    this.unread = unread;
    return records.sort((x, y) => y.entry.startedAt.localeCompare(x.entry.startedAt));
  }

  /** Copies what the command's files held into a pack of its own and gives the changes as they are there. */
  public async keepChangesAsync(id: string, changes: readonly SnapshotChange[], blobs: SnapshotBlobs): Promise<readonly SnapshotChange[]> {
    if (changes.length === 0)
      return changes;
    await this.prepareAsync();
    try {
      const copies: ReadonlyMap<SnapshotBlob, SnapshotBlob> = await blobs.copyToAsync(JournalRecord.blobsOf(changes), this.packOf(id));
      const move: (side: BaselineEntry | null) => BaselineEntry | null = side => Object.isNull(side) ? null
        : new BaselineEntry(side.fingerprint, copies.get(side.blob) ?? side.blob, side.keptAtNs);
      return changes.map(t => new SnapshotChange(t.path, move(t.before), move(t.after)));
    }
    catch (error: unknown) {
      await this.removeFilesAsync(id);
      throw error;
    }
  }

  /** Writes the entry as it is when its turn comes, so the newest state is the one that stays. */
  public writeAsync(record: JournalRecord): Promise<void> {
    return this.inTurnAsync(record.entry.id, () => this.writeNowAsync(record));
  }

  public openPackAsync(id: string): Promise<SnapshotBlobs> {
    return SnapshotBlobs.openKeptAsync(this.packOf(id));
  }

  public removeAsync(id: string): Promise<void> {
    return this.inTurnAsync(id, async () => {
      await rm(path.join(this.folder, `${id}.json`), { force: true });
      await this.removeFilesAsync(id);
    });
  }

  private isTooOld({ entry }: JournalRecord): boolean {
    return (entry.endedAt ?? entry.startedAt) < this.cutoff;
  }

  /**
   * The commands to forget, given the newest first: those over the size and those too old. Without a limit the person set, the newest one with files of its own
   * stays however large they are, as long as the disk has that much room left: they take little or none.
   */
  public async excessOfAsync(records: readonly JournalRecord[]): Promise<readonly JournalRecord[]> {
    const used: number = records.reduce((sum, t) => sum + t.bytes, 0);
    const chosen: number | null = this.limit();
    const free: number = await this.freeAsync();
    const limit: number = chosen ?? UndoHistory.automaticOf(free, used);
    const large: JournalRecord | null = Object.isNull(chosen) ? records.find(t => t.ownFileBytes > 0 && t.ownFileBytes <= free) ?? null : null;
    let bytes: number = 0;
    return records.filter(t => {
      bytes += t === large ? t.bytes - t.ownFileBytes : t.bytes;
      return bytes > limit || this.isTooOld(t);
    });
  }

  private inTurnAsync(id: string, work: () => Promise<void>): Promise<void> {
    const turn: Promise<void> = (this.turns.get(id) ?? Promise.resolve()).then(work, work);
    this.turns.set(id, turn);
    const leave: () => void = () => {
      if (this.turns.get(id) === turn)
        this.turns.delete(id);
    };
    void turn.then(leave, leave);
    return turn;
  }

  private setPeriod(id: string, takesOlder: boolean): void {
    this.period = id;
    this.takesOlder = takesOlder;
    this.isKnown = true;
    this.cutoff = String.empty;
    this.revision++;
  }

  private get isWritten(): boolean {
    return this.writtenRevision === this.revision;
  }

  private moveCutoff(days: number): void {
    const cutoff: string = new Date(Date.now() - days * UndoHistory.dayMilliseconds).toISOString();
    if (cutoff > this.cutoff)
      this.cutoff = cutoff;
  }

  private inPeriodTurnAsync(work: () => Promise<void>): Promise<void> {
    const turn: Promise<void> = this.periodTurn.then(work);
    this.periodTurn = turn.catch(() => undefined);
    return turn;
  }

  /** What can't be read or understood is a new period: when in doubt, nothing is undone. */
  private readPeriodAsync(): Promise<void> {
    return this.inPeriodTurnAsync(async () => {
      if (this.isKnown)
        return;
      const text: string = await readFile(path.join(this.folder, UndoHistory.periodName), "utf8").catch(() => String.empty);
      const kept: KeptPeriod | null = UndoHistory.periodIn(text);
      // Undo can have been switched off meanwhile.
      if (this.isKnown)
        return;
      const { cutoff } = this;
      this.setPeriod(kept?.id ?? randomUUID(), kept?.takesOlder === true);
      if (!Object.isNull(kept)) {
        this.cutoff = kept.cutoff;
        this.writtenCutoff = kept.cutoff;
        this.countedDays = kept.days;
        this.writtenRevision = this.revision;
      }
      if (cutoff > this.cutoff)
        this.cutoff = cutoff;
      this.advance();
    });
  }

  private static periodIn(text: string): KeptPeriod | null {
    try {
      const { id, takesOlder, cutoff, days } = Object(JSON.parse(text)) as Readonly<Record<string, unknown>>;
      return Object.isString(id) && UndoHistory.periodId.test(id) && Object.isString(cutoff) && new Date(cutoff).toISOString() === cutoff && Object.isNumber(days)
        ? { id, takesOlder: takesOlder === true, cutoff, days } : null;
    }
    catch {
      return null;
    }
  }

  private async writePeriodAsync(folder: string): Promise<void> {
    if (!this.isWritten)
      await this.savePeriodAsync(folder);
  }

  private async savePeriodAsync(folder: string): Promise<void> {
    this.advance();
    const { period, takesOlder, cutoff, revision } = this;
    await this.writeFileAsync(path.join(folder, UndoHistory.periodName), JSON.stringify({ id: period, takesOlder, cutoff, days: this.countedDays! } satisfies KeptPeriod));
    this.writtenRevision = revision;
    this.writtenCutoff = cutoff;
  }

  /** So that a name that was given or taken stays so after a power cut. Windows has no such call for a folder, nor do some disks; any other failure counts. */
  private static async flushFolderAsync(folder: string): Promise<void> {
    if (process.platform === UndoHistory.windowsPlatform)
      return;
    const handle: FileHandle = await open(folder, "r");
    try {
      await handle.sync();
    }
    catch (error: unknown) {
      if (!(error instanceof Error && "code" in error && UndoHistory.noFlushCodes.has(error.code)))
        throw error;
    }
    finally {
      await handle.close();
    }
  }

  /**
   * Gives the folder of an earlier version, with a first period in it, the new name. That works once, since the old name is gone then. When it's cut off before,
   * the next start does it again.
   */
  private async adoptAsync(): Promise<void> {
    if (Object.isNull(this.earlier) || !await this.hasEarlierAsync() || !await UndoHistory.isMissingAsync(this.folder))
      return;
    // Once undo was switched off, its commands aren't taken over any more.
    if (!this.isKnown && !existsSync(path.join(this.earlier, UndoHistory.periodName))) {
      this.takesOlder = !existsSync(path.join(this.earlier, UndoHistory.clearName));
      await this.writePeriodAsync(this.earlier);
    }
    else if (this.isKnown)
      await this.writePeriodAsync(this.earlier);
    await this.renameEarlierAsync(this.earlier);
    await rm(path.join(this.folder, UndoHistory.clearName), { force: true });
  }

  /** Without the file nothing of before is valid either, and to remove it takes no room. */
  private async removePeriodAsync(): Promise<void> {
    this.writtenRevision = null;
    // The name first: under the earlier one, a folder without the file would be taken over.
    if (!Object.isNull(this.earlier) && await this.hasEarlierAsync() && await UndoHistory.isMissingAsync(this.folder))
      await this.renameEarlierAsync(this.earlier);
    await rm(path.join(this.folder, UndoHistory.periodName), { force: true });
    await UndoHistory.flushFolderAsync(this.folder);
  }

  private async renameEarlierAsync(earlier: string): Promise<void> {
    await rename(earlier, this.folder);
    await UndoHistory.flushFolderAsync(path.dirname(this.folder));
  }

  private async isNothingKeptAsync(): Promise<boolean> {
    return await UndoHistory.isMissingAsync(this.folder) && !await this.hasEarlierAsync();
  }

  private async hasEarlierAsync(): Promise<boolean> {
    return !Object.isNull(this.earlier) && !await UndoHistory.isMissingAsync(this.earlier);
  }

  /** Only a folder that is really gone means that it holds nothing. One that can't be looked at throws. */
  private static async isMissingAsync(folder: string): Promise<boolean> {
    return Object.isNull(await stat(folder).catch((error: unknown) => UndoHistory.isGone(error) ? null : Promise.reject(error)));
  }

  /** Nothing is written of a command before the disk names its period, or a restart would take it for one of another. */
  private async writeNowAsync(record: JournalRecord): Promise<void> {
    await this.prepareAsync();
    await this.inPeriodTurnAsync(() => this.writePeriodAsync(this.folder));
    await this.writeFileAsync(path.join(this.folder, `${record.entry.id}.json`), JSON.stringify(UndoHistory.toKept(record)));
  }

  /** The file is there with the whole text or as it was. */
  private async writeFileAsync(file: string, text: string): Promise<void> {
    const beside: string = `${file}.new`;
    try {
      const handle = await open(beside, "w", UndoHistory.fileMode);
      try {
        await handle.writeFile(text);
        await handle.sync();
      }
      finally {
        await handle.close();
      }
      await rename(beside, file);
      await UndoHistory.flushFolderAsync(path.dirname(file));
    }
    catch (error: unknown) {
      await rm(beside, { force: true });
      throw error;
    }
  }

  private static isGone(error: unknown): boolean {
    return error instanceof Error && "code" in error && error.code === "ENOENT";
  }

  private freeAsync(): Promise<number> {
    return statfs(this.folder).then(t => t.bavail * t.bsize, () => Number.POSITIVE_INFINITY);
  }

  private static automaticOf(free: number, used: number): number {
    return Math.min(UndoHistory.maximumBytes, (free + used) * UndoHistory.freeShare);
  }

  private async prepareAsync(): Promise<void> {
    if (existsSync(this.folder) && !Object.isNull(this.prepared))
      return this.prepared;
    const prepared: Promise<void> = this.inPeriodTurnAsync(() => this.adoptAsync()).then(() => this.makeFolderAsync());
    this.prepared = prepared;
    try {
      await prepared;
    }
    catch (error: unknown) {
      if (this.prepared === prepared)
        this.prepared = null;
      throw error;
    }
  }

  /** The pack and the files of its own, but not the entry. */
  private async removeFilesAsync(id: string): Promise<void> {
    for (const name of await readdir(this.folder).catch((): string[] => []))
      if (name.startsWith(`${id}.`) && !name.endsWith(".json"))
        await rm(path.join(this.folder, name), { force: true });
  }

  private packOf(id: string): string {
    return path.join(this.folder, `${id}.pack`);
  }

  private static toKept(record: JournalRecord): KeptEntry {
    const { entry, omissions } = record;
    const toSide: (side: BaselineEntry | null) => KeptSide | null = side => Object.isNull(side) ? null : {
      size: side.fingerprint.size.toString(), modifiedNs: side.fingerprint.modifiedNs.toString(), fileId: side.fingerprint.fileId.toString(),
      permissions: side.fingerprint.permissions, keptAtNs: side.keptAtNs.toString(), offset: side.blob.offset, length: side.blob.length,
      ...Object.isNull(side.blob.file) ? {} : { file: path.basename(side.blob.file) }
    };
    const { place } = record;
    return {
      ...Object.isNull(place) ? {} : { place: { realPath: place.realPath, fileId: place.fileId.toString(), madeNs: place.madeNs.toString(), isOnHomeDisk: place.isOnHomeDisk } },
      version: JournalRecord.blobsOf(record.changes).some(t => !Object.isNull(t.file)) ? UndoHistory.versionWithFiles : UndoHistory.version, kind: entry.kind, ...Object.isNull(record.period) ? {} : { period: record.period },
      label: record.isHidden ? String.empty : entry.label, folder: record.folder, startedAt: entry.startedAt, endedAt: entry.endedAt ?? entry.startedAt,
      state: entry.state, reasons: entry.reasons, source: entry.source, isUndoing: record.isUndoing || record.hasLeftover,
      paths: entry.changes.map(t => ({ path: t.path, change: t.change })),
      changes: record.changes.map(t => ({ path: t.path, before: toSide(t.before), after: toSide(t.after) })),
      tooLarge: omissions.tooLargeChanges.map(t => ({ path: t.path, change: t.change })), unreadable: omissions.unreadablePaths, links: omissions.linkPaths
    };
  }

  private read(id: string, kept: KeptEntry): JournalRecord {
    if (![UndoHistory.version, UndoHistory.versionWithFiles].includes(kept.version) || !path.isAbsolute(kept.folder) || kept.changes.some(t => !UndoHistory.isInside(t.path)))
      throw new RangeError("The entry isn't one of this version.");
    const toFile: (name: string | undefined) => string | null = name => {
      if (Object.isUndefined(name))
        return null;
      if (UndoHistory.fileName.exec(name)?.[1] !== id)
        throw new RangeError("The file isn't one of this entry.");
      return path.join(this.folder, name);
    };
    const toSide: (side: KeptSide | null) => BaselineEntry | null = side => Object.isNull(side) ? null
      : new BaselineEntry(new FileFingerprint(BigInt(side.size), BigInt(side.modifiedNs), BigInt(side.fileId), side.permissions),
        new SnapshotBlob(side.offset, side.length, toFile(side.file)), BigInt(side.keptAtNs));
    const toPaths: (paths: readonly KeptPath[]) => readonly ChangedPath[] = paths => paths.map(t => new ChangedPath(t.path, t.change));
    const record: JournalRecord = new JournalRecord(kept.folder, null, new JournalEntry(id, kept.kind, kept.label, [kept.folder], kept.startedAt, kept.endedAt,
      kept.state, kept.reasons, toPaths(kept.paths), kept.source));
    record.changes = kept.changes.map(t => new SnapshotChange(t.path, toSide(t.before), toSide(t.after)));
    record.omissions = new SnapshotOmissions(toPaths(kept.tooLarge), kept.unreadable, kept.links);
    record.isUndoing = kept.isUndoing;
    record.period = kept.period ?? null;
    if (!Object.isUndefined(kept.place))
      record.place = new FolderPlace(kept.place.realPath, BigInt(kept.place.fileId), BigInt(kept.place.madeNs), kept.place.isOnHomeDisk);
    return record;
  }

  private static isInside(relativePath: string): boolean {
    return !path.isAbsolute(relativePath) && relativePath !== String.empty && !relativePath.split(/[\\/]/u).includes("..");
  }
}
