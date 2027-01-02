/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { ITerminalDatabase } from "../interfaces/i-terminal-database.ts";
import { ClearPlace } from "../models/clear-place.ts";
import { TextRemoval } from "./text-removal.ts";

/**
 * Up to where each terminal was cleared. A clear that couldn't be saved yet belongs to the terminal's row: it waits here until it's saved or the row is removed, whatever
 * window, terminal host or shell it came from. Nothing from before it is shown or saved meanwhile.
 *
 * Whatever changes the row, its shells or their texts does so in one {@link transaction}, which starts with {@link apply}: it takes the clear as it is right then and
 * writes it first. So either both are written or neither is, and the next one tries again.
 */
export class TerminalClears {
  /** From here on a number only holds the place of one that couldn't be read yet. No shell ever gets so high. */
  private static readonly firstUnread: number = 2 ** 40;

  private readonly database: ITerminalDatabase;
  private readonly log: (error: unknown) => void;
  /** The clears that aren't saved, by terminal. */
  private readonly waiting: Map<string, ClearPlace> = new Map<string, ClearPlace>();
  /** The terminals of which was told that they couldn't be cleared. */
  private readonly failed: Set<string> = new Set<string>();
  /** What the open transaction saved, by terminal; null for a row it removed. */
  private settled: Map<string, ClearPlace | null> = new Map<string, ClearPlace | null>();
  /** The terminals whose waiting clear the open transaction wrote. */
  private readonly written: Set<string> = new Set<string>();
  /** The highest number given in this run. */
  private lastNumber: number = 0;
  /** The numbers that couldn't be read at first, by what holds their place; null until they are known. */
  private readonly unread: Map<number, number | null> = new Map<number, number | null>();
  private onFailedChanged: (terminalId: string, hasFailed: boolean) => void = () => undefined;
  private onWritten: () => void = () => undefined;

  public constructor(database: ITerminalDatabase, log: (error: unknown) => void) {
    this.database = database;
    this.log = log;
  }

  /** Runs `listener` when a program's clear couldn't be saved, and when that is settled. */
  public onFailed(listener: (terminalId: string, hasFailed: boolean) => void): void {
    this.onFailedChanged = listener;
  }

  /** Runs `onWritten` after each write that saved a clear which waited. */
  public follow(onWritten: () => void): void {
    this.onWritten = onWritten;
  }

  /** All that `action` does, or nothing. A clear counts as saved only once that is on the disk. Throws what `action` throws. */
  public transaction<T>(action: () => T & ([T] extends [PromiseLike<unknown>] ? never : unknown)): T {
    this.settled = new Map<string, ClearPlace | null>();
    this.written.clear();
    const result: T = this.database.transaction(action);
    const hasWritten: boolean = this.written.size > 0;
    for (const [terminalId, place] of this.settled) {
      const waiting: ClearPlace | null = this.waitingOf(terminalId);
      if (Object.isNull(waiting) || !Object.isNull(place) && place.isBefore(waiting))
        continue;
      this.waiting.delete(terminalId);
      if (this.failed.delete(terminalId))
        this.onFailedChanged(terminalId, false);
    }
    if (hasWritten) {
      this.database.emptyLog();
      this.onWritten();
    }
    return result;
  }

  /**
   * Inside a transaction, before anything else of this terminal is read or changed: writes the clear that waits for it. One of an
   * older shell than `number` doesn't reach what that one does, so it isn't needed for it.
   */
  public apply(terminalId: string, number: number = 0): void {
    const waiting: ClearPlace | null = this.waitingOf(terminalId);
    if (Object.isNull(waiting) || waiting.number < number)
      return;
    if (waiting.number >= TerminalClears.firstUnread)
      this.readLast();
    const place: ClearPlace = this.waitingOf(terminalId)!;
    if (this.savedOf(terminalId)?.isBefore(place) === false)
      this.settled.set(terminalId, place);
    else {
      this.raise(terminalId, place);
      this.written.add(terminalId);
    }
  }

