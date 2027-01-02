/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** What the commands do in the pane a person used last. */
export interface IPaneActions {
  isShown(): boolean;
  find(): void;
  findNext(isBackward: boolean): void;
  clear(): void;
}
