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
import type { KeptText } from "../models/kept-text.ts";
import type { ShellRecord } from "../models/shell-record.ts";
import { FailureText } from "./failure-text.ts";
import { KeptOutput, type TextWrite } from "./kept-output.ts";
import type { KeepingState } from "./keeping-gates.ts";
import { KeptRecords } from "./kept-records.ts";
import type { TerminalClears } from "./terminal-clears.ts";
import { TerminalTables } from "./terminal-tables.ts";
import { TextRemoval } from "./text-removal.ts";

/** What the settings and the disk let the terminals keep now. */
export interface KeepingRules {
  read(isRemote: boolean): KeepingState;
  /** While the disk is almost full, what is there stays and nothing is added. */
  hasRoom(): boolean;
}

/** A batch of lines, or with a null `line` the screen of a shell that ended. A smaller `age` is older. */
type TextPart = { readonly textId: string; readonly line: number | null; readonly bytes: number; readonly age: number };

/** The saved screen's next revision, or why nothing was saved: it can come later, the settings keep none, or the text is gone, such as after a clear. */
export type SaveResult = number | "Late" | "Off" | "Gone";

/**
 * The text of the person's shells, so that it's there after a restart. It lies in the same database as the shells' records, and each shell has a text of its own. Every
 * save is one write, or nothing.
 *
 * Each text has the marks of the settings under which it was kept. It is shown only while the settings have those very marks, so a text whose removal failed is never
 * shown, however often that is, and goes with a later try. While a change of the settings waits to be saved, or they can't be
 * read, nothing is saved, replaced or removed for them. A clear still removes text then.
 *
 * Keeping counts for the shells that start under it: one that was open when somebody turned it off is never kept again, and its record has no marks then.
 */
export class KeptTexts {
  /** What {@link isCleared} needs to know of a shell. There is none for a shell whose terminal is gone: nobody knows then up to where that was cleared. */
  private static readonly places: string = "terminal_id, shells.position, clear_count, cleared_number, cleared_count FROM shells JOIN terminals ON session_id = terminal_id";

  private readonly database: ITerminalDatabase;
  public readonly clears: TerminalClears;
  private readonly rules: KeepingRules;
  private readonly log: (message: string) => void;
  /** Of the lines above one shell's screen, the newest ones of this size stay. */
  public readonly shellBytes: number;
  /** All shells together. Over it the oldest lines go first. */
  private readonly totalBytes: number;
  private readonly outputs: Set<KeptOutput> = new Set<KeptOutput>();
  private hasFailed: boolean = false;
  /** What the settings no longer keep couldn't be removed yet. */
  private isLeft: boolean = false;
  private isTrying: boolean = false;
  /** For this computer and for other machines: somebody turned keeping off, and the records of the shells that were open then don't say so yet. */
  private readonly unmarked: Set<boolean> = new Set<boolean>();

  public constructor(database: ITerminalDatabase, clears: TerminalClears, rules: KeepingRules, log: (message: string) => void, shellBytes: number = 10_000_000, totalBytes: number = 200_000_000) {
    this.database = database;
    this.clears = clears;
    this.rules = rules;
    this.log = log;
    this.shellBytes = shellBytes;
    this.totalBytes = totalBytes;
  }

  /** Runs before any terminal opens: the settings can have changed since, or a removal failed until the app ended. */
  public start(): void {
    this.sweep();
  }

  /** The marks that are in force; null while a change waits or that can't be read, so that nothing counts as one of after the change. */
  public marksNow(isRemote: boolean): string | null {
    this.unmark();
    const { isWaiting, marks }: KeepingState = this.rules.read(isRemote);
    return isWaiting || this.unmarked.has(isRemote) ? null : marks;
  }

  /** Tries again what couldn't be written before, each part once. Does nothing when one of these parts asks for it. */
  public tryAgain(): void {
    if (this.isTrying)
      return;
    this.isTrying = true;
    try {
      this.unmark();
      this.clears.tryAgain();
      if (this.isLeft)
        this.sweep();
      for (const output of [...this.outputs])
        output.tryAgain();
    }
    finally {
      this.isTrying = false;
    }
  }

  /** Removes all text that isn't of the settings as they are saved now. Nothing while a change waits. */
  private sweep(): void {
    const [own, remote] = [this.rules.read(false), this.rules.read(true)];
    this.isLeft = true;
    if (own.isWaiting || remote.isWaiting)
      return;
    try {
      this.database.transaction(() => {
        const left: readonly string[] = ([[0, own], [1, remote]] as const).flatMap(([isRemote, { isSavedWanted, marks }]) =>
          this.database.readAll("SELECT text_id FROM screens WHERE (? = 0 OR marks IS NOT ?) AND text_id IN (SELECT text_id FROM shells WHERE is_remote = ?)", isSavedWanted ? 1 : 0, marks, isRemote).map(t => String(t["text_id"])));
        return TextRemoval.remove(this.database, "Off", left);
      });
      this.isLeft = false;
    }
    catch (error: unknown) {
      this.report(error);
    }
  }

