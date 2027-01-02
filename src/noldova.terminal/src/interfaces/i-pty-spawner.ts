/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { AttachedPty } from "../models/attached-pty.ts";
import type { ListedShells } from "../models/listed-shells.ts";
import type { IPtyProcess } from "./i-pty-process.ts";

export interface IPtySpawner {
  spawnAsync(file: string, args: readonly string[] | string, folder: string, columns: number, rows: number, environment: Readonly<Record<string, string>>,
    inheritCursor: boolean, lastingKey?: string | null): Promise<IPtyProcess>;

  /**
   * Takes a shell of the terminal host `hostId`, and rejects when another one answers. `toDiscarded` says how much of the replay's start is thrown away before
   * anything reads it. With `onlyRunning` a shell that has ended gives null.
   */
  attachAsync(key: string, hostId: string, toDiscarded?: (replay: string, isTruncated: boolean) => number, onlyRunning?: boolean): Promise<AttachedPty | null>;

  listLastingAsync(): Promise<ListedShells>;

  /**
   * Ends a shell of the terminal host `hostId`, or with `onlyEnded` takes only one away that has ended by itself. Tells whether that host has none left, and rejects
   * when another one answers. With null it's whichever host answers.
   */
  forgetAsync(key: string, hostId: string | null, onlyEnded?: boolean): Promise<boolean>;
}
