/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { computed, signal, untracked, type Signal, type WritableSignal } from "@angular/core";
import { AccentEdgeSide } from "@noldova/desktop.window";

import { Resources } from "../../resources.ts";
import type { ITerminalBroadcastInput } from "../interfaces/i-terminal-broadcast-input.ts";
import type { ITerminalBroadcastTarget } from "../interfaces/i-terminal-broadcast-target.ts";
import type { BroadcastNote } from "../models/broadcast-note.ts";
import type { EnteredInput } from "../models/entered-input.ts";
import type { TerminalTabKey } from "../models/terminal-tab-key.ts";

/** What a terminal waits for, as the runtime reads it from the system. */
export type BroadcastState = { readonly state: string; readonly isRemote: boolean };

type Receivers = { readonly from: string; sessionIds: readonly string[] };

/**
 * Sends what is typed into one terminal to the others picked with it, a whole line at a time: the runtime gives it out at its Enter, once it was seen there as it was
 * typed. What isn't sure stays in its own terminal, and the person is told once a key they typed did. A terminal takes no line while something typed stands there or hidden input is asked for.
 */
export class TerminalBroadcast {
  public static readonly shared: TerminalBroadcast = new TerminalBroadcast();
  public static readonly everyGroup: string = "";
  public static readonly edgeSides: readonly AccentEdgeSide[] = [AccentEdgeSide.Start, AccentEdgeSide.End, AccentEdgeSide.Bottom];

  private readonly typers: Map<string, ITerminalBroadcastInput[]> = new Map<string, ITerminalBroadcastInput[]>();
  private readonly tabs: Map<string, ITerminalBroadcastTarget> = new Map<string, ITerminalBroadcastTarget>();
  private readonly version: WritableSignal<number> = signal<number>(0);
  private readonly manual: WritableSignal<ReadonlySet<string>> = signal<ReadonlySet<string>>(new Set<string>());
  private readonly groups: WritableSignal<ReadonlySet<string>> = signal<ReadonlySet<string>>(new Set<string>());
  private readonly listeners: Set<() => void> = new Set<() => void>();

  /** What came of the last keys, until a key of the next line that isn't kept back. Only something typed sets it, never a terminal's state by itself. */
  private readonly heldNote: WritableSignal<BroadcastNote | null> = signal<BroadcastNote | null>(null);
  private sending: Promise<void> = Promise.resolve();
  /** The terminals that may get a line begun with a number. They can only become fewer, so one picked in the middle of a line gets nothing of it. */
  private readonly receivers: Map<number, Receivers> = new Map<number, Receivers>();
  private lastReceivers: number = 0;
  private readonly warned: WritableSignal<boolean> = signal<boolean>(false);
  private readonly isWindows: boolean = navigator.platform.startsWith(Resources.windowsPlatformPrefix);
  private readAsync: (sessionIds: readonly string[]) => Promise<readonly BroadcastState[]> = () => Promise.reject(new Error("No terminal is there yet."));
  private isLooking: boolean = false;
  private isLookWanted: boolean = false;
  private hasWarned: boolean = false;
  private warning: ReturnType<typeof setTimeout> | undefined = undefined;

  /** What to tell the person once: on Windows, or with a terminal on another computer in the group, only what is shown tells a secret from a line to share. */
  public readonly note: Signal<BroadcastNote | null> = computed(() => this.heldNote() ?? (this.warned() ? Resources.broadcastWarning : null));

  private readonly members: Signal<ReadonlyMap<string, string | null>> = computed(() => {
    this.version();
    const members: Map<string, string | null> = new Map<string, string | null>([...this.typers.keys()].map((t): [string, string | null] => [t, null]));
    for (const target of this.tabs.values()) {
      const sessionId: string | null = target.broadcastSessionId();
      if (!Object.isNull(sessionId) && members.get(sessionId) === null)
        members.set(sessionId, target.broadcastGroup());
    }
    return members;
  });

