/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { TerminalSize } from "@noldova/terminal.protocol";

import type { IPtyProcess } from "../interfaces/i-pty-process.ts";

export class AttachedPty {
  public readonly process: IPtyProcess;
  public readonly isTruncated: boolean;
  public readonly replayLength: number;
  public readonly size: TerminalSize | null;
  public readonly replay: string;

  public constructor(process: IPtyProcess, isTruncated: boolean, replayLength: number, size: TerminalSize | null, replay: string = "") {
    this.process = process;
    this.isTruncated = isTruncated;
    this.replayLength = replayLength;
    this.size = size;
    this.replay = replay;
  }
}
