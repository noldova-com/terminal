/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources as ProtocolResources } from "@noldova/terminal.protocol";
import type { IMarker } from "@xterm/xterm";

import { Resources } from "../../resources.ts";
import type { CommandColorRun } from "./command-color-run.ts";
import type { TypedPart } from "./typed-part.ts";

/** A command typed at a prompt: where its text stands, so that it can be colored at any time, and the colors it has now. */
export class TypedCommand {
  /** The row the typed text starts on. It's gone once that row is. */
  public readonly marker: IMarker;
  public readonly parts: TypedPart[];
  /** Where the right prompt starts, counted from the line's first cell. */
  public rightPrompt: number | null;
  /** The terminal's width when the typed text started. */
  public readonly columns: number;
  /** The text as it was entered, null until then. A row that says something else by now isn't this command's any more. */
  public text: string | null = null;
  /** The first line of a command from before the pane was drawn. Only a row that says the same is this command's. */
  public readonly firstLine: string | null;
  public runs: readonly CommandColorRun[] = [];
  /** For each name the runtime was asked about, whether the shell would find it nowhere. */
  public readonly missing: Map<string, boolean> = new Map<string, boolean>();

  public constructor(marker: IMarker, parts: readonly TypedPart[], rightPrompt: number | null, columns: number, firstLine: string | null = null) {
    this.marker = marker;
    this.parts = [...parts];
    this.rightPrompt = rightPrompt;
    this.columns = columns;
    this.firstLine = firstLine;
  }

  public isWrittenAs(text: string): boolean {
    return (text.split(Resources.commandLineBreak, 1)[0] ?? String.empty).trim().slice(0, ProtocolResources.maximumSuggestionLength).trim() === this.firstLine;
  }

  /** Takes the colors off, but for the first `kept` ones. */
  public clearColors(kept: number = 0): void {
    for (const run of this.runs.slice(kept)) {
      run.decoration?.dispose();
      run.marker.dispose();
    }
    this.runs = this.runs.slice(0, kept);
  }

  public dispose(): void {
    this.clearColors();
    this.marker.dispose();
  }
}
