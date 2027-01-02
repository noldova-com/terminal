/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { JsonValue } from "@noldova/context.json";

import type { ClearPlace } from "./clear-place.ts";

/** Where a command's own line, its output, and its end stand: before the line of the record that has it. */
export type KeptMark =
  /** `parts` has the line and the column each line of the typed text starts at. Older files have neither it nor `rightPrompt`. `isPlain` as in `TypedPlace`. `folder` as in `MirrorCommand`; without it, that isn't certain. */
  | {
    readonly kind: "Line"; readonly text: string | null; readonly startedAt: number | null;
    readonly parts?: readonly (readonly [number, number])[]; readonly rightPrompt?: number | null; readonly isPlain?: boolean; readonly folder?: string;
  }
  | { readonly kind: "Output" }
  /** Where the text of the shell that ran starts, with the note above it. Only in what earlier versions kept, where one text had that of several shells. */
  | { readonly kind: "Shell"; readonly note: string }
  | { readonly kind: "End"; readonly exitCode: number | null; readonly endedAt: number | null };

export type KeptRecord = { readonly line?: JsonValue; readonly marks?: readonly KeptMark[] };

export type KeptHeader = {
  readonly savedAt: number;
  readonly isClosed: boolean;
  readonly isRunning: boolean;
  readonly running: string | null;
};

/** Which text it is, its place, and under which settings it was kept. */
export type KeptUnder = { readonly textId: string; readonly place: ClearPlace; readonly isRemote: boolean; readonly marks: string | null };

/** `under` has the place and the settings of each text that is in it. They are compared once more right before it is drawn. */
export type KeptText = { readonly header: KeptHeader; readonly records: readonly KeptRecord[]; readonly under: readonly KeptUnder[] };