  public readonly picked: Signal<ReadonlySet<string>> = computed(() => {
    const manual: ReadonlySet<string> = this.manual();
    const groups: ReadonlySet<string> = this.groups();
    const isAll: boolean = groups.has(TerminalBroadcast.everyGroup);
    return new Set<string>([...this.members()].filter(([sessionId, group]) => isAll || manual.has(sessionId) || (!Object.isNull(group) && groups.has(group)))
      .map(([sessionId]) => sessionId));
  });

  public join(sessionId: string, input: ITerminalBroadcastInput): () => void {
    const typers: ITerminalBroadcastInput[] = this.typers.get(sessionId) ?? [];
    typers.push(input);
    this.typers.set(sessionId, typers);
    this.version.update(t => t + 1);
    return () => {
      const left: ITerminalBroadcastInput[] = typers.filter(t => t !== input);
      if (left.length === 0 && this.typers.get(sessionId) === typers) {
        this.typers.delete(sessionId);
        this.version.update(t => t + 1);
        this.prune();
      }
      else
        typers.splice(0, typers.length, ...left);
    };
  }

  public addTab(view: string, instance: string | null, target: ITerminalBroadcastTarget): () => void {
    const key: string = TerminalBroadcast.keyOf(view, instance);
    this.tabs.set(key, target);
    this.version.update(t => t + 1);
    return () => {
      if (this.tabs.get(key) === target) {
        this.tabs.delete(key);
        this.version.update(t => t + 1);
        this.prune();
      }
    };
  }

  public sessionOf(tab: TerminalTabKey | null): string | null {
    return Object.isNull(tab) ? null : this.tabs.get(TerminalBroadcast.keyOf(tab.view, tab.instance))?.broadcastSessionId() ?? null;
  }

  /** `read` asks the runtime what terminals wait for, in the order named. */
  public connect(read: (sessionIds: readonly string[]) => Promise<readonly BroadcastState[]>): void {
    this.readAsync = read;
  }

  /** Enters something into a terminal: `own` does it when it's for this terminal only, and `ask` when its line may go to those picked with it. */
  public enter(sessionId: string, own: () => void, ask: ((receivers: number) => Promise<EnteredInput>) | null): void {
    this.narrow();
    const others: readonly string[] = Object.isNull(ask) ? [] : this.othersOf(sessionId);
    if (Object.isNull(ask) || others.length === 0) {
      own();
      // The note is about a line in another terminal.
      if (!Object.isNull(ask))
        this.tell(null);
      return;
    }
    const answer: Promise<EnteredInput> = TerminalBroadcast.inTimeAsync(ask(this.numberOf(sessionId, others)), Resources.heldInput);
    this.sending = this.sending.then(() => this.sendAsync(sessionId, answer));
  }

  /** Looks whether one of the picked terminals shows another computer, until the person was told. */
  public look(): void {
    if (this.hasWarned || !untracked(() => this.isOn))
      return;
    this.isLookWanted = true;
    if (!this.isLooking)
      void this.lookAsync();
  }

  /** Whether some terminal didn't get what was typed last. */
  public get isHeld(): boolean {
    return !Object.isNull(this.heldNote());
  }

  public isPicked(sessionId: string): boolean {
    return this.picked().has(sessionId);
  }

  public countIn(group: string): number {
    const members: ReadonlyMap<string, string | null> = this.members();
    return group === TerminalBroadcast.everyGroup ? members.size : [...members.values()].filter(t => t === group).length;
  }

  public isGroupOn(group: string): boolean {
    return this.groups().has(group);
  }

  /** Whether one of a group's terminals shares, with whomever it was picked. */
  public isGroupSharing(group: string): boolean {
    const picked: ReadonlySet<string> = this.picked();
    return this.isGroupOn(group) || [...this.members()].some(([sessionId, own]) => own === group && picked.has(sessionId));
  }

