/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** The finals of the control sequences that move the cursor to a known place or change what its row shows. */
export const DrawingFinal = {
  InsertBlanks: "@",
  Up: "A",
  Down: "B",
  Forward: "C",
  Back: "D",
  NextLine: "E",
  PreviousLine: "F",
  Column: "G",
  Place: "H",
  NextTab: "I",
  EraseScreen: "J",
  EraseRow: "K",
  DeleteCharacters: "P",
  EraseCharacters: "X",
  PreviousTab: "Z",
  ColumnAlso: "`",
  ForwardAlso: "a",
  Row: "d",
  DownAlso: "e",
  PlaceAlso: "f",
  SetMode: "h",
  ResetMode: "l",
  Save: "s",
  Restore: "u"
} as const;

export type DrawingFinal = (typeof DrawingFinal)[keyof typeof DrawingFinal];
