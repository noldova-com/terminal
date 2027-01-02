/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { randomUUID } from "node:crypto";

import type { IModuleLog } from "@noldova/desktop.runtime";

import { ShellState } from "../enums/shell-state.ts";
import type { ITerminalDatabase } from "../interfaces/i-terminal-database.ts";
import { ClearPlace } from "../models/clear-place.ts";
import type { ShellRecord } from "../models/shell-record.ts";
import { FailureText } from "./failure-text.ts";
import type { TerminalClears } from "./terminal-clears.ts";
import { type RemovalReason, TextRemoval } from "./text-removal.ts";

/** What one full answer said of the lasting shells. */
export interface ShellsAnswer {
  /** The terminal host that answered; null when none runs. */
  readonly hostId: string | null;
  readonly keys: readonly string[];
  /** Another terminal host may run and have shells this one can't know of. */
  readonly mayOthersRun: boolean;
}

/** What went with a terminal. */
export interface ForgottenTerminal {
  readonly removed: readonly ShellRecord[];
  /** The shell it showed, when that may still run and is marked as closed. */
  readonly closed: ShellRecord | null;
}

/**
 * The records of the terminals' shells. A record of a shell that may run is written only with the id of the terminal host that has it, which only an answer of
 * that host gives: every statement here asks for it. So whoever has no answer, or one of another host, changes nothing. Until a host has it, only the run that
 * starts it can write its record. What is over belongs to its terminal and needs no host.
 */
export class ShellRecords {
  private static readonly columns: string = "id, terminal_id, host_id, host_key, nonce, cleared, position, clear_count, state, is_closed, is_remote";
  /** From now on nothing of it is shown, so what it printed goes at once. Takes a new name for its text. */
  private static readonly closing: string = "is_closed = 1, text_id = ?";
  /** Who may write: the host's own answer, or the run that starts it, or anyone once it's over. Takes the host's id and the run. */
  private static readonly mayWrite: string = "(state = 'Over' OR host_id = ? OR host_id IS NULL AND state = 'Pending' AND run = ?)";

  private static readonly undone: Error = new Error("nothing was written");

  private readonly database: ITerminalDatabase;
  private readonly clears: TerminalClears;
  private readonly log: IModuleLog;
  /** Names this run of the app. */
  private readonly run: string;

  public constructor(database: ITerminalDatabase, clears: TerminalClears, log: IModuleLog, run: string = randomUUID()) {
    this.database = database;
    this.clears = clears;
    this.log = log;
    this.run = run;
  }

  /** All records, the oldest first. Throws when they can't be read. */
  public list(): readonly ShellRecord[] {
    return this.database.readAll(`SELECT ${ShellRecords.columns} FROM shells ORDER BY position`).map(t => ShellRecords.read(t));
  }

  /**
   * Writes the record of a terminal's next shell, and makes it the one its terminal shows. Nothing can live on without the app before {@link start}, so it's over
   * until then, as one that never lives on stays. It has a text of its own. `before` is the terminal's shell until now, after a restart in this run: where it may still
   * run, it's let go of in the same write as if the person had closed it, for which `hostId` has to be its host's, and its text stays with a record that is over.
   * `isRemote` says whether its text comes from another machine. Null when that failed.
   */
  public begin(terminalId: string, before: ShellRecord | null = null, hostId: string | null = null, isRemote: boolean = false): ShellRecord | null {
    const id: string = randomUUID();
    return this.writeWhole(id, () => {
      if (!Object.isNull(before) && !this.giveUp(before, terminalId, hostId))
        throw ShellRecords.undone;
      this.insert(id, terminalId, null, randomUUID(), ShellState.Over, null, randomUUID(), before?.isRemote ?? isRemote);
      return this.find(id);
    });
  }

  /** The shell is about to start, and from now on can live on without the app. Only when this was written may it. `marks` names the settings in force, null when that isn't sure. */
  public start(record: ShellRecord, nonce: string | null, marks: string | null = null): boolean {
    return this.write(record.id, () => this.database.run("UPDATE shells SET state = 'Pending', nonce = ?, marks = ?, cleared = NULL, run = ?, missed_run = NULL WHERE id = ? AND state = 'Over' AND is_closed = 0",
      nonce, marks, this.run, record.id));
  }

