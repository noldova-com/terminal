/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { TerminalCompletionKind } from "@noldova/terminal.protocol";

export class CompletionCandidate {
  public readonly value: string;
  public readonly label: string;
  public readonly kind: TerminalCompletionKind;
  public readonly closesQuote: boolean;
  public readonly description: string | null;
  public readonly rank: number;

  public constructor(value: string, label: string, kind: TerminalCompletionKind, closesQuote: boolean, description: string | null = null, rank: number = 0) {
    this.value = value;
    this.label = label;
    this.kind = kind;
    this.closesQuote = closesQuote;
    this.description = description;
    this.rank = rank;
  }

  public ranked(rank: number): CompletionCandidate {
    return new CompletionCandidate(this.value, this.label, this.kind, this.closesQuote, this.description, rank);
  }
}