  /**
   * Inside a transaction: the terminal is cleared up to here. The text of each of its shells from before that goes. The record of one that nobody can reach stays as it is,
   * since only its host's answer may change it.
   */
  public raise(terminalId: string, { number, count }: ClearPlace): void {
    TextRemoval.remove(this.database, "Cleared", this.database.readAll("SELECT text_id FROM shells WHERE terminal_id = ? AND (position, clear_count) < (?, ?)", terminalId, number, count).map(t => String(t["text_id"])));
    // The shell that it was goes on behind it.
    this.database.run("UPDATE shells SET clear_count = ? WHERE terminal_id = ? AND position = ? AND clear_count < ?", count, terminalId, number, count);
    this.database.run("UPDATE terminals SET cleared_number = ?, cleared_count = ? WHERE session_id = ?", number, count, terminalId);
    this.settled.set(terminalId, new ClearPlace(number, count));
  }

  /** Inside a transaction: removes the terminal's row, and what waited for it has nothing left to clear. */
  public removeRow(terminalId: string): void {
    this.database.run("DELETE FROM terminals WHERE session_id = ?", terminalId);
    this.settled.set(terminalId, null);
  }

  /** A program cleared the terminal up to here. Of several clears only the latest place counts, in whatever order they come. */
  public clear(terminalId: string, place: ClearPlace): void {
    this.waiting.set(terminalId, ClearPlace.latest(this.known(place), this.waitingOf(terminalId)));
    this.write(terminalId);
  }

  /** Tries again what couldn't be saved. */
  public tryAgain(): void {
    for (const terminalId of [...this.waiting.keys()])
      this.write(terminalId);
  }

  private write(terminalId: string): void {
    try {
      this.transaction(() => this.apply(terminalId));
    }
    catch (error: unknown) {
      if (this.failed.has(terminalId))
        return;
      this.log(error);
      this.failed.add(terminalId);
      this.onFailedChanged(terminalId, true);
    }
  }

  /** Whether a clear of the terminal isn't saved yet. */
  public isWaiting(terminalId: string): boolean {
    return this.waiting.has(terminalId);
  }

  /** The clear of the terminal that isn't saved yet; null for none. */
  public waitingOf(terminalId: string): ClearPlace | null {
    const waiting: ClearPlace | undefined = this.waiting.get(terminalId);
    return Object.isUndefined(waiting) ? null : this.known(waiting);
  }

  /** Up to where the terminal was cleared, also where that isn't saved yet; null when its row is gone. Throws when it can't be read. */
  public placeOf(terminalId: string): ClearPlace | null {
    const saved: ClearPlace | null = this.savedOf(terminalId);
    return Object.isNull(saved) ? null : ClearPlace.latest(saved, this.waitingOf(terminalId));
  }

  private savedOf(terminalId: string): ClearPlace | null {
    const row = this.database.read("SELECT cleared_number, cleared_count FROM terminals WHERE session_id = ?", terminalId);
    return Object.isUndefined(row) ? null : new ClearPlace(Number(row["cleared_number"]), Number(row["cleared_count"]));
  }

  /**
   * The number of the next shell. It's above that of every shell and its text, and above all that was cleared, also where that isn't saved yet, so none comes twice. Throws
   * when it can't be read: it's never guessed.
   */
  public nextNumber(): number {
    this.readLast();
    return ++this.lastNumber;
  }

  /**
   * The number of a shell that gets no record. Nothing of it is saved, but what its programs clear has to stand before every shell that starts after it. Where it can't be
   * read now, it's given out before that of the next shell.
   */
  public reserveNumber(): number {
    try {
      return this.nextNumber();
    }
    catch (error: unknown) {
      this.log(error);
      const held: number = TerminalClears.firstUnread + this.unread.size;
      this.unread.set(held, null);
      return held;
    }
  }

  private readLast(): void {
    const row = this.database.read("SELECT MAX((SELECT COALESCE(MAX(position), 0) FROM shells), (SELECT COALESCE(MAX(cleared_number), 0) FROM terminals)) AS last");
    this.lastNumber = Math.max(this.lastNumber, Number(row!["last"]), ...[...this.waiting.values()].map(t => t.number).filter(t => t < TerminalClears.firstUnread));
    for (const [held, number] of this.unread)
      if (Object.isNull(number))
        this.unread.set(held, ++this.lastNumber);
  }

  /** The place with its number, where that is known by now. Until then it's after every other one, and it is: each later shell has its number only from a read that gives this one its own. */
  private known(place: ClearPlace): ClearPlace {
    const number: number | null = this.unread.get(place.number) ?? null;
    return Object.isNull(number) ? place : new ClearPlace(number, place.count);
  }
}
