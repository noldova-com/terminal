/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** What the runtime tells of something typed that may go to other terminals. */
export type EnteredInput = {
  /**
   * What the others may get now: a whole line that was seen as it was typed, or Ctrl+C. `receivers` is the number its first key was sent with, which names the
   * terminals that may get it.
   */
  readonly line: { readonly text: string; readonly end: string; readonly receivers: number } | null;
  /** Why the line is kept back, or will be, by the runtime's name for it; null when it isn't, as far as is known by now. */
  readonly held: string | null;
};
