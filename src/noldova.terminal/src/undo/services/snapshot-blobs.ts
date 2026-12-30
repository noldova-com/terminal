/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { BigIntStats } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { chmod, copyFile, lstat, mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";

import { BaselineEntry } from "../models/baseline-entry.ts";
import { BlobRun } from "../models/blob-run.ts";
import { FileFingerprint } from "../models/file-fingerprint.ts";
import { SnapshotBlob } from "../models/snapshot-blob.ts";
import { SnapshotSpace } from "../models/snapshot-space.ts";
import { FileCloner } from "./file-cloner.ts";

export class SnapshotBlobs {
  private static readonly chunkBytes: number = 1024 * 1024;
  private static readonly folderMode: number = 0o700;
  private static readonly fileMode: number = 0o600;
  private static readonly ownerWrite: number = 0o200;
  private static readonly permissionBits: number = 0o777;
  public static readonly restoringPrefix: string = ".noldova-undo-";
  private static readonly packExtension: string = ".pack";
  private static readonly fileExtension: string = ".file";
  private static readonly clonesAtOnce: number = 500;
  private static readonly cloneConcurrency: number = 2;
  public static readonly maximumPackedBytes: bigint = 64n * 1024n * 1024n;

  private readonly root: string;
  private readonly maximumBytes: number;
  private readonly space: SnapshotSpace;
  private readonly prefix: string;
  private readonly packedBytes: bigint;
  private readonly cloner: FileCloner;
  /** Whether a file that has no place in the pack can get a file of its own here, which takes no space. */
  public readonly canClone: boolean;
  private readonly clones: Set<string> = new Set<string>();
  private nextClone: number = 1;
  private nextPack: number = 1;
  private packPath: string;
  private pack: FileHandle;
  private end: number = 0;
  private isRefusing: boolean = false;

  private constructor(root: string, maximumBytes: number, space: SnapshotSpace, prefix: string, packPath: string, pack: FileHandle,
    cloner: FileCloner, canClone: boolean, packedBytes: bigint) {
    this.root = root;
    this.maximumBytes = maximumBytes;
    this.space = space;
    this.prefix = prefix;
    this.packPath = packPath;
    this.pack = pack;
    this.cloner = cloner;
    this.canClone = canClone;
    this.packedBytes = packedBytes;
  }

  public get size(): number {
    return this.end;
  }

  public get isFull(): boolean {
    return this.isRefusing;
  }

  public static async openAsync(root: string, maximumBytes: number = Number.MAX_SAFE_INTEGER,
    space: SnapshotSpace = new SnapshotSpace(Number.MAX_SAFE_INTEGER), clonesFrom: string | null = null, packedBytes: bigint = SnapshotBlobs.maximumPackedBytes,
    cloner: FileCloner = new FileCloner()): Promise<SnapshotBlobs> {
    await mkdir(root, { recursive: true, mode: SnapshotBlobs.folderMode });
    const prefix: string = `${process.pid.toString(36)}-${randomUUID()}`;
    const packPath: string = path.join(root, `${prefix}-0${SnapshotBlobs.packExtension}`);
    return new SnapshotBlobs(root, maximumBytes, space, prefix, packPath, await open(packPath, "w+", SnapshotBlobs.fileMode), cloner,
      !Object.isNull(clonesFrom) && await cloner.canCloneAsync(clonesFrom, root), packedBytes);
  }

  /** Opens what {@link copyToAsync} wrote, only to read it. */
  public static async openKeptAsync(packPath: string): Promise<SnapshotBlobs> {
    return new SnapshotBlobs(path.dirname(packPath), 0, new SnapshotSpace(0), String.empty, packPath, await open(packPath, "r"), new FileCloner(), false,
      SnapshotBlobs.maximumPackedBytes);
  }

  /** Copies blobs into a pack of their own, safe on the disk when this ends, and gives for each the one there. */
  public async copyToAsync(blobs: readonly SnapshotBlob[], packPath: string): Promise<ReadonlyMap<SnapshotBlob, SnapshotBlob>> {
    const copies: Map<SnapshotBlob, SnapshotBlob> = new Map<SnapshotBlob, SnapshotBlob>();
    const pack: FileHandle = await open(packPath, "w", SnapshotBlobs.fileMode);
    try {
      let end: number = 0;
      for (const blob of new Set<SnapshotBlob>(blobs)) {
        if (!Object.isNull(blob.file)) {
          const file: string = `${packPath.slice(0, -SnapshotBlobs.packExtension.length)}.${copies.size}${SnapshotBlobs.fileExtension}`;
          await this.cloner.copyAsync(blob.file, file);
          copies.set(blob, new SnapshotBlob(0, blob.length, file));
          continue;
        }
        await SnapshotBlobs.copyAsync(this.pack, blob.offset, pack, end, blob.length);
        copies.set(blob, new SnapshotBlob(end, blob.length));
        end += blob.length;
      }
      await pack.sync();
    }
    finally {
      await pack.close();
    }
    return copies;
  }

  /**
   * `isMeantAsync` gets what was opened and tells whether it's the file that is meant: a link can have come to its path or above it. Nothing is copied before it
   * says so, and nothing kept when it no longer does at the end.
   */
  public async keepAsync(source: string, isMeantAsync: (opened: BigIntStats) => Promise<boolean>): Promise<BaselineEntry | null> {
    let file: FileHandle;
    try {
      file = await open(source, "r");
    }
    catch {
      return null;
    }
    try {
      const keptAtNs: bigint = BaselineEntry.nowNs();
      const opened: BigIntStats = await file.stat({ bigint: true });
      if (!opened.isFile() || !await isMeantAsync(opened))
        return null;
      const before: FileFingerprint = FileFingerprint.fromStats(opened);
      if (before.size > this.packedBytes || this.end + Number(before.size) > this.maximumBytes || !this.space.tryTake(Number(before.size))) {
        if (this.canClone)
          return await this.cloneAsync(source, before, keptAtNs);
        this.isRefusing = true;
        return null;
      }
      const blob: SnapshotBlob = new SnapshotBlob(this.end, Number(before.size));
      this.end += blob.length;
      await SnapshotBlobs.copyAsync(file, 0, this.pack, blob.offset, blob.length);
      return before.equals(FileFingerprint.fromStats(await file.stat({ bigint: true }))) && await isMeantAsync(opened) ? new BaselineEntry(before, blob, keptAtNs) : null;
    }
    catch {
      return null;
    }
    finally {
      await file.close();
    }
  }

  /** Clones the files that are still as their fingerprints say. `adopt` gets each one and tells whether it's still wanted. */
  public async cloneAllAsync(files: ReadonlyMap<string, FileFingerprint>, adopt: (source: string, entry: BaselineEntry) => boolean, stop: AbortSignal): Promise<void> {
    const queue: IterableIterator<readonly string[]> = this.batchesOf(files).values();
    await Promise.all(Array.from({ length: SnapshotBlobs.cloneConcurrency }, async () => {
      for (const sources of queue) {
        if (stop.aborted)
          return;
        const folder: string = path.join(this.root, `${this.prefix}-${this.nextClone++}`);
        await mkdir(folder, { mode: SnapshotBlobs.folderMode });
        const keptAtNs: bigint = BaselineEntry.nowNs();
        await this.cloner.cloneIntoAsync(new Map<string, FileFingerprint>(sources.map(t => [t, files.get(t)!] as const)), folder);
        for (const source of sources) {
          const fingerprint: FileFingerprint = files.get(source)!;
          const file: string = path.join(folder, this.cloner.nameOf(source, fingerprint));
          const isWhole: boolean = await this.isCloneOfAsync(file, source, fingerprint);
          if (isWhole && !stop.aborted && adopt(source, new BaselineEntry(fingerprint, new SnapshotBlob(0, Number(fingerprint.size), file), keptAtNs)))
            this.clones.add(file);
          else
            await rm(file, { force: true });
        }
      }
    }));
  }

  /** Removes the files of their own that nothing needs any more. */
  public async pruneAsync(live: Iterable<SnapshotBlob>): Promise<void> {
    const needed: ReadonlySet<string | null> = new Set<string | null>([...live].map(t => t.file));
    const gone: readonly string[] = [...this.clones].filter(t => !needed.has(t));
    for (const file of gone) {
      this.clones.delete(file);
      await rm(file, { force: true });
    }
  }

  /** Keeps bytes that were read elsewhere; null when there's no room for them. */
  public async keepBytesAsync(bytes: Buffer): Promise<SnapshotBlob | null> {
    if (this.end + bytes.length > this.maximumBytes || !this.space.tryTake(bytes.length)) {
      if (this.canClone)
        return await this.writeOwnAsync(bytes);
      this.isRefusing = true;
      return null;
    }
    const blob: SnapshotBlob = new SnapshotBlob(this.end, bytes.length);
    this.end += bytes.length;
    try {
      let written: number = 0;
      while (written < bytes.length)
        written += (await this.pack.write(bytes, written, bytes.length - written, blob.offset + written)).bytesWritten;
      return blob;
    }
    catch {
      return null;
    }
  }

  public async restoreAsync(blob: SnapshotBlob, target: string, permissions: number): Promise<void> {
    await mkdir(path.dirname(target), { recursive: true });
    const restoring: string = path.join(path.dirname(target), `${SnapshotBlobs.restoringPrefix}${randomUUID()}`);
    try {
      await this.writeBesideAsync(blob, target, restoring, permissions);
      await SnapshotBlobs.replaceAsync(restoring, target);
    }
    catch (error: unknown) {
      await rm(restoring, { force: true });
      throw error;
    }
  }

  /** Writes what a file is to hold into a new one beside it, with what else the file has now, such as its tags. */
  public async writeBesideAsync(blob: SnapshotBlob, target: string, beside: string, permissions: number): Promise<void> {
    if (!Object.isNull(blob.file)) {
      await this.cloner.copyAsync(blob.file, beside);
      if ((await lstat(beside)).size !== blob.length)
        throw new RangeError(`The kept file doesn't have its ${blob.length} bytes.`);
      await chmod(beside, permissions);
      return;
    }
    if (await lstat(target).then(() => true, () => false)) {
      await copyFile(target, beside);
      await chmod(beside, SnapshotBlobs.fileMode);
    }
    const file: FileHandle = await open(beside, "w", SnapshotBlobs.fileMode);
    try {
      await SnapshotBlobs.copyAsync(this.pack, blob.offset, file, 0, blob.length);
      await file.sync();
    }
    finally {
      await file.close();
    }
    await chmod(beside, permissions);
  }

  /** Windows replaces no read-only file, so there the file is made writable first, and read-only again when it still can't be replaced. */
  public static async replaceAsync(source: string, target: string): Promise<void> {
    try {
      await rename(source, target);
    }
    catch (error: unknown) {
      const permissions: number | null = await lstat(target).then(t => t.mode & SnapshotBlobs.permissionBits, () => null);
      if (Object.isNull(permissions) || (permissions & SnapshotBlobs.ownerWrite) !== 0)
        throw error;
      await chmod(target, permissions | SnapshotBlobs.ownerWrite);
      try {
        await rename(source, target);
      }
      catch (refusal: unknown) {
        await chmod(target, permissions);
        throw refusal;
      }
    }
  }

  public async readAsync(blob: SnapshotBlob): Promise<Buffer> {
    const buffer: Buffer = Buffer.alloc(blob.length);
    return await this.withSourceAsync(blob, async t => buffer.subarray(0, (await t.read(buffer, 0, blob.length, blob.offset)).bytesRead));
  }

  public async holdsAsync(blob: SnapshotBlob, source: string): Promise<boolean> {
    let file: FileHandle;
    try {
      file = await open(source, "r");
    }
    catch {
      return false;
    }
    try {
      return (await file.stat()).size === blob.length && await this.withSourceAsync(blob, t => SnapshotBlobs.isSameAsync(file, t, blob));
    }
    catch {
      return false;
    }
    finally {
      await file.close();
    }
  }

  public liveBytesOf(live: Iterable<SnapshotBlob>): number {
    let bytes: number = 0;
    for (const blob of new Set<SnapshotBlob>([...live].filter(t => Object.isNull(t.file))))
      bytes += blob.length;
    return bytes;
  }

  public async compactAsync(live: Iterable<SnapshotBlob>): Promise<boolean> {
    const needed: readonly SnapshotBlob[] = [...new Set<SnapshotBlob>(live)];
    await this.pruneAsync(needed);
    const kept: readonly SnapshotBlob[] = needed.filter(t => Object.isNull(t.file)).sort((x, y) => x.offset - y.offset);
    const packPath: string = path.join(this.root, `${this.prefix}-${(this.nextPack++).toString(36)}${SnapshotBlobs.packExtension}`);
    const moves: Map<SnapshotBlob, number> = new Map<SnapshotBlob, number>();
    let end: number = 0;
    let pack: FileHandle;
    try {
      pack = await open(packPath, "w+", SnapshotBlobs.fileMode);
    }
    catch {
      return false;
    }
    try {
      for (const run of SnapshotBlobs.runsOf(kept)) {
        let length: number = 0;
        for (const blob of run.blobs) {
          moves.set(blob, end + blob.offset - run.start);
          length = blob.offset - run.start + blob.length;
        }
        await SnapshotBlobs.copyAsync(this.pack, run.start, pack, end, length);
        end += length;
      }
    }
    catch {
      await pack.close();
      await rm(packPath, { force: true });
      return false;
    }
    await this.pack.close();
    await rm(this.packPath, { force: true });
    for (const [blob, offset] of moves)
      blob.relocate(offset);
    this.pack = pack;
    this.packPath = packPath;
    this.space.give(this.end - end);
    this.end = end;
    this.isRefusing = false;
    return true;
  }

  public async closeAsync(): Promise<void> {
    await this.pack.close();
  }

  public async removeAsync(): Promise<void> {
    await this.pruneAsync([]);
    await rm(this.packPath, { force: true });
    this.space.give(this.end);
    this.end = 0;
  }

  private async writeOwnAsync(bytes: Buffer): Promise<SnapshotBlob | null> {
    const file: string = path.join(this.root, `${this.prefix}-${this.nextClone++}${SnapshotBlobs.fileExtension}`);
    try {
      await writeFile(file, bytes, { mode: SnapshotBlobs.fileMode });
      this.clones.add(file);
      return new SnapshotBlob(0, bytes.length, file);
    }
    catch {
      await rm(file, { force: true });
      return null;
    }
  }

  private async cloneAsync(source: string, fingerprint: FileFingerprint, keptAtNs: bigint): Promise<BaselineEntry | null> {
    const file: string = path.join(this.root, `${this.prefix}-${this.nextClone++}${SnapshotBlobs.fileExtension}`);
    try {
      await this.cloner.copyOnlyAsync(source, fingerprint, file);
      if (await this.isCloneOfAsync(file, source, fingerprint)) {
        this.clones.add(file);
        return new BaselineEntry(fingerprint, new SnapshotBlob(0, Number(fingerprint.size), file), keptAtNs);
      }
    }
    catch {
      // Removed below.
    }
    await rm(file, { force: true });
    return null;
  }

  /** The source is looked at after the clone was made, so when it's still as it was, so is the clone. */
  private async isCloneOfAsync(file: string, source: string, fingerprint: FileFingerprint): Promise<boolean> {
    try {
      return await this.cloner.isOfAsync(file, fingerprint) && FileFingerprint.fromStats(await lstat(source, { bigint: true })).isSameFile(fingerprint);
    }
    catch {
      return false;
    }
  }

  /** Groups files so that no name comes twice in one group, whatever its case, since each group goes into one folder. */
  private batchesOf(files: ReadonlyMap<string, FileFingerprint>): readonly (readonly string[])[] {
    const seen: Map<string, number> = new Map<string, number>();
    const groups: string[][] = [];
    for (const [source, fingerprint] of files) {
      const name: string = this.cloner.nameOf(source, fingerprint).normalize("NFC").toLowerCase();
      const count: number = seen.get(name) ?? 0;
      seen.set(name, count + 1);
      (groups[count] ??= []).push(source);
    }
    return groups.flatMap(group => Array.from({ length: Math.ceil(group.length / SnapshotBlobs.clonesAtOnce) },
      (_, t) => group.slice(t * SnapshotBlobs.clonesAtOnce, (t + 1) * SnapshotBlobs.clonesAtOnce)));
  }

  private async withSourceAsync<T>(blob: SnapshotBlob, work: (source: FileHandle) => Promise<T>): Promise<T> {
    if (Object.isNull(blob.file))
      return await work(this.pack);
    const source: FileHandle = await open(blob.file, "r");
    try {
      return await work(source);
    }
    finally {
      await source.close();
    }
  }

  private static async isSameAsync(file: FileHandle, kept: FileHandle, blob: SnapshotBlob): Promise<boolean> {
    const size: number = Math.min(SnapshotBlobs.chunkBytes, blob.length);
    const [one, other] = [Buffer.allocUnsafe(size), Buffer.allocUnsafe(size)];
    for (let position = 0; position < blob.length;) {
      const length: number = Math.min(size, blob.length - position);
      const [first, second] = await Promise.all([file.read(one, 0, length, position), kept.read(other, 0, length, blob.offset + position)]);
      if (first.bytesRead !== length || second.bytesRead !== length || !one.subarray(0, length).equals(other.subarray(0, length)))
        return false;
      position += length;
    }
    return true;
  }

  private static runsOf(blobs: readonly SnapshotBlob[]): readonly BlobRun[] {
    const runs: BlobRun[] = [];
    let run: BlobRun = new BlobRun(Number.NaN);
    let runEnd: number = Number.NaN;
    for (const blob of blobs) {
      if (blob.offset !== runEnd) {
        run = new BlobRun(blob.offset);
        runs.push(run);
      }
      run.blobs.push(blob);
      runEnd = blob.offset + blob.length;
    }
    return runs;
  }

  private static async copyAsync(from: FileHandle, fromOffset: number, to: FileHandle, toOffset: number, length: number): Promise<void> {
    const buffer: Buffer = Buffer.allocUnsafe(Math.min(SnapshotBlobs.chunkBytes, length));
    let copied: number = 0;
    while (copied < length) {
      const { bytesRead } = await from.read(buffer, 0, Math.min(buffer.length, length - copied), fromOffset + copied);
      if (bytesRead === 0)
        throw new RangeError(`The file ended after ${copied} of ${length} bytes.`);
      await to.write(buffer, 0, bytesRead, toOffset + copied);
      copied += bytesRead;
    }
  }
}
