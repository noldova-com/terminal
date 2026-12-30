/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { TerminalSize } from "@noldova/terminal.protocol";

export class ElevatedStart {
  public readonly folder: string;
  public readonly size: TerminalSize;
  public readonly offset: number;

  public constructor(folder: string, size: TerminalSize, offset: number) {
    this.folder = folder;
    this.size = size;
    this.offset = offset;
  }
}