  /**
   * The next shell of the terminal comes. What this one printed stands above that one and keeps its place, also when it's ended only later. Where another terminal has it by
   * now, it stays as it is. False when it couldn't be let go of.
   */
  private giveUp(record: ShellRecord, terminalId: string, hostId: string | null): boolean {
    const row = this.database.read("SELECT state, terminal_id FROM shells WHERE id = ?", record.id);
    if (Object.isUndefined(row) || row["terminal_id"] !== terminalId || row["state"] === ShellState.Over)
      return !Object.isUndefined(row);
    this.clears.apply(terminalId);
    const id: string = randomUUID();
    this.database.run("INSERT INTO shells (id, terminal_id, host_key, clear_count, text_id, state, is_remote, marks, position) SELECT ?, terminal_id, ?, clear_count, text_id, 'Over', is_remote, marks, " +
      "position FROM shells WHERE id = ?", id, id, record.id);
    return this.set(record, hostId, ShellRecords.closing, randomUUID());
  }

  /**
   * Writes a record for a shell that a terminal host has and nobody knows of. `mark` is the end of all it has printed so far: nobody gets to see that, now or after
   * a crash. It has no marks, so what it prints isn't kept. A shell that has a record already keeps it. Throws when the records can't be read.
   */
  public adopt(terminalId: string, hostId: string, key: string, mark: string, saveRow: () => boolean = () => true): ShellRecord | null {
    const known = this.database.read(`SELECT ${ShellRecords.columns} FROM shells WHERE host_key = ? AND state <> 'Over' AND (host_id = ? OR host_id IS NULL)`, key, hostId);
    return Object.isUndefined(known) ? this.addLiving(terminalId, hostId, key, mark, saveRow) : ShellRecords.read(known);
  }

  /**
   * Takes in an answer that was asked for in full. A shell a host names has that host from now on. One that is named nowhere is over, when its own host is the one that
   * answered or no other can run. A start that isn't confirmed needs more: of this run only what is in `settledIds` counts, whose start was over before the question;
   * of an earlier run, a second run has to miss it too. Gives the records that are over now, as they were; those the person had closed are removed. One question has to be
   * settled before the next one is asked, or an older answer would end what started since.
   */
  public settle(answer: ShellsAnswer, settledIds: ReadonlySet<string>): readonly ShellRecord[] {
    const over: ShellRecord[] = [];
    const isWritten: boolean = this.write("the list of them", () => this.database.transaction(() => {
      for (const row of this.database.readAll(`SELECT ${ShellRecords.columns}, run, missed_run FROM shells WHERE state <> 'Over'`)) {
        const record: ShellRecord = ShellRecords.read(row);
        // Two hosts can each have a shell of one key.
        if (answer.keys.includes(record.key) && (Object.isNull(record.hostId) || record.hostId === answer.hostId)) {
          if (Object.isNull(record.hostId) && !Object.isNull(answer.hostId))
            this.database.run("UPDATE shells SET host_id = ?, state = CASE state WHEN 'Pending' THEN 'Living' ELSE state END WHERE id = ? AND host_id IS NULL", answer.hostId, record.id);
          continue;
        }
        const isOwn: boolean = !Object.isNull(record.hostId) && record.hostId === answer.hostId;
        if (!isOwn && answer.mayOthersRun)
          continue;
        if (record.state === ShellState.Pending && !this.isStartOver(row, record, settledIds))
          continue;
        over.push(record);
        this.database.run(record.isClosed ? "DELETE FROM shells WHERE id = ?" : "UPDATE shells SET state = 'Over' WHERE id = ?", record.id);
      }
      return null;
    }));
    return isWritten ? over : [];
  }

  /** Its host said that it ended, or that it has none of that name. */
  public end(record: ShellRecord, hostId: string | null): boolean {
    return this.update(record, hostId, "state = 'Over'");
  }

  /** The person closed the shell: from now on nothing of it is shown, also when the app ends before its host confirmed the end. */
  public close(record: ShellRecord, hostId: string | null): boolean {
    return !Object.isNull(this.writeWhole(record.id, () => {
      this.clears.apply(this.find(record.id)?.terminalId ?? record.terminalId);
      this.dropTextOf(record.id, "Closed");
      if (!this.set(record, hostId, ShellRecords.closing, randomUUID()))
        throw ShellRecords.undone;
      return record;
    }));
  }

