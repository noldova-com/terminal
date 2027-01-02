/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { ClearPlace } from "../models/clear-place.ts";
import type { KeptHeader, KeptText } from "../models/kept-text.ts";
import type { KeptTexts } from "./kept-texts.ts";

/** What a terminal tells of itself with each save. */
export type SavedState = Pick<KeptHeader, "isClosed" | "isRunning" | "running">;

/** Lines that wait for the next save. */
export type WaitingLines = { readonly records: string; readonly bytes: number };

/** A place in the output: a piece of it, such as one command, and how many of its rows were handed over before. */
export type OutputPlace = { readonly piece: number; readonly row: number };

/** Where the playback of a shell that lives on goes on with what is saved of it. */
export interface ReplayPlace {
  /** From here on the playback is saved. */
  readonly start: number;
  /** That is where the last save ended. Else something may be missing in between. */
  readonly isFound: boolean;
  /** A program's clear before this place surely counted already. Any later one counts. */
  readonly counted: number;
}

/** A text, and what a save of it needs. */
export interface TextPlace {
  /** What a save has to name. After a clear the shell's record names another text, so that a save from before it writes nothing. */
  readonly textId: string;
  /** With the clears that the terminal came to, also where they aren't written yet. */
  readonly place: ClearPlace;
  readonly terminalId: string;
  readonly isRemote: boolean;
  /** Names the settings under which it's kept; null while that isn't known. */
  readonly marks: string | null;
}

/** One save, as {@link KeptTexts.save} writes it. */
export interface TextWrite {
  readonly text: TextPlace;
  readonly header: KeptHeader;
  readonly lines: readonly WaitingLines[];
  readonly screen: string;
  /** Of the saved screen that this goes on with; null when none is there. */
  readonly revision: number | null;
  /** `Screen` when the lines and the screen hold the saved screen, `Next` when they follow right behind it, and `Nothing` when something is missing in between. */
  readonly holds: "Screen" | "Next" | "Nothing";
  /** The place in the shell's output up to which this goes, see `ClearMark`. */
  readonly seen: string | null;
}

/**
 * Collects the text of one shell. The lines above the screen wait for the next save, which writes them together with the screen. What can't be saved now waits for the
 * next one too. Every part says where it starts, so a save knows whether it holds the screen that was saved last; where it doesn't, that screen stays and the new text
 * follows behind it.
 *
 * Nothing is taken before {@link begin}, such as while the terminal draws older text. Once somebody turns keeping off, nothing is taken any more, also when it's turned on again.
 */
export class KeptOutput {
  private readonly texts: KeptTexts;
  private text: TextPlace;
  /** The names and numbers of the text after clears by the person that the terminal hasn't come to yet. */
  private readonly nextTexts: { readonly textId: string; readonly number: number }[] = [];
  /** A save was refused, and may not be when the settings are saved. */
  private isLate: boolean = false;
  private hasBegun: boolean = true;
  private isFound: boolean = false;
  private waiting: WaitingLines[] = [];
  private waitingBytes: number = 0;
  /** Where the next part has to start; null before the first one. */
  private next: OutputPlace | null = null;
  private holds: TextWrite["holds"];
  private revision: number | null;
  /** Nothing was saved since the last clear. */
  private isClear: boolean = false;
  private saved: string | null = null;
  private isClosed: boolean = false;
  /** The playback hasn't reached the place up to which a program's clear counted already. */
  private isCounted: boolean = false;
  /** The last save of a shell that is gone, until it's written. */
  private last: (() => void) | null = null;
  private onLate: () => void = () => undefined;

  /** The texts that the terminal shows above this one, the newest first. Only these may give lines away for it. */
  public above: readonly string[] = [];

  /** `revision` is that of the saved screen; null for none. */
  public constructor(texts: KeptTexts, text: TextPlace, revision: number | null = null) {
    this.texts = texts;
    this.text = text;
    this.revision = revision;
    this.holds = Object.isNull(revision) ? "Screen" : "Nothing";
  }

  public get isRemote(): boolean {
    return this.text.isRemote;
  }

  public get terminalId(): string {
    return this.text.terminalId;
  }

  /** The name its shell's record has for the text now. */
  public get currentId(): string {
    return this.nextTexts.at(-1)?.textId ?? this.text.textId;
  }

  /** Names the settings under which it's kept; null while that isn't known, or when nothing is. */
  public get marks(): string | null {
    return this.isClosed ? null : this.text.marks;
  }

  private get isStopped(): boolean {
    return this.isClosed || !this.hasBegun;
  }

  /** Nothing is taken until {@link begin}. `isFound` tells whether that is right where the last save ended, and `isCounted` that a program's clear until {@link countClears} counted already. */
  public wait(isFound: boolean = false, isCounted: boolean = false): void {
    this.hasBegun = false;
    this.isFound = isFound;
    this.isCounted = isCounted;
  }

  /** What comes from here on is saved, behind what is saved already. Tells whether it wasn't before. */
  public begin(): boolean {
    if (this.hasBegun)
      return false;
    this.hasBegun = true;
    this.next = null;
    this.holds = Object.isNull(this.revision) ? "Screen" : this.isFound ? "Next" : "Nothing";
    return true;
  }

