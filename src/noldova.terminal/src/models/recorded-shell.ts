/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { TerminalCommandRecorded } from "@noldova/terminal.protocol";

import { NotUndoableReason } from "../undo/enums/not-undoable-reason.ts";

export class RecordedShell {
  public folder: string;
  public command: Promise<string> | null = null;
  public offset: number = 0;
  public commandFolder: string = "";
  public untracked: string | null = null;
  public untrackedReason: NotUndoableReason = NotUndoableReason.FolderTooLarge;
  public isElevated: boolean = false;
  public typed: string | null = null;
  public unnamed: TerminalCommandRecorded | null = null;

  public constructor(folder: string) {
    this.folder = folder;
  }
}
