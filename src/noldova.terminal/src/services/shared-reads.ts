/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { ReadDroppedException } from "../exceptions/read-dropped.exception.ts";
import type { ICompletionFileReader } from "../interfaces/i-completion-file-reader.ts";
import type { IQueuedRead } from "../interfaces/i-queued-read.ts";
import type { FolderEntry } from "../models/folder-entry.ts";
import { SharedRead } from "../models/shared-read.ts";
import { UnlinkedText } from "../models/unlinked-text.ts";
import { Resources } from "../resources.ts";

export class SharedReads {
  private readonly reader: ICompletionFileReader;
  private readonly entries: Map<string, SharedRead<readonly FolderEntry[]>> = new Map<string, SharedRead<readonly FolderEntry[]>>();
  private readonly unfollowedEntries: Map<string, SharedRead<readonly FolderEntry[]>> = new Map<string, SharedRead<readonly FolderEntry[]>>();
  private readonly texts: Map<string, SharedRead<string | null>> = new Map<string, SharedRead<string | null>>();
  private readonly unlinkedEntries: Map<string, SharedRead<readonly FolderEntry[]>> = new Map<string, SharedRead<readonly FolderEntry[]>>();
  private readonly unlinkedTexts: Map<string, SharedRead<UnlinkedText>> = new Map<string, SharedRead<UnlinkedText>>();
  private readonly programs: Map<string, SharedRead<boolean>> = new Map<string, SharedRead<boolean>>();
  private readonly realPaths: Map<string, SharedRead<string | null>> = new Map<string, SharedRead<string | null>>();
  private readonly waiting: Set<IQueuedRead> = new Set<IQueuedRead>();
  private running: number = 0;

  public constructor(reader: ICompletionFileReader) {
    this.reader = reader;
  }

  public readEntriesAsync(path: string, followsLinks: boolean, signal: AbortSignal): Promise<readonly FolderEntry[]> {
    return this.share(followsLinks ? this.entries : this.unfollowedEntries, path, signal, t => this.reader.readEntriesAsync(path, followsLinks, t));
  }

  public readTextOrNullAsync(path: string, signal: AbortSignal): Promise<string | null> {
    return this.share(this.texts, path, signal, t => this.reader.readTextOrNullAsync(path, t));
  }

  public readUnlinkedEntriesAsync(parent: string, path: string, signal: AbortSignal): Promise<readonly FolderEntry[]> {
    return this.share(this.unlinkedEntries, path, signal, async t =>
      await this.reader.isLinkAsync(parent, t) || await this.reader.isLinkAsync(path, t) ? [] : this.reader.readEntriesAsync(path, false, t));
  }

  public readUnlinkedTextAsync(path: string, signal: AbortSignal): Promise<UnlinkedText> {
    return this.share(this.unlinkedTexts, path, signal, async t =>
      await this.reader.isLinkAsync(path, t) ? new UnlinkedText(null, true) : new UnlinkedText(await this.reader.readTextOrNullAsync(path, t)));
  }

  public isProgramAsync(path: string, signal: AbortSignal): Promise<boolean> {
    return this.share(this.programs, path, signal, t => this.reader.isProgramAsync(path, t));
  }

  public readRealPathOrNullAsync(path: string, signal: AbortSignal): Promise<string | null> {
    return this.share(this.realPaths, path, signal, t => this.reader.readRealPathOrNullAsync(path, t).catch((error: unknown) => {
      if (!(error instanceof Error && "code" in error))
        throw error;
      t();
      return null;
    }));
  }

  private share<T>(running: Map<string, SharedRead<T>>, path: string, signal: AbortSignal, read: (onUnreadable: () => void) => Promise<T>): Promise<T> {
    if (signal.aborted)
      return Promise.reject(new ReadDroppedException());
    let shared: SharedRead<T> | undefined = running.get(path);
    if (Object.isUndefined(shared)) {
      const created: SharedRead<T> = new SharedRead<T>(read);
      const forget = (): void => void running.delete(path);
      void created.promise.then(() => {
        if (created.isKept)
          setTimeout(forget, Resources.completionLateReadMilliseconds).unref();
        else
          forget();
      }, forget);
      running.set(path, created);
      this.waiting.add(created);
      shared = created;
    }
    const watched: SharedRead<T> = shared;
    watched.watch(signal, () => void this.waiting.delete(watched));
    this.startWaiting();
    return watched.promise;
  }

  private startWaiting(): void {
    while (this.running < Resources.completionConcurrentReads) {
      const next: IQueuedRead | undefined = this.waiting.values().next().value;
      if (Object.isUndefined(next))
        return;
      this.waiting.delete(next);
      this.running++;
      void next.startAsync().then(() => {
        this.running--;
        this.startWaiting();
      });
    }
  }
}