  /**
   * Forgets a terminal in one write, or nothing at all: its row, and the records of its shells that are over. The person closed the shell it shows with it: `shown`, or
   * without one what its row says; one that another terminal has by now stays as it is. Without `isByPerson` only its window went: then it stays while another shell of it may still run. Gives the records that went, and
   * the shown one if it's marked as closed; null when it couldn't be written.
   */
  public forgetTerminal(terminalId: string, shown: ShellRecord | null, hostId: string | null, isByPerson: boolean): ForgottenTerminal | null {
    return this.writeWhole(terminalId, () => {
      this.clears.apply(terminalId);
      const row = this.database.read("SELECT shown_shell FROM terminals WHERE session_id = ?", terminalId);
      const shownId: string | null = shown?.id ?? (isByPerson && Object.isString(row?.["shown_shell"]) ? row["shown_shell"] : null);
      const isClosed: boolean = !Object.isNull(shownId) && !Object.isUndefined(this.database.read(`SELECT 1 FROM shells WHERE id = ? AND terminal_id = ? AND state <> 'Over' AND ${ShellRecords.mayWrite}`, shownId, terminalId, hostId, this.run));
      if (isClosed) {
        this.dropTextOf(shownId!, "Closed");
        this.database.run(`UPDATE shells SET ${ShellRecords.closing} WHERE id = ?`, randomUUID(), shownId);
      }
      const own: readonly ShellRecord[] = this.list().filter(t => t.terminalId === terminalId);
      const stays: boolean = !isByPerson && own.some(t => t.state !== ShellState.Over && !t.isClosed);
      const removed: readonly ShellRecord[] = own.filter(t => t.state === ShellState.Over && (!stays || t.id === shownId));
      for (const record of removed)
        this.removeOver(record, "Closed");
      if (!stays)
        this.clears.removeRow(terminalId);
      return { removed, closed: isClosed ? this.find(shownId!) : null };
    });
  }

  /** Removes the records that are over and have nothing to show: their terminal is gone, or was cleared after them. Gives them. */
  public sweep(): readonly ShellRecord[] {
    return this.writeWhole("those that are over", () => this.sweepNow()) ?? [];
  }

  private sweepNow(): readonly ShellRecord[] {
    const swept: readonly ShellRecord[] = this.database.readAll(`SELECT ${ShellRecords.columns} FROM shells WHERE state = 'Over' AND NOT EXISTS (SELECT 1 FROM terminals WHERE session_id = shells.terminal_id AND (terminals.cleared_number, terminals.cleared_count) <= (shells.position, shells.clear_count))`)
      .map(t => ShellRecords.read(t));
    for (const record of swept)
      this.removeOver(record, Object.isNull(this.clears.placeOf(record.terminalId)) ? "Closed" : "Cleared");
    return swept;
  }

  private removeOver(record: ShellRecord, reason: "Closed" | "Cleared"): void {
    this.dropTextOf(record.id, reason);
    this.database.run("DELETE FROM shells WHERE id = ? AND state = 'Over'", record.id);
  }

  /** What is saved of this shell goes, for a reason that is part of the same write. */
  private dropTextOf(id: string, reason: Extract<RemovalReason, "Closed" | "Cleared">): void {
    TextRemoval.remove(this.database, reason, this.database.readAll("SELECT text_id FROM shells WHERE id = ?", id).map(t => String(t["text_id"])));
  }

  /** What `action` reads is all from one moment. */
  public readTogether<T extends object>(action: () => T): T {
    return this.database.transaction<object>(action) as T;
  }

  /** The person cleared a terminal whose shell has no record. All text that is saved for it goes, with the records that are over. Gives those; null when nothing was written. */
  public clearTerminal(terminalId: string): readonly ShellRecord[] | null {
    return this.writeWhole(terminalId, () => {
      if (Object.isNull(this.clears.placeOf(terminalId)))
        throw ShellRecords.undone;
      this.clears.raise(terminalId, new ClearPlace(this.clears.nextNumber(), 0));
      return this.sweepNow();
    });
  }

