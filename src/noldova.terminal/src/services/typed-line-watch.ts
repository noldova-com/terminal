/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { HeldReason } from "../enums/held-reason.ts";
import { InputState } from "../enums/input-state.ts";
import type { EnteredInput } from "../models/entered-input.ts";
import { Resources } from "../resources.ts";

type Line = {
  /** The number of the terminals that may get it, as its first key named them. */
  readonly receivers: number;
  text: string;
  /** Why it stays here, whatever is seen of it: the first reason there was. */
  held: HeldReason | null;
  /** The line before the cursor when its first key was typed; null when there was none to read. */
  start: string | null;
  isOver: boolean;
  hasLooked: boolean;
  isLookWanted: boolean;
  looking: Promise<void> | null;
};

type Waiting = {
  readonly line: Line;
  readonly endsAt: number;
  /** How many line breaks the line itself still has to show. */
  breaks: number;
  readonly settle: (isSeen: boolean) => void;
};

/**
 * Follows the line the person types, and gives it out for other terminals only at its Enter, whole, and only when it was seen: the line before the cursor was what
 * stood there at the first key with exactly the typed text after it. Everything unclear keeps the line back: a key that changes it, such as Tab or an arrow, input
 * from elsewhere, no answer in time, a full-screen program, or any look that tells of hidden input. A shell's marks are no evidence.
 */
export class TypedLineWatch {
  private static readonly nothing: EnteredInput = { line: null, held: null };

  private readonly readLinesAsync: (count: number) => Promise<readonly string[] | null>;
  private readonly milliseconds: number;
  private line: Line | null = null;
  private waiting: Waiting | null = null;

  /** `readLinesAsync` gives the last lines up to the cursor, after all that was received by now; null while a full-screen program draws. */
  public constructor(readLinesAsync: (count: number) => Promise<readonly string[] | null>, milliseconds: number = Resources.echoWaitMilliseconds) {
    this.readLinesAsync = readLinesAsync;
    this.milliseconds = milliseconds;
  }

  /** Whether something was typed since the last Enter or Ctrl+C, so that another line's Enter would end it. */
  public get isBegun(): boolean {
    return !Object.isNull(this.line);
  }

  /** Whether an entered text of several lines is waited for, which a shell may draw again at its Enter and go up for. */
  public get isPasteWaiting(): boolean {
    return this.waiting?.line.text.includes(Resources.enterKey) === true;
  }

  /** Whether each line of the output matters now. */
  public get isWaiting(): boolean {
    return !Object.isNull(this.waiting);
  }

  /**
   * Call it before the input is written, so that the line is read without it. `asksForSecret` tells what the last line of the output looks like, and `readStateAsync`
   * asks the system what the terminal waits for. `receivers` numbers the terminals that would get a line begun now; a line keeps the number of its
   * first key.
   */
  public async typeAsync(data: string, receivers: number, asksForSecret: boolean, readStateAsync: () => Promise<InputState>): Promise<EnteredInput> {
    if (data === Resources.enterKey)
      return this.enterAsync(asksForSecret);
    this.giveUp();
    if (data === Resources.interruptKey) {
      const named: number = this.line?.receivers ?? receivers;
      this.line = null;
      const held: HeldReason | null = asksForSecret ? HeldReason.Secret : await TypedLineWatch.readHeldAsync(readStateAsync);
      return Object.isNull(held) ? { line: { text: String.empty, end: data, receivers: named }, held } : { line: null, held };
    }
    if (Resources.erasingKey.test(data)) {
      if (!Object.isNull(this.line))
        this.line.text = [...this.line.text].slice(0, -1).join(String.empty);
      return { line: null, held: this.line?.held ?? null };
    }
    const line: Line = this.line ?? this.startLine(receivers);
    const text: string | null = TypedLineWatch.textOf(data);
    if (asksForSecret)
      line.held ??= HeldReason.Secret;
    else if (Object.isNull(text))
      line.held ??= data === Resources.tabKey ? HeldReason.Tab : HeldReason.Key;
    line.text += text ?? String.empty;
    if (Resources.enteredLine.test(data))
      this.line = null;
    if (Object.isNull(line.held))
      TypedLineWatch.look(line, readStateAsync);
    return { line: null, held: line.held };
  }

  /** Something was typed that isn't to be shared, by the person, an agent or another terminal's line. */
  public follow(data: string): void {
    this.giveUp();
    if (data === Resources.interruptKey || Resources.enteredLine.test(data))
      this.line = null;
    else if (!Object.isNull(this.line))
      this.line.held ??= HeldReason.Begun;
    else
      this.line = TypedLineWatch.create(0, HeldReason.Begun);
  }

  /** Call it after output was given to the terminal, and before each of its line breaks while {@link isWaiting}, and before the cursor goes up while {@link isPasteWaiting}. */
  public receive(): void {
    if (!Object.isNull(this.waiting))
      this.check(this.waiting);
  }

