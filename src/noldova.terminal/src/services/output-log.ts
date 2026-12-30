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
import { EscapeStripper } from "./escape-stripper.ts";
import { FullScreenPromptWatch } from "./full-screen-prompt-watch.ts";
import { SecretPromptWatch } from "./secret-prompt-watch.ts";

export class OutputLog {
  private readonly stripper: EscapeStripper = new EscapeStripper();
  private readonly limit: number;
  private readonly listeners: Set<(text: string) => void> = new Set<(text: string) => void>();
  private text: string = String.empty;
  private startOffset: number = 0;
  private readonly secret: SecretPromptWatch = new SecretPromptWatch();
  private readonly screenSecret: FullScreenPromptWatch = new FullScreenPromptWatch();

  public constructor(limit: number = Resources.maximumAgentTextLength) {
    this.limit = limit;
  }

  public get endOffset(): number {
    return this.startOffset + this.text.length;
  }

  /** Once a prompt for a secret is seen, this holds until its line ends, whatever the program draws there for what is typed. A full-screen program ends no lines, so its screen is read apart. */
  public get isAwaitingSecret(): boolean {
    return this.secret.isAsking || this.screenSecret.isAsking;
  }

  /** The program that asked is over, also when it left its line open. */
  public endSecret(): void {
    this.secret.reset();
    this.screenSecret.reset();
    this.stripper.leaveAlternateScreen();
  }

  public append(data: string): void {
    const pieces: readonly StrippedPiece[] = this.stripper.stripPieces(data);
    for (const piece of pieces)
      this.watch(piece);
    const text: string = pieces.map(t => t.text).join(String.empty);
    if (text.length === 0)
      return;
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

  private watch(piece: StrippedPiece): void {
    if (piece.isAlternate) {
      this.screenSecret.read(piece.text);
      return;
    }
    this.screenSecret.reset();
    if (piece.lastLineStart > 0)
      this.secret.reset();
    this.secret.read(piece.text.slice(piece.lastLineStart));
  }
}
