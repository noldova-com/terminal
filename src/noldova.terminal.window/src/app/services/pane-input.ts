/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalInputEdge, type TerminalAttachment, type TerminalInputStart } from "@noldova/terminal.protocol";

import type { CommandColoring } from "./command-coloring.ts";
import type { CommandSuggestion } from "./command-suggestion.ts";

export class PaneInput {
  private readonly suggestion: CommandSuggestion;
  private readonly coloring: CommandColoring;

  public constructor(suggestion: CommandSuggestion, coloring: CommandColoring) {
    this.suggestion = suggestion;
    this.coloring = coloring;
  }

  public follow(attachment: TerminalAttachment): void {
    this.suggestion.setShell(attachment.shellKind);
    this.coloring.resumeFinder();
    this.coloring.setShell(attachment.shellKind);
  }

  public expectCommands(): (commands: readonly string[] | null) => void {
    return this.suggestion.expectCommands();
  }

  public remember(command: string): void {
    this.suggestion.remember(command);
  }

  public mark(edge: TerminalInputEdge, start: TerminalInputStart | null, isLive: boolean): void {
    if (edge === TerminalInputEdge.RightPrompt) {
      this.suggestion.markRightPrompt();
      this.coloring.markRightPrompt();
    }
    else if (edge === TerminalInputEdge.Continuation) {
      if (isLive)
        this.coloring.continueInput();
    }
    else if (edge === TerminalInputEdge.Start && isLive) {
      if (Object.isNull(start)) {
        this.suggestion.startInput();
        this.coloring.startInput();
      }
      else
        this.startAt(start);
    }
    else
      this.end();
  }

  public startAt(input: TerminalInputStart | null): void {
    if (Object.isNull(input)) {
      this.end();
      return;
    }
    this.suggestion.startInputAt(input.rowsAbove, input.column, input.rightPrompt);
    this.coloring.startInputAt(input.rowsAbove, input.column, input.rightPrompt);
  }

  public end(): void {
    this.suggestion.endInput();
    this.coloring.endInput();
  }
}
