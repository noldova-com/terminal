/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { FSWatcher } from "node:fs";
import { mkdtempSync, realpathSync, rmSync, watch } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setImmediate as nextTurnAsync } from "node:timers/promises";

export class FlushMarks {
  private static readonly folderPrefix: string = "noldova-undo-";
  private static readonly sharedStreamPlatform: NodeJS.Platform = "darwin";
  private static shared: FlushMarks | null = null;

  private readonly folder: string;
  private readonly watcher: FSWatcher;
  private readonly waiting: Map<string, () => void> = new Map<string, () => void>();
  private next: number = 0;

  private constructor(folder: string) {
    this.folder = folder;
    this.watcher = watch(folder, { recursive: process.platform === FlushMarks.sharedStreamPlatform, persistent: false }, (_event, name) => {
      if (!Object.isNull(name))
        this.waiting.get(name)?.();
    });
    this.watcher.on("error", () => undefined);
  }

  /** Answers null when the system gives no more watches. */
  public static open(): FlushMarks | null {
    if (!Object.isNull(FlushMarks.shared))
      return FlushMarks.shared;
    const folder: string = realpathSync.native(mkdtempSync(path.join(tmpdir(), FlushMarks.folderPrefix)));
    try {
      FlushMarks.shared = new FlushMarks(folder);
    }
    catch {
      rmSync(folder, { recursive: true, force: true });
      return null;
    }
    process.once("exit", () => rmSync(folder, { recursive: true, force: true }));
    return FlushMarks.shared;
  }

  public async flushAsync(timeoutMilliseconds: number): Promise<boolean> {
    const name: string = (this.next++).toString(36);
    const mark: string = path.join(this.folder, name);
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const timer: NodeJS.Timeout = setTimeout(() => resolve(false), timeoutMilliseconds);
    this.waiting.set(name, () => resolve(true));
    if (!await writeFile(mark, "").then(() => true, () => false))
      resolve(false);
    const isSeen: boolean = await promise;
    clearTimeout(timer);
    this.waiting.delete(name);
    await rm(mark, { force: true });
    await nextTurnAsync();
    await nextTurnAsync();
    return isSeen;
  }
}