  /** Writes it into the records of the shells that were open as somebody turned keeping off. */
  private unmark(): void {
    for (const isRemote of [...this.unmarked])
      try {
        this.database.run("UPDATE shells SET marks = NULL WHERE state <> 'Over' AND is_remote = ?", isRemote ? 1 : 0);
        this.unmarked.delete(isRemote);
      }
      catch (error: unknown) {
        this.report(error);
        return;
      }
  }

  /**
   * What keeps the text of a shell with a record, which says whether it comes from another machine. One that lived on is kept only under the settings it started with, and one that starts while they don't keep it never is, also when they change before that is saved. When the record can't be read, nothing of the shell
   * is kept in this run, but a clear still removes what is saved.
   */
  public open({ id, terminalId, isRemote, place: { number, count } }: Pick<ShellRecord, "id" | "terminalId" | "isRemote" | "place">, livedOn: boolean = false): KeptOutput {
    const { isOff }: KeepingState = this.rules.read(isRemote);
    const marks: string | null = this.marksNow(isRemote);
    const place = this.placeOf(id);
    const output: KeptOutput = new KeptOutput(this, { textId: place?.textId ?? String.empty, place: new ClearPlace(number, count), terminalId, isRemote, marks: livedOn ? place?.marks ?? null : marks }, place?.revision);
    const isRefused: boolean = livedOn ? Object.isNull(place?.marks ?? null) || this.unmarked.has(isRemote) : isOff;
    if (Object.isNull(place) || isRefused)
      output.refuse();
    else
      this.outputs.add(output);
    return output;
  }

  /** For a terminal whose shell has no record: nothing is kept, but a program's clear still removes what is saved of the terminal from before it. */
  public openUnkept(terminalId: string, isRemote: boolean): KeptOutput {
    const output: KeptOutput = new KeptOutput(this, { textId: String.empty, place: new ClearPlace(this.clears.reserveNumber(), 0), terminalId, isRemote, marks: null });
    output.refuse();
    return output;
  }

  /** The name that the record of a shell has for its text. */
  public idOf(shellId: string): string | null {
    return this.placeOf(shellId)?.textId ?? null;
  }

  /** The same with the shell's marks, and the revision of the saved screen, null for none. Null when there is no record, or it can't be read. */
  private placeOf(shellId: string): { readonly textId: string; readonly marks: string | null; readonly revision: number | null } | null {
    try {
      const row = this.database.read("SELECT shells.text_id, shells.marks, revision FROM shells LEFT JOIN screens USING (text_id) WHERE shells.id = ?", shellId);
      return Object.isUndefined(row) ? null : { textId: String(row["text_id"]), marks: KeptTexts.marksOf(row), revision: Object.isNull(row["revision"]) ? null : Number(row["revision"]) };
    }
    catch (error: unknown) {
      this.report(error);
      return null;
    }
  }

  /** Whether anything is saved of this shell. So it is while nobody can say. */
  public isSaved(shellId: string): boolean {
    return this.placeOf(shellId)?.revision !== null;
  }

  /** The place in the shell's own output at which its last save ended. Null when that isn't known. */
  public readSeen(shellId: string): string | null {
    try {
      const seen = this.database.read("SELECT seen FROM screens JOIN shells USING (text_id) WHERE shells.id = ?", shellId)?.["seen"];
      return Object.isNullOrUndefined(seen) ? null : String(seen);
    }
    catch (error: unknown) {
      this.report(error);
      return null;
    }
  }

  public release(output: KeptOutput): void {
    this.outputs.delete(output);
  }

  /** Whether there is a text of this shell to show later. */
  public has(shellId: string): boolean {
    try {
      return !Object.isNull(this.find(shellId));
    }
    catch {
      return false;
    }
  }

  /**
   * The row of a text that may be shown: one of the settings as they are now, from after the last clear of its terminal. Throws when the settings can't be
   * read: then nobody knows, and a text that is only out of sight for a moment must not pass for one that is gone.
   */
  private find(shellId: string): ReturnType<ITerminalDatabase["readAll"]>[number] | null {
    const row = this.database.read(`SELECT screens.*, is_remote, ${KeptTexts.places} JOIN screens USING (text_id) WHERE shells.id = ?`, shellId);
    if (Object.isUndefined(row) || this.isCleared(row))
      return null;
    const isRemote: boolean = row["is_remote"] === 1;
    const state: KeepingState = this.rules.read(isRemote);
    if (Object.isNull(state.marks))
      throw new Error("the settings could not be read");
    return KeptTexts.isOf(state, KeptTexts.marksOf(row)) ? row : null;
  }

