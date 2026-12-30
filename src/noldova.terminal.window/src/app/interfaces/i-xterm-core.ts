/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** What xterm keeps to itself: its drawing, and its list of decorations. */
export interface IXtermCore {
  readonly _renderService: { _fullRefresh(): void };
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
}
