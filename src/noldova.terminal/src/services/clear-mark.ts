/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { createHash } from "node:crypto";

/**
 * Where a shell's output stood when the person cleared the terminal, to find that place again when the output is replayed after a crash. It holds
 * no text: how much there was, and for a replay that lost its start, hashes of the output's end, a quick one that moves along and one that is sure.
 */
export class ClearMark {
  /** Long enough that no two places have the same end: what a shell sends at each prompt repeats. */
  private static readonly length: number = 65_536;
  private static readonly shortLength: number = 256;
  private static readonly factor: number = 16_777_619;

  private readonly parts: string[] = [];
  private partsLength: number = 0;
  private received: number = 0;

  /** Takes what the shell sent, in order. */
  public append(data: string): void {
    this.received += data.length;
    this.parts.push(data);
    this.partsLength += data.length;
    for (let first: string | undefined = this.parts[0]; !Object.isUndefined(first) && this.partsLength - first.length >= ClearMark.length; first = this.parts[0]) {
      this.parts.shift();
      this.partsLength -= first.length;
    }
  }

  public reset(): void {
    this.parts.length = 0;
    this.partsLength = 0;
    this.received = 0;
  }

  /** The mark for the output up to now. */
  public toText(): string {
    const end: string = this.parts.join(String.empty);
    return [this.received, ...[ClearMark.length, ClearMark.shortLength].flatMap(t => ClearMark.hashesOf(end.slice(-t)))].join(" ");
  }

  /** How much of a replay came before the clear, or null when all of it came later. */
  public static find(mark: string | null, replay: string, isTruncated: boolean): number | null {
    const [received, longLength, longQuick, longSure, shortLength, shortQuick, shortSure] = (mark ?? String.empty).split(" ");
    if (Object.isUndefined(shortSure))
      return null;
    if (!isTruncated)
      return Number(received) > 0 && Number(received) <= replay.length ? Number(received) : null;
    // Where the replay starts between the two, the short end may fit too late: better too much stays cleared than too little.
    return ClearMark.findEnd(replay, Number(longLength), Number(longQuick), longSure) ?? ClearMark.findEnd(replay, Number(shortLength), Number(shortQuick), shortSure);
  }

  private static findEnd(replay: string, length: number, quick: number, sure: string | undefined): number | null {
    if (!Number.isSafeInteger(length) || length < 1 || length > ClearMark.length || replay.length < length)
      return null;
    let leaving: number = 1;
    for (let index: number = 1; index < length; index++)
      leaving = Math.imul(leaving, ClearMark.factor);
    const fits: number[] = [];
    let current: number = ClearMark.quickOf(replay.slice(0, length));
    for (let end: number = length; end <= replay.length; end++) {
      if (current === quick)
        fits.push(end);
      current = (Math.imul(current - Math.imul(replay.charCodeAt(end - length), leaving), ClearMark.factor) + replay.charCodeAt(end)) | 0;
    }
    return fits.findLast(t => ClearMark.sureOf(replay.slice(t - length, t)) === sure) ?? null;
  }

  private static hashesOf(text: string): readonly (string | number)[] {
    return [text.length, ClearMark.quickOf(text), ClearMark.sureOf(text)];
  }

  private static quickOf(text: string): number {
    let hash: number = 0;
    for (let index: number = 0; index < text.length; index++)
      hash = (Math.imul(hash, ClearMark.factor) + text.charCodeAt(index)) | 0;
    return hash;
  }

  private static sureOf(text: string): string {
    return createHash("sha256").update(text, "utf16le").digest("hex");
  }
}
