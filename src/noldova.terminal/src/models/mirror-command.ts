/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { MirrorLine } from "./mirror-line.ts";
import type { TypedPlace } from "./typed-place.ts";

/** A command the mirror saw start: the line it was typed on, and where its output starts and ends. */
export class MirrorCommand {
  public readonly id: number;
  public readonly line: MirrorLine;
  public readonly output: MirrorLine;
  public end: MirrorLine | null = null;
  /** How many characters of the output stand on its last line, when it ended without a line break. */
  public endLength: number | null = null;
  public exitCode: number | null = null;
  public endedAt: number | null = null;
  /** The line as it was typed; null when it can't be read, or was typed with a space before it so that nothing remembers it. */
  public readonly text: string | null;
  /** Null for a command that started before this program did. */
  public readonly startedAt: number | null;
  /** Whether the line was typed with a space before it, so that nothing of the command is kept for the next start. */
  public readonly isHidden: boolean;
  public readonly typed: TypedPlace;

  public constructor(id: number, line: MirrorLine, output: MirrorLine, text: string | null = null, startedAt: number | null = null, isHidden: boolean = false,
    typed: TypedPlace = { parts: [], rightPrompt: null }) {
    this.id = id;
    this.line = line;
    this.output = output;
    this.text = text;
    this.startedAt = startedAt;
    this.isHidden = isHidden;
    this.typed = typed;
  }

  public get lines(): readonly MirrorLine[] {
    return [this.line, this.output, ...Object.isNull(this.end) ? [] : [this.end]];
  }
}
