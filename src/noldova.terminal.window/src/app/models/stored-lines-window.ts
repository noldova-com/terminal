/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { ArgumentException } from "@noldova/context.exceptions";
import type { TerminalLinePage, TerminalLineRange } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";

export class StoredLinesWindow {
  private readonly capacity: number;
  private loaded: TerminalLinePage[] = [];
  private range: TerminalLineRange;
  /** The line the terminal's own lines started at when it was drawn: it keeps what is printed after that, also once the runtime stored it. */
  private drawnFrom: number;

  public constructor(capacity: number, stored: TerminalLineRange) {
    this.capacity = capacity;
    this.range = stored;
    this.drawnFrom = stored.end;
  }

  public get pages(): readonly TerminalLinePage[] {
    return this.loaded;
  }

  public get stored(): TerminalLineRange {
    return this.range;
  }

  public get first(): number {
    return this.loaded[0]?.start ?? this.start;
  }

  public get last(): number {
    const last: TerminalLinePage | undefined = this.loaded.at(-1);
    return Object.isUndefined(last) ? this.start : last.start + last.lines.length;
  }

  public get hasOlder(): boolean {
    return this.first > this.range.start;
  }

  public get hasNewer(): boolean {
    return this.last < this.range.end;
  }

  public reset(stored: TerminalLineRange): void {
    this.loaded = [];
    this.range = stored;
    this.drawnFrom = stored.end;
  }

  /** Drops the pages and goes on from a line inside the stored ones. */
  public startAt(line: number, stored: TerminalLineRange): void {
    this.reset(stored);
    this.drawnFrom = line;
  }

  public follow(stored: TerminalLineRange): void {
    this.range = stored;
    this.loaded = this.loaded.filter(t => t.start >= stored.start);
  }

  public prepend(page: TerminalLinePage): void {
    if (page.start + page.lines.length !== this.first)
      throw new ArgumentException(Resources.storedPageNotAdjacent, Resources.pageArgument);

    this.range = page.stored;
    this.loaded.unshift(page);
  }

  /** Adds a page below; when the lines above it were dropped before it was read, it is the first one. */
  public append(page: TerminalLinePage): void {
    this.follow(page.stored);
    if (this.loaded.length === 0 && page.start === page.stored.start)
      this.drawnFrom = page.start;
    if (page.start !== this.last)
      throw new ArgumentException(Resources.storedPageNotAdjacent, Resources.pageArgument);

    this.loaded.push(page);
  }

  public dropNewest(): void {
    this.loaded = this.loaded.slice(0, this.capacity);
  }

  public dropOldest(): void {
    this.loaded = this.loaded.slice(-this.capacity);
  }

  private get start(): number {
    return Math.min(Math.max(this.drawnFrom, this.range.start), this.range.end);
  }
}
