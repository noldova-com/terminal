/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources } from "../resources.ts";
import type { CursorLine } from "./cursor-line.ts";

export class CommandPromptReading {
  public readonly folder: string | null;
  public readonly line: CursorLine;
  public readonly outputs: number;
  public readonly enters: number;

  public constructor(folder: string | null, line: CursorLine, outputs: number, enters: number) {
    this.folder = folder;
    this.line = line;
    this.outputs = outputs;
    this.enters = enters;
  }

  public get isAtEmptyPrompt(): boolean {
    return !Object.isNull(this.folder) && this.line.isExactly(this.folder + Resources.commandPromptEnd);
  }

  public get isAtPrompt(): boolean {
    return !Object.isNull(this.folder) && this.line.startsWith(this.folder + Resources.commandPromptEnd);
  }
}
