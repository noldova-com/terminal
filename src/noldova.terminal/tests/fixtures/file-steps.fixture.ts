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
import { vi } from "vitest";

export type FileStep = (operation: string, file: string, flags: string) => Promise<void>;
export type HandleStep = (handle: FileHandle, file: string, flags: string) => void;

export class FileSteps {
  public before: FileStep | null = null;
  public opened: HandleStep | null = null;
  /** Gives another real path than the one the system found. */
  public realPathOf: ((file: string, found: string) => string) | null = null;

  public reset(): void {
    this.before = null;
    this.opened = null;
    this.realPathOf = null;
  }

  public onStatOf(file: string, times: number, action: () => Promise<void>): void {
    let left: number = times;
    this.opened = (handle, opened) => {
      if (opened !== file || left === 0)
        return;
      left--;
      const stat = handle.stat.bind(handle);
      let isFirst: boolean = true;
      vi.spyOn(handle, "stat").mockImplementation(async (): Promise<BigIntStats> => {
        const stats: BigIntStats = await stat({ bigint: true });
        if (isFirst) {
          isFirst = false;
          await action();
        }
        return stats;
      });
    };
  }
}