  private static marksOf(row: ReturnType<ITerminalDatabase["readAll"]>[number]): string | null {
    return Object.isNull(row["marks"]) ? null : String(row["marks"]);
  }

  private static isOf(state: KeepingState, marks: string | null): boolean {
    return state.isWanted && marks === state.marks;
  }

  /** Whether a text that was read before may be drawn now. Asked right before that, since the settings can have changed while the shell started, whatever became of its record. Not in a terminal that is gone. */
  public mayDraw(terminalId: string, text: KeptText): boolean {
    try {
      const cleared: ClearPlace | null = this.clears.placeOf(terminalId);
      return !Object.isNull(cleared) && text.under.every(t => !t.place.isBefore(cleared) && KeptTexts.isOf(this.rules.read(t.isRemote), t.marks));
    }
    catch (error: unknown) {
      this.report(error);
      return false;
    }
  }

  /** What is kept of a shell; null when there is none that may be shown. Throws when it can't be read whole. */
  public read(shellId: string): KeptText | null {
    const screen = this.find(shellId);
    if (Object.isNull(screen))
      return null;
    const lines: readonly string[] = this.database.readAll("SELECT records FROM lines WHERE text_id = ? ORDER BY id", String(screen["text_id"])).map(t => String(t["records"]));
    return {
      header: {
        savedAt: Number(screen["saved_at"]), isClosed: screen["is_closed"] === 1, isRunning: screen["is_running"] === 1,
        running: Object.isNull(screen["running"]) ? null : String(screen["running"])
      },
      records: [...lines, String(screen["records"])].flatMap(t => KeptRecords.parse(t)),
      under: [{ textId: String(screen["text_id"]), place: KeptTexts.placeIn(screen), isRemote: screen["is_remote"] === 1, marks: KeptTexts.marksOf(screen) }]
    };
  }

  /**
   * Writes a text's new lines and its screen, or nothing. Here alone the settings say whether it may: while they can't be read, a change waits, or the disk is nearly full,
   * it's for later. The saved screen is replaced only where the new text holds it, and by nobody who doesn't know it: a save that comes late finds another revision. Else
   * that screen stays as lines, and the new text follows, behind a gap where something may be missing.
   */
  public save({ text: { textId, terminalId, place, isRemote, marks }, header, lines, screen, revision, holds, seen }: TextWrite, output: KeptOutput): SaveResult {
    try {
      return this.clears.transaction<SaveResult>(() => {
        this.clears.apply(terminalId, place.number);
        const state: KeepingState = this.rules.read(isRemote);
        if (state.isWaiting || Object.isNull(marks) || !this.rules.hasRoom())
          return "Late";
        if (!state.isWanted || state.marks !== marks)
          return "Off";
        const own = this.database.read(`SELECT ${KeptTexts.places} WHERE text_id = ? AND is_closed = 0`, textId);
        if (Object.isUndefined(own) || this.isCleared(own, place.count))
          return "Gone";
        const saved = this.database.read("SELECT revision, records FROM screens WHERE text_id = ?", textId);
        if (!Object.isUndefined(saved) && saved["revision"] !== revision)
          return "Gone";
        if (!Object.isUndefined(saved) && holds !== "Screen")
          this.addLines(textId, String(saved["records"]) + (holds === "Nothing" ? KeptRecords.gap : String.empty));
        for (const { records } of lines)
          this.addLines(textId, records);
        const next: number = (revision ?? 0) + 1;
        const values = [next, header.savedAt, header.isClosed ? 1 : 0, header.isRunning ? 1 : 0, header.running, screen, marks, seen, textId] as const;
        if (Object.isUndefined(saved)) {
          this.database.run(`INSERT INTO screens (revision, saved_at, is_closed, is_running, running, records, marks, seen, text_id, after_line) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ${TerminalTables.newestLine})`, ...values);
          // It started while they weren't known.
          this.database.run("UPDATE shells SET marks = ? WHERE text_id = ? AND marks IS NULL", marks, textId);
        }
        else
          TextRemoval.replace(this.database, textId, () =>
            void this.database.run(`UPDATE screens SET revision = ?, saved_at = ?, is_closed = ?, is_running = ?, running = ?, records = ?, marks = ?, seen = ?, after_line = ${TerminalTables.newestLine} WHERE text_id = ?`, ...values));
        if (lines.length > 0 || holds !== "Screen" || Object.isUndefined(saved))
          this.trim(output);
        return next;
      });
    }
    catch (error: unknown) {
      this.report(error);
      return "Late";
    }
  }

  private addLines(textId: string, records: string): void {
    this.database.run("INSERT INTO lines (text_id, bytes, records) VALUES (?, ?, ?)", textId, Buffer.byteLength(records, "utf8"), records);
  }