  /** Removes the record of a shell that is over, or whose end its host just confirmed. One that still has a text stays. */
  public remove(record: ShellRecord, hostId: string | null): boolean {
    return this.write(record.id, () => this.database.run(`DELETE FROM shells WHERE id = ? AND ${ShellRecords.mayWrite} AND NOT EXISTS (SELECT 1 FROM screens WHERE text_id = shells.text_id)`, record.id, hostId, this.run));
  }

  /**
   * The person cleared the terminal while it showed this shell. In one write all text of the terminal goes, also that of a shell nobody can reach, and the records that
   * are over. Gives the record as it is now and those that went; null when nothing was written.
   */
  public clear(record: ShellRecord, hostId: string | null, mark: string): { readonly record: ShellRecord; readonly removed: readonly ShellRecord[] } | null {
    return this.writeWhole(record.id, () => {
      // Another terminal can have the shell by now, which nobody cleared.
      if (this.find(record.id)?.terminalId !== record.terminalId)
        throw ShellRecords.undone;
      // All of it, and its own first: from here on the record names another text, which is the newest one, also where another shell came after this one.
      const number: number = this.clears.nextNumber();
      this.clears.raise(record.terminalId, new ClearPlace(number, 0));
      if (!this.renew(record, hostId, record.terminalId, number, mark))
        throw ShellRecords.undone;
      const removed: readonly ShellRecord[] = this.sweepNow();
      const cleared: ShellRecord | null = this.find(record.id);
      if (Object.isNull(cleared))
        throw ShellRecords.undone;
      return { record: cleared, removed };
    });
  }

  /** Whether the text of a shell may be shown: its terminal is still there and wasn't cleared after it, also where that isn't saved yet. */
  public isSeen(record: ShellRecord): boolean {
    const now: ShellRecord | null = this.find(record.id);
    const cleared: ClearPlace | null = Object.isNull(now) ? null : this.clears.placeOf(now.terminalId);
    return !Object.isNull(now) && !Object.isNull(cleared) && !now.place.isBefore(cleared);
  }

  /**
   * Lets a terminal show the shell, its own or another one. The shell's text comes along when it's as {@link isSeen} says; otherwise it's thrown away
   * in the same write, up to `mark`, the end of all it has printed so far. The ended shells right before it come along too, back to one that may still run, since their text
   * stands above its own. In another terminal they all get new numbers in their order, so that no clear from there reaches them. `saveRow` writes the row of a new terminal, in the same write too.
   * Gives the record as it is now; null when nothing was written, such as for a terminal that isn't there.
   */
  public place(record: ShellRecord, hostId: string | null, terminalId: string, mark: string, saveRow: () => boolean = () => true): ShellRecord | null {
    return this.writeWhole(record.id, () => {
      const now: ShellRecord | null = this.find(record.id);
      if (Object.isNull(now))
        throw ShellRecords.undone;
      // Before the clear that waits is written, which lets the shell that it was go on behind it.
      const isSeen: boolean = this.isSeen(now);
      for (const id of new Set<string>([now.terminalId, terminalId]))
        this.clears.apply(id);
      if (!saveRow() || Object.isNull(this.clears.placeOf(terminalId)))
        throw ShellRecords.undone;
      if (!isSeen)
        this.dropTextOf(record.id, Object.isNull(this.clears.placeOf(now.terminalId)) ? "Closed" : "Cleared");
      else if (now.terminalId !== terminalId)
        for (const { id } of this.listAbove(now))
          this.database.run("UPDATE shells SET terminal_id = ?, position = ? WHERE id = ?", terminalId, this.clears.nextNumber(), id);
      const number: number = isSeen && now.terminalId === terminalId ? now.place.number : this.clears.nextNumber();
      if (!(isSeen ? this.set(now, hostId, "terminal_id = ?, position = ?", terminalId, number) : this.renew(now, hostId, terminalId, number, mark)))
        throw ShellRecords.undone;
      this.database.run("UPDATE terminals SET shown_shell = NULL WHERE shown_shell = ? AND session_id <> ?", record.id, terminalId);
      this.show(record.id, terminalId);
      return this.find(record.id);
    });
  }

  /** The ended shells right before this one that can be seen, the oldest first. */
  private listAbove({ id, terminalId, place }: ShellRecord): readonly ShellRecord[] {
    const before: readonly ShellRecord[] = this.list().filter(t => t.terminalId === terminalId && t.id !== id && !t.isClosed && t.place.number < place.number);
    return before.slice(before.findLastIndex(t => t.state !== ShellState.Over) + 1).filter(t => this.isSeen(t));
  }

