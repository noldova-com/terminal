/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { closeSync, copyFileSync, fsyncSync, ftruncateSync, lstatSync, openSync, renameSync, rmSync } from "node:fs";
import { setTimeout } from "node:timers/promises";

import { Resources } from "../resources.ts";

/** Looks for, copies, removes and renames files. */
export class LocalFiles {
  private static readonly tries: number = 20;
  private static readonly pauseMilliseconds: number = 50;

  private readonly platform: string;
  private readonly rename: (from: string, to: string) => void;
  private readonly waitAsync: (milliseconds: number) => Promise<void>;

  public constructor(platform: string, rename: (from: string, to: string) => void = renameSync, waitAsync: (milliseconds: number) => Promise<void> = t => setTimeout(t)) {
    this.platform = platform;
    this.rename = rename;
    this.waitAsync = waitAsync;
  }

  /** Throws when it can't be told, so that a file that is there never counts as gone. */
  public exists(file: string): boolean {
    return !Object.isUndefined(lstatSync(file, { throwIfNoEntry: false }));
  }

  /** The copy has reached the disk when this returns. */
  public copy(from: string, to: string): void {
    copyFileSync(from, to);
    LocalFiles.change(to, () => undefined);
  }

  /** Takes everything out of a file. That has reached the disk when this returns. */
  public empty(file: string): void {
    LocalFiles.change(file, t => ftruncateSync(t));
  }

  /** Removes a file that may be gone already. */
  public remove(file: string): void {
    rmSync(file, { force: true });
  }

  /**
   * Gives a file another name, in place of the file that has it. Windows renames none that another program has open, and a virus scanner opens each new one for a
   * moment, so there it tries for a second.
   */
  public async renameAsync(from: string, to: string): Promise<void> {
    for (let left: number = this.platform === Resources.windowsPlatform ? LocalFiles.tries : 0; ; left--)
      try {
        this.rename(from, to);
        return;
      }
      catch (error: unknown) {
        if (left === 0)
          throw error;
        await this.waitAsync(LocalFiles.pauseMilliseconds);
      }
  }

  private static change(file: string, action: (handle: number) => void): void {
    const handle: number = openSync(file, "r+");
    try {
      action(handle);
      fsyncSync(handle);
    }
    finally {
      closeSync(handle);
    }
  }
}
