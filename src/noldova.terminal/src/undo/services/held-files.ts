/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { createHash, type Hash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { lstat, open } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { BaselineEntry } from "../models/baseline-entry.ts";
import { FileFingerprint } from "../models/file-fingerprint.ts";
import { HeldContent } from "../models/held-content.ts";
import type { SnapshotBlob } from "../models/snapshot-blob.ts";
import { GitObjects } from "./git-objects.ts";
import { GitProgram } from "./git-program.ts";
import type { SnapshotBlobs } from "./snapshot-blobs.ts";

/**
 * The files of a folder that found no room in undo's store, but whose very bytes a Git repository holds. They're found by the hash of the file as it is on
 * the disk, so a filter or other line ends never give wrong content. When a command changes such a file, what it held is copied into the store at once: an
 * undo is only promised for what is there.
 */
export class HeldFiles {
  private static readonly marker: string = ".git";
  private static readonly separator: string = "/";
  private static readonly concurrency: number = 2;
  private static readonly chunkBytes: number = 256 * 1024;
  private static readonly nanosecondsPerMillisecond: bigint = 1_000_000n;
  private static readonly settlingMilliseconds: number = 2_100;

  private readonly folder: string;
  private readonly store: string;
  private readonly platform: NodeJS.Platform;
  private readonly known: Map<string, HeldContent> = new Map<string, HeldContent>();
  private held: ReadonlySet<string> = new Set<string>();
  private objects: GitObjects | null = null;
  private reading: Promise<unknown> = Promise.resolve();

  public constructor(folder: string, store: string, platform: NodeJS.Platform) {
    this.folder = folder;
    this.store = store;
    this.platform = platform;
  }

  /** Reads the files and looks for them in Git, while commands already run. */
  public async lookAsync(files: ReadonlyMap<string, FileFingerprint>, stop: AbortSignal): Promise<void> {
    this.held = new Set<string>();
    for (const known of [...this.known.keys()].filter(t => !files.has(t)))
      this.known.delete(known);
    const stores: Map<string, string | null> = new Map<string, string | null>();
    const candidates: string[] = [];
    for (const file of files.keys())
      if (!Object.isNull(await this.storeOfAsync(path.dirname(this.absolutePathOf(file)), stores)))
        candidates.push(file);
    if (candidates.length === 0 || stop.aborted)
      return;
    const program: string | null = Object.isNull(this.objects) ? await GitProgram.findAsync(this.platform, process.env) : null;
    if (!Object.isNull(program))
      this.objects = new GitObjects(this.store, program, this.platform);
    const { objects } = this;
    if (Object.isNull(objects))
      return;
    await this.inTurnAsync(() => objects.openAsync(new Set<string>([...stores.values()].filter(t => !Object.isNull(t)))));
    const queue: IterableIterator<string> = candidates.values();
    await Promise.all(Array.from({ length: HeldFiles.concurrency }, async () => {
      for (const file of queue) {
        if (stop.aborted)
          return;
        await this.nameAsync(file, files.get(file)!, stop);
      }
    }));
    if (!stop.aborted)
      this.held = await objects.findAsync([...new Set<string>([...this.known.values()].map(t => t.objectId))]);
  }

  /** Whether Git has the file as `fingerprint` says it is. */
  public has(relativePath: string, fingerprint: FileFingerprint): boolean {
    const known: HeldContent | undefined = this.known.get(relativePath);
    return !Object.isUndefined(known) && this.held.has(known.objectId) && known.fingerprint.equals(fingerprint);
  }

  /** What the file held when it was as `fingerprint` says, now in the store; null when Git doesn't have it, or no longer. */
  public takeAsync(relativePath: string, fingerprint: FileFingerprint, blobs: SnapshotBlobs): Promise<BaselineEntry | null> {
    return this.inTurnAsync(async () => {
      const known: HeldContent | undefined = this.known.get(relativePath);
      this.known.delete(relativePath);
      if (Object.isUndefined(known) || Object.isNull(this.objects) || !this.held.has(known.objectId) || !known.fingerprint.equals(fingerprint))
        return null;
      const content: Buffer | null = await this.objects.readAsync(known.objectId);
      if (Object.isNull(content) || HeldFiles.hashOf(content.length).update(content).digest("hex") !== known.objectId)
        return null;
      const blob: SnapshotBlob | null = await blobs.keepBytesAsync(content);
      return Object.isNull(blob) ? null : new BaselineEntry(fingerprint, blob, BaselineEntry.nowNs());
    });
  }

  public async closeAsync(): Promise<void> {
    await this.inTurnAsync(async () => this.objects?.closeAsync());
  }

  private inTurnAsync<T>(work: () => Promise<T>): Promise<T> {
    const result: Promise<T> = this.reading.then(work);
    this.reading = Promise.allSettled([result]);
    return result;
  }

  private async nameAsync(relativePath: string, fingerprint: FileFingerprint, stop: AbortSignal): Promise<void> {
    if (this.known.get(relativePath)?.fingerprint.equals(fingerprint) === true)
      return;
    this.known.delete(relativePath);
    // A change right after the reading could leave the file's time as it is, so a file changed just now is read a little later.
    if (fingerprint.modifiedNs + BigInt(HeldFiles.settlingMilliseconds) * HeldFiles.nanosecondsPerMillisecond > BaselineEntry.nowNs())
      await delay(HeldFiles.settlingMilliseconds, undefined, { signal: stop, ref: false }).catch(() => undefined);
    const objectId: string | null = await HeldFiles.readIdAsync(this.absolutePathOf(relativePath), fingerprint, stop);
    if (!Object.isNull(objectId))
      this.known.set(relativePath, new HeldContent(fingerprint, objectId));
  }

  private static async readIdAsync(file: string, fingerprint: FileFingerprint, stop: AbortSignal): Promise<string | null> {
    let handle: FileHandle;
    try {
      handle = await open(file, "r");
    }
    catch {
      return null;
    }
    try {
      const hash: Hash = HeldFiles.hashOf(Number(fingerprint.size));
      const buffer: Buffer = Buffer.allocUnsafe(HeldFiles.chunkBytes);
      for (let read = -1; read !== 0;) {
        if (stop.aborted)
          return null;
        read = (await handle.read(buffer, 0, buffer.length, null)).bytesRead;
        hash.update(buffer.subarray(0, read));
      }
      return FileFingerprint.fromStats(await handle.stat({ bigint: true })).equals(fingerprint) ? hash.digest("hex") : null;
    }
    catch {
      return null;
    }
    finally {
      await handle.close();
    }
  }

  private static hashOf(size: number): Hash {
    return createHash("sha1").update(`blob ${size}\0`);
  }

  private async storeOfAsync(folder: string, stores: Map<string, string | null>): Promise<string | null> {
    const known: string | null | undefined = stores.get(folder);
    if (!Object.isUndefined(known))
      return known;
    const marker: string = path.join(folder, HeldFiles.marker);
    const parent: string = path.dirname(folder);
    const store: string | null = await lstat(marker).then(() => true, () => false) ? await GitObjects.storeOfAsync(marker)
      : parent === folder ? null : await this.storeOfAsync(parent, stores);
    stores.set(folder, store);
    return store;
  }

  private absolutePathOf(relativePath: string): string {
    return path.join(this.folder, ...relativePath.split(HeldFiles.separator));
  }
}
