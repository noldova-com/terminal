/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Registration } from "@noldova/desktop.runtime";

import { Resources } from "../resources.ts";
import type { StrippedPiece } from "../models/stripped-piece.ts";
import { OutputChunk } from "../tools/models/output-chunk.ts";
import { DrawnPrompts } from "./drawn-prompts.ts";
import { EscapeStripper } from "./escape-stripper.ts";
import { PlainPromptWatch } from "./plain-prompt-watch.ts";
import { PromptWatch } from "./prompt-watch.ts";

export class OutputLog {
  /** Prompts whose row was drawn over or out of order, read as the terminal shows them. */
  private readonly drawings: DrawnPrompts = new DrawnPrompts();
  private readonly stripper: EscapeStripper = new EscapeStripper(this.drawings);
  private readonly limit: number;
  private readonly listeners: Set<(text: string) => void> = new Set<(text: string) => void>();
  private text: string = String.empty;
  private startOffset: number = 0;
  /** Text printed after the cursor was placed goes on with a word or starts another one, so it's read without the marks and with them. */
  private readonly prompts: readonly PromptWatch[] = [new PromptWatch(String.empty), new PromptWatch(Resources.placementMark)];
  private readonly plain: PlainPromptWatch = new PlainPromptWatch();
  /** Reads on in a row the cursor went back into after a carriage return, which the text shows a line end for. */
  private readonly plainRow: PlainPromptWatch = new PlainPromptWatch();

  public constructor(limit: number = Resources.maximumAgentTextLength) {
    this.limit = limit;
  }

  public get endOffset(): number {
    return this.startOffset + this.text.length;
  }

  /** Whether the program asks for a secret. */
  public get isAwaitingSecret(): boolean {
    return this.plain.isAsking || this.plainRow.isAsking || this.drawings.isAsking || this.prompts.some(t => t.isAsking);
  }

  /** The program that asked is over, also when it left its line open. */
  public endSecret(): void {
    this.resetPrompts();
    this.stripper.leaveAlternateScreen();
  }

  /** Another program prints from here on; the text stays. */
  public restart(): void {
    this.resetPrompts();
    this.stripper.reset();
  }

  public append(data: string): void {
    const pieces: readonly StrippedPiece[] = this.stripper.stripPieces(data);
    for (const piece of pieces) {
      for (const prompt of this.prompts)
        prompt.read(piece);
      if (piece.endsLine)
        this.plainRow.reset();
      this.plainRow.read(piece.lastLine.replaceAll(Resources.placementMark, String.empty));
    }
    const text: string = pieces.map(t => t.text).join(String.empty);
    if (text.length === 0)
      return;
    this.plain.read(text);
    this.text += text;
    if (this.text.length > Resources.outputLogTrimFactor * this.limit) {
      const excess: number = this.text.length - this.limit;
      this.text = this.text.slice(excess);
      this.startOffset += excess;
    }
    for (const listener of this.listeners)
      listener(text);
  }

  public readRange(start: number, end: number): string {
    return this.text.slice(Math.max(start - this.startOffset, 0), Math.max(end - this.startOffset, 0));
  }

  public readSince(offset: number): OutputChunk {
    return this.readChunk(offset, this.endOffset);
  }

  public readChunk(start: number, end: number): OutputChunk {
    return new OutputChunk(this.readRange(start, end), end, Math.max(Math.min(this.startOffset, end) - start, 0));
  }

  public subscribe(listener: (text: string) => void): Registration {
    this.listeners.add(listener);
    return new Registration(() => this.listeners.delete(listener));
  }

  private resetPrompts(): void {
    this.plain.reset();
    this.plainRow.reset();
    this.drawings.reset();
    for (const prompt of this.prompts)
      prompt.reset();
  }
}
