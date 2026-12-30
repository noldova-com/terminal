/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { BigIntStats } from "node:fs";
import { chmod, link, lstat, mkdir, readlink, realpath, rename, rm, rmdir, stat, symlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";

import type { BaselineEntry } from "../models/baseline-entry.ts";
import { FileFingerprint } from "../models/file-fingerprint.ts";
import { FolderPlace } from "../models/folder-place.ts";
import type { SnapshotChange } from "../models/snapshot-change.ts";
import { UndoOutcome } from "../models/undo-outcome.ts";
import { UndoStep } from "../models/undo-step.ts";
import type { RemovedFiles } from "./removed-files.ts";
import { SnapshotBlobs } from "./snapshot-blobs.ts";

/**
 * Puts back what one command changed, all of it or nothing. Every new content is written beside its file first, where a full disk still harms nothing. Then each
 * file is moved aside and the new one takes the name only while nobody else has it, and what was moved aside is compared with what the command left: so what
 * another program saved meanwhile is never written over, and goes back. Where the disk can't do that, nothing is touched. A file that already holds what it held before the command is left as it is, so an undo
 * that was cut off can be started again.
 */
export class SnapshotUndo {
  private static readonly separator: string = "/";
  private static readonly backName: string = "now-";
  private static readonly idLength: number = 8;
  private static readonly keptPrefix: string = "kept-by-undo-";
  /** A name may have 255 bytes; the rest is for the prefix and a number. */
  private static readonly keptNameBytes: number = 200;
  private static readonly goneCodes: ReadonlySet<unknown> = new Set<unknown>(["ENOENT", "ENOTDIR"]);
  private static readonly ownerWrite: number = 0o200;
  private static readonly permissionBits: number = 0o7777;

  private readonly folder: string;
  private readonly blobs: SnapshotBlobs;
  private readonly removed: RemovedFiles;
  private readonly id: string;
  private place: FolderPlace | null;
  private readonly mayBegin: () => boolean;
  private hasMoved: boolean = false;
  private readonly kept: string[] = [];

  /**
   * The files it writes beside others are named after `id`, so that {@link cleanAsync} knows them later. `place` is the folder the command ran in: nothing is
   * written into another one that has its path now. Without it, that is the folder there when the undo starts. `mayBegin` is asked
   * right before the first of the person's files is changed; from then on the undo ends.
   */
  public constructor(folder: string, blobs: SnapshotBlobs, removed: RemovedFiles, id: string = randomUUID(), place: FolderPlace | null = null,
    mayBegin: () => boolean = () => true) {
    this.folder = folder;
    this.id = id;
    this.blobs = blobs;
    this.removed = removed;
    this.place = place;
    this.mayBegin = mayBegin;
  }

  public async undoAsync(changes: readonly SnapshotChange[]): Promise<UndoOutcome> {
    this.place ??= await FolderPlace.readAsync(this.folder);
    const stale: string[] = [];
    const steps: UndoStep[] = [];
    for (const [index, change] of changes.entries())
      try {
        if (await this.isAsAsync(change.path, change.after))
          steps.push(this.stepOf(change, index));
        else if (!await this.isAsAsync(change.path, change.before))
          stale.push(change.path);
      }
      catch {
        return new UndoOutcome(false, [], [change.path]);
      }
    if (stale.length > 0)
      return new UndoOutcome(false, stale, []);
    if (!this.mayBegin())
      return new UndoOutcome(false, [], []);
    const group: string = this.removed.groupOf(this.id);
    for (const step of steps) {
      try {
        await this.prepareAsync(step, group);
      }
      catch {
        return await this.goBackAsync(steps, [], [step.change.path]);
      }
    }
    for (const step of steps) {
      try {
        // Another program may have saved the file since the look above.
        if (!await this.isAsAsync(step.change.path, step.change.after) || !await this.applyAsync(step))
          return await this.goBackAsync(steps, [step.change.path], []);
      }
      catch {
        return await this.goBackAsync(steps, [], [step.change.path]);
      }
    }
    // A program that had a file open can still have written into it after it was moved aside.
    const written: UndoOutcome | null = await this.goBackIfWrittenAsync(steps, steps);
    if (!Object.isNull(written))
      return written;
    const created: readonly UndoStep[] = steps.filter(t => Object.isNull(t.change.before));
    for (const step of created) {
      try {
        await this.requireInFolderAsync(step);
        if (!await SnapshotUndo.isStillAsSeenAsync(step))
          return await this.goBackAsync(steps, [step.change.path], []);
        this.begin();
        await this.removed.takeAsync(group, step.change.path, step.aside);
        step.displaced = step.stored!;
        // The move itself counts as a change of the file, so its bytes are compared once more.
        step.seen = await this.lookAtAsync(step.displaced, step.change.after!);
        if (Object.isNull(step.seen))
          return await this.goBackAsync(steps, [step.change.path], []);
      }
      catch {
        return await this.goBackAsync(steps, [], [step.change.path]);
      }
    }
    // One could be written into while the others were moved.
    const late: UndoOutcome | null = await this.goBackIfWrittenAsync(steps, created);
    if (!Object.isNull(late))
      return late;
    try {
      if (created.length > 0)
        await this.removed.trashAsync(group);
    }
    catch {
      return await this.goBackAsync(steps, [], created.map(t => t.change.path));
    }
    const unfinished: string[] = [];
    for (const step of steps)
      if (!(Object.isNull(step.change.before) || await this.endAsync(step)))
        unfinished.push(step.change.path);
    return new UndoOutcome(true, [], [], unfinished, this.kept);
  }

  /**
   * Removes what an undo that was cut off left beside the files. Where a file is missing, it comes back as it was. In another folder nothing is touched. Gives
   * the files for which something is still left.
   */
  public async cleanAsync(changes: readonly SnapshotChange[]): Promise<readonly string[]> {
    const left: string[] = [];
    for (const [index, change] of changes.entries())
      if (!await this.cleanOneAsync(this.stepOf(change, index)).catch(() => false))
        left.push(change.path);
    return left;
  }

  private async cleanOneAsync(step: UndoStep): Promise<boolean> {
    const { before, after } = step.change;
    await this.requireInFolderAsync(step);
    // It takes room that the names of the others may need.
    await SnapshotUndo.removeAsync(step.beside);
    const isOwnBack: boolean = !Object.isNull(before) && !Object.isNull(await this.lookAtAsync(step.back, before));
    if (!Object.isNull(step.stored) && !Object.isNull(await SnapshotUndo.idOfAsync(step.stored)))
      await SnapshotUndo.comeOutAsync(step);
    if (!isOwnBack)
      await this.returnAsync(step, step.back, before);
    await this.returnAsync(step, step.aside, after);
    if (isOwnBack)
      await this.removeOwnAsync(step, step.back, before!);
    return await SnapshotUndo.isClearAsync(step);
  }

  private stepOf(change: SnapshotChange, index: number): UndoStep {
    const target: string = this.absolutePathOf(change.path);
    const parent: string = path.dirname(target);
    const name: string = SnapshotUndo.shortOf(path.basename(target));
    // Anyone can see these two names, so that a person finds the file even when the app never starts again.
    const moved: string = path.join(parent, `${SnapshotUndo.keptPrefix}${this.id.slice(0, SnapshotUndo.idLength)}-${index}-`);
    return new UndoStep(change, target, path.join(parent, `${SnapshotBlobs.restoringPrefix}${this.id}-${index}`), moved + name, moved + SnapshotUndo.backName + name,
      Object.isNull(change.before) ? this.removed.pathOf(this.removed.groupOf(this.id), change.path) : null);
  }

  /**
   * Writes the new file beside the old one, and fails, before any file is moved, where the disk can't give a file a name only while nobody has it, or where
   * something has the names undo needs, such as what an earlier undo left.
   */
  private async prepareAsync(step: UndoStep, group: string): Promise<void> {
    const { before, after } = step.change;
    await this.requireInFolderAsync(step);
    if (!await SnapshotUndo.isClearAsync(step))
      throw new RangeError("Something has the names undo needs.");
    if (Object.isNull(before)) {
      await this.removed.requireReachAsync(group, step.target);
      if (!Object.isNull(after))
        await SnapshotUndo.keepReadOnlyAsync(step.target, after.fingerprint.permissions);
      return;
    }
    await mkdir(path.dirname(step.target), { recursive: true });
    await this.requireInFolderAsync(step);
    step.hasBegun = true;
    await this.blobs.writeBesideAsync(before.blob, step.target, step.beside, before.fingerprint.permissions);
    step.besideId = await SnapshotUndo.idOfAsync(step.beside);
    await link(step.beside, step.back);
    await rm(step.back);
  }

  /** Gives whether the file was as the command left it and nobody else took its name meanwhile. */
  private async applyAsync(step: UndoStep): Promise<boolean> {
    const { before, after } = step.change;
    if (!Object.isNull(after))
      await this.moveAsync(step, step.aside);
    // The new file goes in before the old one is read, so that a large file isn't missing from its place for long.
    if (!Object.isNull(before)) {
      await this.requireInFolderAsync(step);
      if (!await SnapshotUndo.placeAsync(step.beside, step.target, () => this.begin()))
        return false;
    }
    if (Object.isNull(after))
      return true;
    step.seen = await this.lookAtAsync(step.aside, after);
    return !Object.isNull(step.seen);
  }

  /** Nothing is waited for between this and the first change of a file. */
  private begin(): void {
    if (!this.hasMoved && !this.mayBegin())
      throw new RangeError("The command may not be undone any more.");
    this.hasMoved = true;
  }

  /** Moves the file out of its place. The folder is looked at right before, since what came before can have taken long, and right after. */
  private async moveAsync(step: UndoStep, target: string): Promise<void> {
    await this.requireInFolderAsync(step);
    if (!Object.isNull(await SnapshotUndo.idOfAsync(target)))
      throw new RangeError("Something has the name undo needs.");
    this.begin();
    step.hasBegun = true;
    await rename(step.target, target);
    if (await this.isInFolderAsync(step.change.path)) {
      if (target === step.aside)
        step.displaced = target;
      return;
    }
    // The folder was replaced in just that moment, so this is the other folder's file.
    await SnapshotUndo.placeAsync(target, step.target);
    throw new RangeError("The folder was replaced.");
  }

  /** Puts everything back when one of the files that were moved isn't as it was when it was compared, or can't be looked at. */
  private async goBackIfWrittenAsync(steps: readonly UndoStep[], moved: readonly UndoStep[]): Promise<UndoOutcome | null> {
    const written: string[] = [];
    const unknown: string[] = [];
    for (const step of moved)
      try {
        if (!await SnapshotUndo.isStillAsSeenAsync(step))
          written.push(step.change.path);
      }
      catch {
        unknown.push(step.change.path);
      }
    return written.length + unknown.length > 0 ? await this.goBackAsync(steps, written, unknown) : null;
  }

  /** Puts every file back that was moved. */
  private async goBackAsync(steps: readonly UndoStep[], stalePaths: readonly string[], unwritablePaths: readonly string[]): Promise<UndoOutcome> {
    // The new files go first: on a full disk they take the room that the old ones' names need.
    for (const step of steps)
      if (step.hasBegun && await this.isInFolderAsync(step.change.path))
        await SnapshotUndo.removeAsync(step.beside);
    const unfinished: string[] = [];
    for (const step of [...steps].reverse())
      if (step.hasBegun && !await this.goBackOneAsync(step).catch(() => false))
        unfinished.push(step.change.path);
    return new UndoOutcome(false, stalePaths, unwritablePaths, unfinished.reverse(), this.kept);
  }

  /** What another program saved since keeps the file's name. Gives whether nothing is left beside it. */
  private async goBackOneAsync(step: UndoStep): Promise<boolean> {
    const { before, after } = step.change;
    await this.requireInFolderAsync(step);
    let isOwn: boolean = false;
    if (!Object.isNull(step.besideId) && await SnapshotUndo.idOfAsync(step.target) === step.besideId) {
      await this.moveAsync(step, step.back);
      isOwn = !Object.isNull(before) && !Object.isNull(await this.lookAtAsync(step.back, before));
      if (!isOwn)
        await this.returnAsync(step, step.back, before);
    }
    if (!Object.isNull(step.displaced)) {
      // Out of the store first: beside its place a person sees the file, and the next undo or start finds it.
      if (step.displaced !== step.aside)
        await SnapshotUndo.comeOutAsync(step);
      await this.returnAsync(step, step.aside, after);
    }
    if (isOwn)
      await this.removeOwnAsync(step, step.back, before!);
    return await SnapshotUndo.isClearAsync(step);
  }

  /** Brings a file out of the store to its name beside its place. */
  private static async comeOutAsync(step: UndoStep): Promise<void> {
    if (!Object.isNull(await SnapshotUndo.idOfAsync(step.aside)))
      throw new RangeError("Something has the name undo needs.");
    await rename(step.stored!, step.aside);
    step.displaced = step.aside;
  }

  /** Lets go of the old file once all are done. Gives whether nothing is left beside the new one. */
  private async endAsync(step: UndoStep): Promise<boolean> {
    try {
      await this.requireInFolderAsync(step);
      if (await SnapshotUndo.isStillAsSeenAsync(step))
        await SnapshotUndo.removeAsync(step.aside);
      else
        await this.returnAsync(step, step.aside, step.change.after);
      await SnapshotUndo.removeAsync(step.beside);
      return await SnapshotUndo.isClearAsync(step);
    }
    catch {
      return false;
    }
  }

  /**
   * Gives a file that was moved its name back. When another one has the name by now, the file goes if undo's store holds the same, or else gets a name beside it
   * of its own. A file it can't give a name to stays where it is.
   */
  private async returnAsync(step: UndoStep, file: string, entry: BaselineEntry | null): Promise<void> {
    if (Object.isNull(await SnapshotUndo.idOfAsync(file)))
      return;
    await this.requireInFolderAsync(step);
    if (await SnapshotUndo.placeAsync(file, step.target) || !Object.isNull(entry) && await this.removeOwnAsync(step, file, entry))
      return;
    const name: string = SnapshotUndo.shortOf(path.basename(step.target));
    for (let number: number = 1;; number++) {
      const kept: string = SnapshotUndo.keptPrefix + (number === 1 ? "" : `${number}-`) + name;
      await this.requireInFolderAsync(step);
      if (!await SnapshotUndo.placeAsync(file, path.join(path.dirname(step.target), kept)))
        continue;
      this.kept.push(path.posix.join(path.posix.dirname(step.change.path), kept));
      return;
    }
  }

  /** Removes a file whose content undo's store holds, and only then. Gives whether it did. */
  private async removeOwnAsync(step: UndoStep, file: string, entry: BaselineEntry): Promise<boolean> {
    const seen: BigIntStats | null = await this.lookAtAsync(file, entry);
    await this.requireInFolderAsync(step);
    return !Object.isNull(seen) && await SnapshotUndo.isSameAsync(file, seen) && await SnapshotUndo.removeAsync(file);
  }

  /** The end of a name, which tells most, when it has too many bytes. */
  private static shortOf(name: string): string {
    const signs: string[] = [...name];
    while (Buffer.byteLength(signs.join("")) > SnapshotUndo.keptNameBytes)
      signs.shift();
    return signs.join("");
  }

  private static async isClearAsync(step: UndoStep): Promise<boolean> {
    for (const file of [step.beside, step.aside, step.back, step.stored])
      if (!Object.isNull(file) && !Object.isNull(await SnapshotUndo.idOfAsync(file)))
        return false;
    return true;
  }

  /** Gives the file the name, but only when nothing has it, and tells whether it did. `begin` is called right before the name is given. */
  private static async placeAsync(source: string, target: string, begin: () => void = () => undefined): Promise<boolean> {
    const stats: BigIntStats = await lstat(source, { bigint: true });
    const linked: string | null = stats.isSymbolicLink() ? await readlink(source) : null;
    begin();
    try {
      if (stats.isDirectory()) {
        await SnapshotUndo.placeFolderAsync(source, target);
        return true;
      }
      // A second name for a link would be one for the file it leads to.
      if (!Object.isNull(linked))
        await symlink(linked, target);
      else
        await link(source, target);
    }
    catch (error: unknown) {
      if (!Object.isNull(await SnapshotUndo.idOfAsync(target)))
        return false;
      throw error;
    }
    await SnapshotUndo.removeAsync(source);
    if (stats.isFile())
      await SnapshotUndo.keepReadOnlyAsync(target, Number(stats.mode) & SnapshotUndo.permissionBits);
    return true;
  }

  /** The name is taken with an empty folder, which only works while nobody has it; then the folder goes over that, which only works while it's empty. */
  private static async placeFolderAsync(source: string, target: string): Promise<void> {
    await mkdir(target);
    try {
      await rename(source, target);
    }
    catch {
      // Windows puts no folder over another one, so there the empty one goes first, and nothing that came meanwhile is replaced either.
      await rmdir(target);
      await rename(source, target);
    }
  }

  /** Windows makes a read-only file writable to remove one of its names. */
  private static async keepReadOnlyAsync(file: string, permissions: number): Promise<void> {
    if ((permissions & SnapshotUndo.ownerWrite) === 0)
      await chmod(file, permissions).catch(() => undefined);
  }

  /** The file as it is when it's one with the entry's permissions and bytes; null otherwise. */
  private async lookAtAsync(file: string, entry: BaselineEntry): Promise<BigIntStats | null> {
    const stats: BigIntStats | null = await SnapshotUndo.statsAsync(file);
    return stats?.isFile() === true && FileFingerprint.fromStats(stats).permissions === entry.fingerprint.permissions && await this.blobs.holdsAsync(entry.blob, file) ? stats : null;
  }

  private static async isStillAsSeenAsync(step: UndoStep): Promise<boolean> {
    return Object.isNull(step.displaced) || !Object.isNull(step.seen) && await SnapshotUndo.isSameAsync(step.displaced, step.seen);
  }

  /** A program can give a file its old time back, but not the time the system notes for each change. */
  private static async isSameAsync(file: string, seen: BigIntStats): Promise<boolean> {
    const now: BigIntStats | null = await SnapshotUndo.statsAsync(file);
    return !Object.isNull(now) && now.ino === seen.ino && now.size === seen.size && now.mtimeNs === seen.mtimeNs && now.ctimeNs === seen.ctimeNs;
  }

  /** Whether the path is as the entry says: the same file, or one with the same content and permissions, as another undo leaves it. */
  private async isAsAsync(relativePath: string, entry: BaselineEntry | null): Promise<boolean> {
    if (!await this.isInFolderAsync(relativePath))
      return false;
    const now: BigIntStats | null = await SnapshotUndo.statsAsync(this.absolutePathOf(relativePath));
    if (Object.isNull(entry) || Object.isNull(now))
      return entry === now;
    const fingerprint: FileFingerprint = FileFingerprint.fromStats(now);
    if (!now.isFile() || fingerprint.size !== entry.fingerprint.size || fingerprint.permissions !== entry.fingerprint.permissions)
      return false;
    return (entry.fingerprint.equals(fingerprint) && !entry.isRacy) || await this.blobs.holdsAsync(entry.blob, this.absolutePathOf(relativePath));
  }

  /** Whether the folder is still the one the command ran in, and the path leads to a place in it on the same disk. */
  private async isInFolderAsync(relativePath: string): Promise<boolean> {
    const place: FolderPlace | null = await FolderPlace.readAsync(this.folder);
    if (Object.isNull(place) || !place.equals(this.place))
      return false;
    try {
      let parent: string = path.dirname(this.absolutePathOf(relativePath));
      while (parent !== this.folder && Object.isNull(await SnapshotUndo.statsAsync(parent)))
        parent = path.dirname(parent);
      return await realpath(parent) === path.join(place.realPath, path.relative(this.folder, parent)) && (await stat(parent, { bigint: true })).dev === place.device;
    }
    catch {
      return false;
    }
  }

  private async requireInFolderAsync(step: UndoStep): Promise<void> {
    if (!await this.isInFolderAsync(step.change.path))
      throw new RangeError("The path isn't in the command's folder any more.");
  }

  private absolutePathOf(relativePath: string): string {
    return path.join(this.folder, ...relativePath.split(SnapshotUndo.separator));
  }

  private static async idOfAsync(file: string): Promise<bigint | null> {
    return (await SnapshotUndo.statsAsync(file))?.ino ?? null;
  }

  /** Gives null only when nothing is there: a file that can't be looked at isn't gone. */
  private static async statsAsync(file: string): Promise<BigIntStats | null> {
    try {
      return await lstat(file, { bigint: true });
    }
    catch (error: unknown) {
      if (error instanceof Error && "code" in error && SnapshotUndo.goneCodes.has(error.code))
        return null;
      throw error;
    }
  }

  private static async removeAsync(file: string): Promise<boolean> {
    return await rm(file, { force: true }).then(() => true, () => false);
  }
}
