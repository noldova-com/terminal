/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** What xterm keeps to itself and its own addons use: the letters' measure, when an option or the screen's sharpness changes, its drawing, its list of decorations, and its reading of what was written. */
export interface IXtermCore {
  readonly optionsService: { onMultipleOptionChange(names: readonly string[], listener: () => void): unknown };
  readonly _charSizeService: { readonly height: number };
  /** Draws rows at once, where refresh() waits for the next frame, and marks every row to be drawn. */
  readonly _renderService: { _renderRows(start: number, end: number): void; _fullRefresh(): void };
  /** Takes in what was written at once, where write() leaves it to the next task. */
  readonly _writeBuffer: { _innerWrite(): void };
  /** The decorations by their lines, with those that go noted by their place until the list is made anew. */
  readonly _decorationService: {
    readonly _decorations: {
      delete(decoration: unknown): boolean;
      _flushDeleted(): void;
      readonly _array: readonly unknown[];
      readonly _deletedIndices: number[];
      readonly _flushDeletedTask: { enqueue(flush: () => void): void };
    };
  };
  readonly _coreBrowserService: { readonly dpr: number; onDprChange(listener: () => void): unknown };
}
