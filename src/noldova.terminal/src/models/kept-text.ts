/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { JsonValue } from "@noldova/context.json";

/** Where a command's own line, its output, and its end stand: before the line of the record that has it. */
export type KeptMark =
  /** `parts` has the line and the column each line of the typed text starts at. Older files have neither it nor `rightPrompt`. */
  | {
    readonly kind: "Line"; readonly text: string | null; readonly startedAt: number | null;
    readonly parts?: readonly (readonly [number, number])[]; readonly rightPrompt?: number | null;
  }
  | { readonly kind: "Output" }
  /** Where the text of the shell that runs starts, with the note above it. */
  | { readonly kind: "Shell"; readonly note: string }
  | { readonly kind: "End"; readonly exitCode: number | null; readonly endedAt: number | null };

export type KeptRecord = { readonly line?: JsonValue; readonly marks?: readonly KeptMark[] };

/** `number` and `bytes` say how far the files with the lines above the screen went when the screen was written. */
export type KeptHeader = {
  readonly savedAt: number;
  readonly isClosed: boolean;
  readonly isRunning: boolean;
  readonly running: string | null;
  readonly number: number;
  readonly bytes: number;
};

export type KeptText = { readonly header: KeptHeader; readonly records: readonly KeptRecord[] };
