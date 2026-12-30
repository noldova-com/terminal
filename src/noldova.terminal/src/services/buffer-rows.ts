/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IBuffer, IBufferLine } from "@xterm/headless";

export class BufferRows {
  /** The line of a row, and nothing past the last one, where xterm gives lines the buffer had before. */
  public static lineAt(buffer: IBuffer, row: number): IBufferLine | undefined {
    return row < buffer.length ? buffer.getLine(row) : undefined;
  }
}
