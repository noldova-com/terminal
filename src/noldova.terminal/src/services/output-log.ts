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
import { OutputChunk } from "../tools/models/output-chunk.ts";
import { EscapeStripper } from "./escape-stripper.ts";

export class OutputLog {
  private readonly stripper: EscapeStripper = new EscapeStripper();
  private readonly limit: number;
  private readonly listeners: Set<(text: string) => void> = new Set<(text: string) => void>();
  private text: string = String.empty;
  private startOffset: number = 0;
  private asksForSecret: boolean = false;

  public constructor(limit: number = Resources.maximumAgentTextLength) {
    this.limit = limit;
  }

  public get endOffset(): number {
    return this.startOffset + this.text.length;
  }

  /** Once a prompt for a secret is seen, this holds until its line ends, whatever the program draws there for what is typed. */
  public get isAwaitingSecret(): boolean {
    return this.asksForSecret;
  }

  /** The program that asked is over, also when it left its line open. */
  public endSecret(): void {
    this.asksForSecret = false;
  }

  public append(data: string): void {
    const lineFeeds: number = this.stripper.lineFeeds;
    const text: string = this.stripper.strip(data);
    if (text.length === 0)
      return;
    this.text += text;
    // Only the end is looked at, since a line can be endless.
    const tail: string = this.text.slice(-Resources.maximumSecretPromptLength);
    const line: string = tail.slice(tail.lastIndexOf(Resources.lineFeed) + 1);
    this.asksForSecret = !Resources.yesNoQuestionPattern.test(line) &&
      (this.asksForSecret && this.stripper.lineFeeds === lineFeeds || Resources.secretPromptPattern.test(line));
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
}
