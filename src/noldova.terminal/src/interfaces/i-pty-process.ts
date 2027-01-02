/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ForegroundProcess } from "@noldova/desktop.runtime";

import type { IDisposable } from "./i-disposable.ts";
import type { IPtyExitEvent } from "./i-pty-exit-event.ts";

export interface IPtyProcess {
  readonly pid: number | null;

  readonly isEndForced: boolean;

  /** Its program lives on without the app, so a lost connection to it says nothing of the program. */
  readonly isLasting: boolean;

  /** Whether the shell doesn't run yet and what is written waits for it. */
  readonly isKeepingInput?: boolean;

  /** Forgets what waits for the shell to run, for a terminal that closes. */
  dropInput?(): void;

  onData(listener: (data: string) => void): IDisposable;

  onExit(listener: (event: IPtyExitEvent) => void): IDisposable;

  write(data: string): void;

  resize(columns: number, rows: number): void;

  pause(): void;

  resume(): void;

  endAsync(): Promise<boolean>;

  readForegroundProcessAsync(): Promise<ForegroundProcess | null>;

  readCommandPromptFolderAsync(): Promise<string | null>;
}