  /** Takes a group's terminals out of all sharing; when every terminal shares, it ends for all. */
  public stopGroup(group: string): void {
    const groups: ReadonlySet<string> = untracked(this.groups);
    if (groups.has(TerminalBroadcast.everyGroup)) {
      this.stop();
      return;
    }
    const members: ReadonlyMap<string, string | null> = untracked(this.members);
    this.setPicks(new Set<string>([...untracked(this.manual)].filter(t => members.get(t) !== group)), new Set<string>([...groups].filter(t => t !== group)));
  }

  public toggle(sessionId: string): void {
    const manual: ReadonlySet<string> = untracked(this.manual);
    if (manual.has(sessionId))
      this.setPicks(new Set<string>([...manual].filter(t => t !== sessionId)), untracked(this.groups));
    else if (this.typers.has(sessionId))
      this.setPicks(new Set<string>([...manual, sessionId]), untracked(this.groups));
  }

  public toggleGroup(group: string): void {
    const groups: ReadonlySet<string> = untracked(this.groups);
    if (groups.has(group))
      this.setPicks(untracked(this.manual), new Set<string>([...groups].filter(t => t !== group)));
    else if (untracked(() => this.countIn(group)) > 1)
      this.setPicks(untracked(this.manual), new Set<string>([...groups, group]));
  }

  public pickAll(): void {
    if (!untracked(this.groups).has(TerminalBroadcast.everyGroup))
      this.toggleGroup(TerminalBroadcast.everyGroup);
  }

  public stop(): void {
    if (untracked(() => this.isOn))
      this.setPicks(new Set<string>(), new Set<string>());
  }

  public prune(): void {
    this.narrow();
    const members: ReadonlyMap<string, string | null> = untracked(this.members);
    const joined: string[] = [...untracked(this.manual)].filter(t => members.has(t));
    const manual: ReadonlySet<string> = new Set<string>(joined.length > 1 || joined.length === untracked(this.manual).size ? joined : []);
    const groups: ReadonlySet<string> = new Set<string>([...untracked(this.groups)].filter(t => untracked(() => this.countIn(t)) > 1));
    if (manual.size !== untracked(this.manual).size || groups.size !== untracked(this.groups).size)
      this.setPicks(manual, groups);
  }

  public onChange(listener: () => void): () => void {
    const own: () => void = () => listener();
    this.listeners.add(own);
    return () => void this.listeners.delete(own);
  }

  public get isOn(): boolean {
    return this.manual().size > 0 || this.groups().size > 0;
  }

  public get canPickAll(): boolean {
    return this.members().size > 1;
  }

  private othersOf(sessionId: string): readonly string[] {
    const members: ReadonlyMap<string, string | null> = untracked(this.members);
    const manual: ReadonlySet<string> = untracked(this.manual);
    const groups: ReadonlySet<string> = untracked(this.groups);
    const group: string | null = members.get(sessionId) ?? null;
    const isAll: boolean = groups.has(TerminalBroadcast.everyGroup);
    if (!members.has(sessionId))
      return [];
    return [...members].filter(([other, otherGroup]) => other !== sessionId
      && (isAll || (manual.has(sessionId) && manual.has(other)) || (!Object.isNull(group) && group === otherGroup && groups.has(group)))).map(([other]) => other);
  }

  /** The number that names these receivers for a line begun now. Only a terminal's latest ones are kept: a line begun before more changes than that reaches nobody. */
  private numberOf(sessionId: string, others: readonly string[]): number {
    const own: readonly (readonly [number: number, receivers: Receivers])[] = [...this.receivers].filter(([, t]) => t.from === sessionId);
    const [number, last] = own.at(-1) ?? [];
    if (!Object.isUndefined(number) && last?.sessionIds.length === others.length && others.every(t => last.sessionIds.includes(t)))
      return number;
    for (const [old] of own.slice(0, 1 - Resources.broadcastKeptReceivers))
      this.receivers.delete(old);
    this.receivers.set(++this.lastReceivers, { from: sessionId, sessionIds: others });
    return this.lastReceivers;
  }