  /** Takes lines that left the screen, from `start` up to `end`. */
  public append(records: string, start: OutputPlace, end: OutputPlace): void {
    if (this.isStopped || records === String.empty)
      return;
    this.goOn(start, end);
    const bytes: number = Buffer.byteLength(records, "utf8");
    this.waiting.push({ records, bytes });
    this.waitingBytes += bytes;
    // The next save would leave them out anyway.
    while (this.waiting.length > 1 && this.waitingBytes - this.waiting[0]!.bytes >= this.texts.shellBytes) {
      this.waitingBytes -= this.waiting.shift()!.bytes;
      this.miss();
    }
  }

  private goOn(start: OutputPlace, end: OutputPlace): void {
    if (!Object.isNull(this.next) && (start.piece !== this.next.piece || start.row !== this.next.row))
      this.miss();
    this.next = end;
  }

  /** Something that came before is missing, so what comes holds nothing that is saved. */
  private miss(): void {
    this.holds = "Nothing";
  }

  /** Saves the picture of the screen, which starts at `start`, with the lines that wait. Tells whether nothing is left to save. */
  public save(state: SavedState, screen: string, start: OutputPlace, seen: string | null = null): boolean {
    this.texts.tryAgain();
    if (this.isStopped)
      return false;
    if (Object.isNull(this.text.marks))
      this.text = { ...this.text, marks: this.texts.marksNow(this.isRemote) };
    this.goOn(start, start);
    const content: string = JSON.stringify(state) + screen;
    const hasNothing: boolean = screen === String.empty && this.waiting.length === 0;
    // An empty screen behind the saved one would only end the command that ran there.
    if (content === this.saved && this.waiting.length === 0 || hasNothing && (Object.isNull(this.revision) || this.holds !== "Screen"))
      return true;
    const result = this.texts.save({ text: this.text, header: { ...state, savedAt: Date.now() }, lines: this.waiting, screen, revision: this.revision, holds: this.holds, seen }, this);
    if (result === "Late")
      this.isLate = true;
    if (result === "Off")
      this.refuse();
    if (!Object.isNumber(result))
      return result !== "Late";
    this.empty();
    this.revision = result;
    this.holds = "Screen";
    this.isClear = false;
    this.saved = content;
    return true;
  }

  /** The shell is gone and the terminal goes on with another text. What can't be saved now is saved later. */
  public finish(screen: string, start: OutputPlace, seen: string | null): void {
    const save: () => void = () => {
      if (!this.isClosed && !this.save({ isClosed: true, isRunning: false, running: null }, screen, start, seen))
        this.last = save;
      else
        this.close();
    };
    save();
  }

  /** Writes the last save of a shell that is gone, if it still waits. */
  public tryAgain(): void {
    const { last } = this;
    this.last = null;
    last?.();
  }

  /**
   * The lines above the screen were cleared. When the person did it, the record names another text already, and what comes from now on goes there. When a program did it,
   * what is saved goes here.
   */
  public clear(isByPerson: boolean): void {
    this.empty();
    const next = isByPerson ? this.nextTexts.shift() : undefined;
    if (!Object.isUndefined(next))
      this.moveTo(next.textId, next.number);
    // Without a next name it's the replay that comes to a place the person cleared before.
    else if (!isByPerson && !this.isCounted)
      this.erase();
  }

  /** A program's clear counts from now on. */
  public countClears(): void {
    this.isCounted = false;
  }

  /** The shell's record names its text so from now on. What the terminal still has from before it comes to this clear is saved nowhere. */
  public expect(textId: string, number: number): void {
    this.nextTexts.push({ textId, number });
  }

  /** The record names another text, in which nothing is yet. Nothing that came before is left here. */
  private moveTo(textId: string, number: number): void {
    this.text = { ...this.text, textId, place: new ClearPlace(number, 0) };
    this.beginAnew();
  }

  /** Nothing is saved any more, so all that comes from here on is. */
  private beginAnew(): void {
    this.hasBegun = true;
    this.next = null;
    this.holds = "Screen";
    this.revision = null;
    this.isClear = true;
    this.saved = null;
  }

  private erase(): void {
    // The person cleared it since, and that removed it.
    if (this.isClear || this.nextTexts.length > 0)
      return;
    const { terminalId, place }: TextPlace = this.text;
    this.text = { ...this.text, place: new ClearPlace(place.number, place.count + 1) };
    this.texts.clears.clear(terminalId, this.text.place);
    this.beginAnew();
  }

  private empty(): void {
    this.waiting = [];
    this.waitingBytes = 0;
  }

  /** Something of the text couldn't be read from the terminal, or drawn, so it's missing. */
  public report(error: unknown): void {
    this.isFound = false;
    this.miss();
    this.texts.report(error);
  }

  /** Whether a text that was read for its terminal may still be drawn, see {@link KeptTexts.mayDraw}. */
  public mayDraw(text: KeptText): boolean {
    return this.texts.mayDraw(this.text.terminalId, text);
  }

  /** Runs `onLate` when what couldn't be saved can be saved now. */
  public follow(onLate: () => void): void {
    this.onLate = onLate;
  }

  /** A change of the settings is saved, or couldn't be. */
  public goOnSaving(): void {
    if (this.isLate && !this.isStopped)
      this.onLate();
    this.isLate = false;
  }

  /** Somebody turned keeping off, or the settings aren't the ones it was kept under any more. Nothing is taken from now on; a program's clear still counts. */
  public refuse(): void {
    this.isClosed = true;
    this.last = null;
    this.empty();
    this.texts.release(this);
  }

  /** Nothing is written any more; what is there stays. */
  public close(): void {
    this.texts.tryAgain();
    this.refuse();
  }
}
