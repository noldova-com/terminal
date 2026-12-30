/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { TerminalCommandPlace, TerminalInputStart, TerminalSize } from "@noldova/terminal.protocol";

import type { MirrorCommandRow } from "./mirror-command-row.ts";

export class MirrorSnapshot {
  public readonly snapshot: string;
  public readonly pending: string;
  public readonly offset: number;
  /** The size the text was drawn at, which the rows below count with. */
  public readonly size: TerminalSize;
  public readonly input: TerminalInputStart | null;
  public readonly commandRows: readonly MirrorCommandRow[];
  public readonly places: readonly TerminalCommandPlace[];

  public constructor(snapshot: string, pending: string, offset: number, size: TerminalSize, input: TerminalInputStart | null = null, commandRows: readonly MirrorCommandRow[] = [],
    places: readonly TerminalCommandPlace[] = []) {
    this.snapshot = snapshot;
    this.pending = pending;
    this.offset = offset;
    this.size = size;
    this.input = input;
    this.commandRows = commandRows;
    this.places = places;
  }
}
