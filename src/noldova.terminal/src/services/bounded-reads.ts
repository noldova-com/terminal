/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { ReadDroppedException } from "../exceptions/read-dropped.exception.ts";
import type { FolderEntry } from "../models/folder-entry.ts";
import { UnlinkedText } from "../models/unlinked-text.ts";
import type { SharedReads } from "./shared-reads.ts";

const CUT_SHORT: unique symbol = Symbol();

export class BoundedReads {
  private readonly reader: SharedReads;
  private readonly expiry: PromiseWithResolvers<void> = Promise.withResolvers<void>();
  private readonly timer: NodeJS.Timeout;
  private readonly stopping: AbortController = new AbortController();
  private readonly pending: Set<Promise<unknown>> = new Set<Promise<unknown>>();
  private hasExpired: boolean = false;
  private hasCutShort: boolean = false;

  public constructor(reader: SharedReads, milliseconds: number) {
    this.reader = reader;
    this.timer = setTimeout(() => {
      this.hasExpired = true;
      this.expiry.resolve();
      this.stopping.abort();
    }, milliseconds);
  }

  public get wasCutShort(): boolean {
    return this.hasCutShort;
  }

  public listPendingReads(): readonly Promise<unknown>[] {
    return [...this.pending];
  }

  public markCutShort(): void {
    this.hasCutShort = true;
  }

  public end(): void {
    clearTimeout(this.timer);
    this.stopping.abort();
  }

  public readEntriesAsync(path: string, followsLinks: boolean): Promise<readonly FolderEntry[]> {
    return this.boundAsync(t => this.reader.readEntriesAsync(path, followsLinks, t), []);
  }

  public readTextOrNullAsync(path: string): Promise<string | null> {
    return this.boundAsync(t => this.reader.readTextOrNullAsync(path, t), null);
  }

  public readUnlinkedEntriesAsync(parent: string, path: string): Promise<readonly FolderEntry[]> {
    return this.boundAsync(t => this.reader.readUnlinkedEntriesAsync(parent, path, t), []);
  }

  public readUnlinkedTextAsync(path: string): Promise<UnlinkedText> {
    return this.boundAsync(t => this.reader.readUnlinkedTextAsync(path, t), new UnlinkedText(null, true));
  }

  public isProgramAsync(path: string): Promise<boolean> {
    return this.boundAsync(t => this.reader.isProgramAsync(path, t), false);
  }

  public readRealPathOrNullAsync(path: string): Promise<string | null> {
    return this.boundAsync(t => this.reader.readRealPathOrNullAsync(path, t), null);
  }

  private async boundAsync<T>(read: (signal: AbortSignal) => Promise<T>, late: T): Promise<T> {
    if (this.hasExpired) {
      this.hasCutShort = true;
      return late;
    }
    const shared: Promise<T> = read(this.stopping.signal);
    this.pending.add(shared);
    const tracked: Promise<T> = shared.finally(() => this.pending.delete(shared));
    const answer: Awaited<T> | typeof CUT_SHORT = await Promise.race([tracked.catch((error: unknown): typeof CUT_SHORT => {
      if (error instanceof ReadDroppedException)
        return CUT_SHORT;
      throw error;
    }), this.expiry.promise.then((): typeof CUT_SHORT => CUT_SHORT)]);
    if (answer !== CUT_SHORT)
      return answer;
    this.hasCutShort = true;
    return late;
  }
}