  /** Whether the text in this row is from before the last clear of its terminal. `count` is the one of its shell, where that is newer than what is saved. */
  private isCleared(row: ReturnType<ITerminalDatabase["readAll"]>[number], count: number | null = null): boolean {
    const { number, count: saved }: ClearPlace = KeptTexts.placeIn(row);
    return new ClearPlace(number, count ?? saved).isBefore(ClearPlace.latest(new ClearPlace(Number(row["cleared_number"]), Number(row["cleared_count"])), this.clears.waitingOf(String(row["terminal_id"]))));
  }

  private static placeIn(row: ReturnType<ITerminalDatabase["readAll"]>[number]): ClearPlace {
    return new ClearPlace(Number(row["position"]), Number(row["clear_count"]));
  }

  /** Somebody turns keeping off. Nothing more is kept of the shells that are open now, whatever becomes of the change. */
  public turnOff(isRemote: boolean): void {
    this.unmarked.add(isRemote);
    for (const output of [...this.outputs])
      if (output.isRemote === isRemote)
        output.refuse();
    this.unmark();
  }

  /** A change was saved, or couldn't be. */
  public followSaved(): void {
    this.sweep();
    for (const output of [...this.outputs])
      output.goOnSaving();
  }

  /**
   * The oldest parts go over the limit of a terminal, which shows the texts of several shells together, and over that of all. Only what a terminal showed above its shell in
   * this run is given away, and the shell's own lines: every other text waits to be shown and stays whole. Each terminal keeps its newest part.
   */
  private trim(output: KeptOutput): void {
    let bytes: number = 0;
    const own: readonly TextPart[] = this.partsOf(output);
    const first: number = own.findIndex((t, index) => (bytes += t.bytes) > this.shellBytes && index > 0);
    if (first > 0)
      for (const part of own.slice(first).reverse())
        this.giveAway(part);
    let total: number = Number(this.database.read("SELECT (SELECT COALESCE(SUM(bytes), 0) FROM lines) + " +
      "(SELECT COALESCE(SUM(LENGTH(CAST(records AS BLOB))), 0) FROM screens WHERE text_id IN (SELECT text_id FROM shells WHERE state = 'Over')) AS total")?.["total"]);
    if (total <= this.totalBytes)
      return;
    const giving: readonly TextPart[] = [...this.outputs].filter(t => this.mayGive(t)).flatMap(t => this.partsOf(t).slice(1).reverse()).sort((a, b) => a.age - b.age);
    for (const part of giving) {
      if (total <= this.totalBytes)
        return;
      this.giveAway(part);
      total -= part.bytes;
    }
  }

  /** While the settings that a terminal is kept under change or can't be read, all it has stays. */
  private mayGive({ isRemote, marks }: KeptOutput): boolean {
    const state: KeepingState = this.rules.read(isRemote);
    return !state.isWaiting && KeptTexts.isOf(state, marks);
  }

  /** What may be given away for a terminal, the newest first. Asked anew each time: whose a text is, that its shell ended, and that nobody cleared it. */
  private partsOf({ currentId, above }: KeptOutput): readonly TextPart[] {
    const parts: TextPart[] = [];
    // What stands above goes first, also where it was saved later.
    const add = (part: TextPart): void => void parts.push({ ...part, age: Math.min(part.age, parts.at(-1)?.age ?? part.age) });
    for (const textId of [currentId, ...above]) {
      const row = this.database.read(`SELECT ${KeptTexts.places} WHERE text_id = ? AND is_closed = 0 AND (text_id = ? OR state = 'Over' AND terminal_id = (SELECT terminal_id FROM shells WHERE text_id = ?))`, textId, currentId, currentId);
      if (Object.isUndefined(row) || this.isCleared(row))
        continue;
      const lines: readonly TextPart[] = this.database.readAll("SELECT id, bytes FROM lines WHERE text_id = ? ORDER BY id DESC", textId).map(t => ({ textId, line: Number(t["id"]), bytes: Number(t["bytes"]), age: Number(t["id"]) }));
      const screen = textId === currentId ? undefined : this.database.read("SELECT LENGTH(CAST(records AS BLOB)) AS bytes, after_line FROM screens WHERE text_id = ?", textId);
      if (!Object.isUndefined(screen))
        add({ textId, line: null, bytes: Number(screen["bytes"]), age: Number(screen["after_line"]) + 0.5 });
      for (const line of lines)
        add(line);
    }
    return parts;
  }

  /** The older parts of the text went before it. */
  private giveAway({ textId, line }: TextPart): void {
    if (Object.isNull(line))
      TextRemoval.remove(this.database, "TooLong", [textId]);
    else
      TextRemoval.shorten(this.database, textId, line);
  }

  public report(error: unknown): void {
    if (!this.hasFailed)
      this.log(`The terminals' output could not be kept for the next start: ${FailureText.read(error)}`);
    this.hasFailed = true;
  }
}