  /** Takes out for good who isn't picked with a line's terminal any more, so that picking it again counts from the next line. */
  private narrow(): void {
    for (const [number, receivers] of this.receivers) {
      const others: readonly string[] = this.othersOf(receivers.from);
      receivers.sessionIds = receivers.sessionIds.filter(t => others.includes(t));
      if (receivers.sessionIds.length === 0)
        this.receivers.delete(number);
    }
  }

  private async sendAsync(sessionId: string, answer: Promise<EnteredInput>): Promise<void> {
    const { line, held } = await answer;
    this.narrow();
    const others: readonly string[] = this.othersOf(sessionId);
    if (others.length === 0)
      return;
    if (Object.isNull(line)) {
      this.tell(Object.isNull(held) ? null : Resources.formatBroadcastHeld(held));
      return;
    }
    const receivers: Receivers | undefined = this.receivers.get(line.receivers);
    const entered: readonly (boolean | null)[] = await Promise.all(others.map(async t => {
      const input: ITerminalBroadcastInput | undefined = this.typers.get(t)?.[0];
      return receivers?.from === sessionId && receivers.sessionIds.includes(t) && !Object.isUndefined(input)
        && await TerminalBroadcast.inTimeAsync(input.enterLineAsync(line.text, line.end, Date.now() + Resources.broadcastEnterMilliseconds), null);
    }));
    const missed: number = entered.filter(t => t === false).length;
    const unanswered: number = entered.filter(t => Object.isNull(t)).length;
    if (this.othersOf(sessionId).length > 0)
      this.tell(missed + unanswered === 0 ? null : Resources.formatBroadcastMissed(missed, unanswered));
  }

  private tell(note: BroadcastNote | null): void {
    if (untracked(this.heldNote)?.text === note?.text)
      return;
    this.heldNote.set(note);
    this.raiseChanged();
  }

  private raiseChanged(): void {
    for (const listener of [...this.listeners])
      listener();
  }

  /** No answer in time, or a failure, is the unsure one. */
  private static async inTimeAsync<T, U>(answer: Promise<T>, unsure: U): Promise<T | U> {
    let timer: ReturnType<typeof setTimeout> | undefined = undefined;
    const late: Promise<U> = new Promise<U>(resolve => {
      timer = setTimeout(() => resolve(unsure), Resources.broadcastAnswerMilliseconds);
    });
    try {
      return await Promise.race([answer, late]);
    }
    catch (error: unknown) {
      reportError(error);
      return unsure;
    }
    finally {
      clearTimeout(timer);
    }
  }

  private async lookAsync(): Promise<void> {
    this.isLooking = true;
    try {
      while (this.isLookWanted && !this.hasWarned) {
        this.isLookWanted = false;
        const sharing: readonly string[] = [...untracked(this.picked)].filter(t => this.othersOf(t).length > 0);
        if (sharing.length === 0)
          return;
        this.warnAbout(this.isWindows ? [] : await this.readAsync(sharing).catch(() => []));
        await new Promise<void>(resolve => setTimeout(resolve, Resources.broadcastLookMilliseconds));
      }
    }
    finally {
      this.isLooking = false;
    }
  }

  private warnAbout(states: readonly BroadcastState[]): void {
    if (!untracked(() => this.isOn) || this.hasWarned || !this.isWindows && !states.some(t => t.isRemote))
      return;
    this.hasWarned = true;
    this.warned.set(true);
    this.raiseChanged();
    this.warning = setTimeout(() => this.endWarning(), Resources.broadcastWarningMilliseconds);
  }

  private endWarning(): void {
    clearTimeout(this.warning);
    if (!untracked(this.warned))
      return;
    this.warned.set(false);
    this.raiseChanged();
  }

  private setPicks(manual: ReadonlySet<string>, groups: ReadonlySet<string>): void {
    this.heldNote.set(null);
    this.manual.set(manual);
    this.groups.set(groups);
    this.narrow();
    if (manual.size === 0 && groups.size === 0) {
      this.hasWarned = false;
      this.endWarning();
    }
    else
      this.look();
    this.raiseChanged();
  }

  private static keyOf(view: string, instance: string | null): string {
    return JSON.stringify([view, instance]);
  }
}