  /** In one write. Null when it failed or `action` threw {@link undone}, and then all it wrote is taken back. */
  private writeWhole<T extends object>(name: string, action: () => T | null): T | null {
    try {
      return this.clears.transaction<object | null>(action) as T | null;
    }
    catch (error: unknown) {
      if (error !== ShellRecords.undone)
        this.report(name, error);
      return null;
    }
  }

  /** Gives the record's text another name, so that what was written until now belongs to nothing. */
  private renew(record: ShellRecord, hostId: string | null, terminalId: string, number: number, mark: string): boolean {
    return this.set(record, hostId, "terminal_id = ?, position = ?, clear_count = 0, cleared = ?, text_id = ?", terminalId, number, mark, randomUUID());
  }

  private addLiving(terminalId: string, hostId: string, key: string, mark: string, saveRow: () => boolean): ShellRecord | null {
    const id: string = randomUUID();
    return this.writeWhole(id, () => {
      if (!saveRow())
        throw ShellRecords.undone;
      this.insert(id, terminalId, hostId, key, ShellState.Living, mark, randomUUID(), false);
      return this.find(id);
    });
  }

  private find(id: string): ShellRecord | null {
    const row = this.database.read(`SELECT ${ShellRecords.columns} FROM shells WHERE id = ?`, id);
    return Object.isUndefined(row) ? null : ShellRecords.read(row);
  }

  private insert(id: string, terminalId: string, hostId: string | null, key: string, state: ShellState, mark: string | null, textId: string, isRemote: boolean): void {
    this.database.run("INSERT INTO shells (id, terminal_id, host_id, host_key, cleared, clear_count, text_id, state, run, is_remote, position) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)",
      id, terminalId, hostId, key, mark, textId, state, this.run, isRemote ? 1 : 0, this.clears.nextNumber());
    this.show(id, terminalId);
  }

  private show(id: string, terminalId: string): void {
    this.database.run("UPDATE terminals SET shown_shell = ? WHERE session_id = ?", id, terminalId);
  }

  /** Whether a start that no host has can't come any more. */
  private isStartOver(row: Readonly<Record<string, unknown>>, record: ShellRecord, settledIds: ReadonlySet<string>): boolean {
    if (row["run"] === this.run)
      return settledIds.has(record.id);
    const missedRun: unknown = row["missed_run"];
    if (!Object.isNull(missedRun))
      return missedRun !== this.run;
    this.database.run("UPDATE shells SET missed_run = ? WHERE id = ?", this.run, record.id);
    return false;
  }

  private update(record: ShellRecord, hostId: string | null, assignment: string, ...values: readonly (string | null)[]): boolean {
    return this.write(record.id, () => ({ changes: this.set(record, hostId, assignment, ...values) ? 1 : 0 }));
  }

  private set(record: ShellRecord, hostId: string | null, assignment: string, ...values: readonly (string | number | null)[]): boolean {
    return Number(this.database.run(`UPDATE shells SET ${assignment} WHERE id = ? AND ${ShellRecords.mayWrite}`, ...values, record.id, hostId, this.run).changes) > 0;
  }

  /** Tells whether it was written; an action that changed no row didn't. */
  private write(name: string, action: () => { readonly changes: number | bigint } | null): boolean {
    try {
      return Number(action()?.changes ?? 1) > 0;
    }
    catch (error: unknown) {
      this.report(name, error);
      return false;
    }
  }

  private report(name: string, error: unknown): void {
    this.log.write(`What is kept of a terminal's shell could not be saved (${name}): ${FailureText.read(error)}`);
  }

  private static read(row: Readonly<Record<string, unknown>>): ShellRecord {
    const textOf = (name: string): string | null => Object.isNull(row[name]) ? null : String(row[name]);
    return {
      id: String(row["id"]), terminalId: String(row["terminal_id"]), hostId: textOf("host_id"), key: String(row["host_key"]), nonce: textOf("nonce"), cleared: textOf("cleared"),
      place: new ClearPlace(Number(row["position"]), Number(row["clear_count"])), state: String(row["state"]) as ShellState, isClosed: row["is_closed"] === 1, isRemote: row["is_remote"] === 1
    };
  }
}