  /** Call it before each line feed of the output while {@link isWaiting}: what a program prints below the entered line is no evidence for it. */
  public leaveLine(): void {
    const { waiting } = this;
    if (Object.isNull(waiting) || waiting.breaks-- > 0)
      return;
    // After the looks that were asked for before it.
    void this.readLinesAsync(1).then(() => {
      if (this.waiting === waiting)
        waiting.settle(false);
    });
  }

  /** Something may stand on the line that was typed before anyone followed it. */
  public doubt(): void {
    this.giveUp();
    this.line = TypedLineWatch.create(0, HeldReason.Begun);
  }

  /** The shell has ended, and its line with it. */
  public end(): void {
    this.giveUp();
    this.line = null;
  }

  private async enterAsync(asksForSecret: boolean): Promise<EnteredInput> {
    this.giveUp();
    const line: Line | null = this.line;
    this.line = null;
    if (Object.isNull(line))
      return TypedLineWatch.nothing;
    line.isOver = true;
    if (asksForSecret || !Object.isNull(line.held))
      return { line: null, held: line.held ?? HeldReason.Secret };
    if (line.text.length === 0)
      return TypedLineWatch.nothing;
    // Signs that a program can draw to cover others tell nothing.
    if (Resources.coversOnly.test(line.text))
      return { line: null, held: HeldReason.Unseen };
    const endsAt: number = Date.now() + this.milliseconds;
    const isSeen: boolean = await new Promise<boolean>(resolve => {
      const timer: NodeJS.Timeout = setTimeout(() => this.giveUp(), this.milliseconds);
      this.waiting = {
        line, endsAt, breaks: line.text.split(Resources.enterKey).length - 1, settle: t => {
          clearTimeout(timer);
          this.waiting = null;
          resolve(t);
        }
      };
      this.check(this.waiting);
    });
    if (!isSeen)
      return { line: null, held: line.held ?? HeldReason.Unseen };
    const isLate: boolean = await TypedLineWatch.isLateAsync(line.looking, endsAt - Date.now());
    const held: HeldReason | null = line.held ?? (isLate || !line.hasLooked ? HeldReason.Unknown : null);
    return Object.isNull(held) ? { line: { text: line.text, end: Resources.enterKey, receivers: line.receivers }, held } : { line: null, held };
  }

  private startLine(receivers: number): Line {
    const line: Line = TypedLineWatch.create(receivers, null);
    this.line = line;
    void this.readLinesAsync(1).then(t => {
      line.start = t?.[0] ?? null;
    });
    return line;
  }

  private static create(receivers: number, held: HeldReason | null): Line {
    return { receivers, text: String.empty, held, start: null, isOver: false, hasLooked: false, isLookWanted: false, looking: null };
  }

  /** The text that stands on the line after it, with its line breaks when the program takes them as text; null when that isn't sure. */
  private static textOf(data: string): string | null {
    const pasted: string | undefined = Resources.bracketedPaste.exec(data)?.[1];
    return (Object.isUndefined(pasted) ? Resources.plainText : Resources.plainLines).test(pasted ?? data) ? pasted ?? data : null;
  }

  /** One look at a time, and one more after the newest key. */
  private static look(line: Line, readStateAsync: () => Promise<InputState>): void {
    line.isLookWanted = true;
    line.looking ??= (async () => {
      while (line.isLookWanted && !line.isOver) {
        line.isLookWanted = false;
        const held: HeldReason | null = await TypedLineWatch.readHeldAsync(readStateAsync);
        line.held ??= held;
        line.hasLooked = true;
      }
      line.looking = null;
    })();
  }

  private static async readHeldAsync(readStateAsync: () => Promise<InputState>): Promise<HeldReason | null> {
    const state: InputState = await readStateAsync().catch(() => InputState.Unknown);
    return state === InputState.Open ? null : Resources.heldReasons.get(state) ?? HeldReason.Unknown;
  }

  private static async isLateAsync(looking: Promise<void> | null, milliseconds: number): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined = undefined;
    const late: Promise<boolean> = new Promise<boolean>(resolve => timer = setTimeout(() => resolve(true), Math.max(0, milliseconds)));
    const isLate: boolean = await Promise.race([Promise.resolve(looking).then(() => false), late]);
    clearTimeout(timer);
    return isLate;
  }

  private check(waiting: Waiting): void {
    const { line, endsAt } = waiting;
    const typed: readonly string[] = line.text.split(Resources.enterKey);
    void this.readLinesAsync(typed.length).then(shown => {
      if (this.waiting !== waiting || Date.now() > endsAt || Object.isNull(line.start) || Object.isNull(shown) || shown.length !== typed.length)
        return;
      const { start } = line;
      if (typed.every((t, i) => shown[i] === (i === 0 ? start + t : t)))
        waiting.settle(true);
    });
  }

  private giveUp(): void {
    this.waiting?.settle(false);
  }
}
