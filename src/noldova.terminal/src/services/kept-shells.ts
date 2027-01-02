/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IModuleLog } from "@noldova/desktop.runtime";

import { ShellState } from "../enums/shell-state.ts";
import type { IPtySpawner } from "../interfaces/i-pty-spawner.ts";
import type { AttachedPty } from "../models/attached-pty.ts";
import { KeptShell } from "../models/kept-shell.ts";
import type { KeptText } from "../models/kept-text.ts";
import type { ListedShell, ListedShells } from "../models/listed-shells.ts";
import type { SavedTerminal } from "../models/saved-terminal.ts";
import type { ShellRecord } from "../models/shell-record.ts";
import { Resources } from "../resources.ts";
import { ClearMark } from "./clear-mark.ts";
import { FailureText } from "./failure-text.ts";
import type { KeptOutput, ReplayPlace } from "./kept-output.ts";
import type { KeptTexts } from "./kept-texts.ts";
import type { ForgottenTerminal, ShellRecords } from "./shell-records.ts";

/** The records of one terminal, by what may be done with each. */
export interface ShellsOfTab {
  /** Shells that run in the terminal host that answered. The first one is the one to show. */
  readonly living: readonly ShellRecord[];
  /** Shells that surely ended and whose text the terminal may still show, the older first. */
  readonly over: readonly ShellRecord[];
  /** Shells that may still run where nobody can reach them. Nothing of them is shown or changed. */
  readonly uncertain: readonly ShellRecord[];
}

/**
 * What a terminal shows above its shell: the joined texts of its ended ones. `isRemote` tells whether any comes from another machine, and `isWaiting` whether something is
 * saved that isn't shown while a shell may still run: that shell's text, or an older one.
 */
export interface OlderTexts {
  readonly text: KeptText | null;
  readonly isRemote: boolean;
  readonly isWaiting: boolean;
}

/**
 * The only place that talks with the terminal host about the shells that live on, and the only one that changes their records. It ends a shell for two reasons: the
 * person closed it, or the settings keep none. It counts one as ended only when its own host says so, or when a full answer doesn't name it and no other host can
 * run. A failed or missing answer, a lost connection, a reconnect or a quit says nothing: then the shell and its text stay, and are looked at again later.
 */
export class KeptShells {
  private readonly spawner: IPtySpawner;
  private readonly records: ShellRecords;
  private readonly texts: KeptTexts | null;
  private readonly log: IModuleLog;
  private readonly released: (shellId: string) => void;
  /** The shells of this run, which learn from an answer which host has them. */
  private readonly shells: Map<string, KeptShell> = new Map<string, KeptShell>();
  /** The last question for the list. The next one waits until its answer is used, so that no old answer counts for what started since. */
  private asking: Promise<unknown> = Promise.resolve();
  /** The shells that the answer on its way may count as ended. One that starts meanwhile leaves them, since that answer can't know it. */
  private settledIds: Set<string> = new Set<string>();
  /** The last thing asked of each shell, for which the next one waits. */
  private readonly asked: Map<string, Promise<unknown>> = new Map<string, Promise<unknown>>();
  /** The terminals that are closed while that isn't written yet, each with what tries it again. */
  private readonly unforgotten: Map<string, () => void> = new Map<string, () => void>();
  /** The shells that are being ended because the close of their terminal was written only later. */
  private readonly lateEnds: Set<Promise<boolean>> = new Set<Promise<boolean>>();

  /** `released` hears of each shell that is surely gone. */
  public constructor(spawner: IPtySpawner, records: ShellRecords, texts: KeptTexts | null, log: IModuleLog, released: (shellId: string) => void) {
    this.spawner = spawner;
    this.records = records;
    this.texts = texts;
    this.log = log;
    this.released = released;
    texts?.clears.follow(() => {
      this.sweep();
      this.forgetAgain();
    });
  }

  /** Asks the terminal host for its shells and takes the answer in. Rejects when it gives none, and then nothing is changed. */
  public askAsync(): Promise<ListedShells> {
    const asking: Promise<ListedShells> = this.asking.then(() => this.askNowAsync());
    this.asking = asking.catch(() => undefined);
    return asking;
  }

  private async askNowAsync(): Promise<ListedShells> {
    this.settledIds = new Set<string>([...this.shells.values()].filter(t => !t.isStarting).map(t => t.record.id));
    const answer: ListedShells = await this.spawner.listLastingAsync();
    const over: readonly ShellRecord[] = this.records.settle({ hostId: answer.hostId, keys: answer.shells.map(t => t.key), mayOthersRun: answer.mayOthersRun }, this.settledIds);
    for (const record of over)
      this.letGo(record.id);
    for (const shell of this.shells.values())
      if (shell.livesOn && Object.isNull(shell.hostId) && answer.shells.some(t => t.key === shell.record.key))
        shell.hostId = answer.hostId;
    return answer;
  }

  /** Waits for what is asked now. */
  public async settledAsync(): Promise<void> {
    await this.asking;
  }

  /** All records; null when they can't be read. */
  public list(): readonly ShellRecord[] | null {
    try {
      return this.records.list();
    }
    catch (error: unknown) {
      this.log.write(Resources.formatSavedTerminalsUnreadable(FailureText.read(error)));
      return null;
    }
  }

  /** The shell is only just starting, or something is asked of it now, such as its end. */
  public isBusy(record: ShellRecord): boolean {
    return this.asked.has(record.id) || this.shells.get(record.id)?.isNew === true;
  }

  /** The records of a terminal after `answer`; null for none. */
  public static ofTerminal(terminal: SavedTerminal, records: readonly ShellRecord[], answer: ListedShells | null): ShellsOfTab {
    const own: readonly ShellRecord[] = records.filter(t => t.terminalId === terminal.sessionId);
    const mayRun: readonly ShellRecord[] = own.filter(t => t.state !== ShellState.Over);
    const living: readonly ShellRecord[] = mayRun.filter(t => !t.isClosed && KeptShells.isIn(t, answer));
    return {
      living: [...living].reverse().sort((a, b) => Number(b.id === terminal.shownShell) - Number(a.id === terminal.shownShell)),
      over: own.filter(t => t.state === ShellState.Over && !t.isClosed && !t.place.isBefore(terminal.clearedUpTo)),
      uncertain: mayRun.filter(t => !t.isClosed && !KeptShells.isIn(t, answer))
    };
  }

  private static isIn(record: ShellRecord, answer: ListedShells | null): boolean {
    return !Object.isNull(answer) && !Object.isNull(record.hostId) && record.hostId === answer.hostId && answer.shells.some(t => t.key === record.key);
  }

  /** Its host named it as one that ended. */
  public static hasExited(record: ShellRecord, answer: ListedShells | null): boolean {
    return KeptShells.isIn(record, answer) && answer!.shells.some(t => t.key === record.key && t.hasExited);
  }

  /** The shells a host named that no record knows. */
  public static withoutRecord(records: readonly ShellRecord[], answer: ListedShells): readonly ListedShell[] {
    return answer.shells.filter(t => !records.some(u => u.key === t.key && u.state !== ShellState.Over && (Object.isNull(u.hostId) || u.hostId === answer.hostId)));
  }

  /**
   * The next shell of a terminal, with a text of its own. `before` is the one until now, after a restart in this run; its text is written to its end by whoever has it
   * open. Null when nothing could be written: then nothing is kept of it.
   */
  public begin(terminalId: string, before: KeptShell | null = null, isRemote: boolean = false): KeptShell | null {
    const next: ShellRecord | null = this.records.begin(terminalId, before?.record ?? null, before?.hostId ?? null, isRemote);
    const record: ShellRecord | null = next ?? (Object.isNull(before) ? null : this.records.begin(terminalId, null, null, before.record.isRemote));
    if (Object.isNull(record))
      return null;
    const shell: KeptShell = new KeptShell(record, null);
    if (!Object.isNull(before) && !Object.isNull(next)) {
      before.livesOn = false;
      if (this.isOver(before))
        this.shells.delete(before.record.id);
    }
    this.shells.set(record.id, shell);
    return shell;
  }

  /** The start of a saved terminal's shell failed. Its record goes, unless the shell may run after all; everything older stays. */
  public async discardAsync(shell: KeptShell): Promise<void> {
    await this.settledAsync();
    if (this.list()?.some(t => t.id === shell.record.id && t.state === ShellState.Over) === true)
      this.remove(shell.record);
  }

  /** Right before the shell starts. Gives its key in the terminal host, or null when that couldn't be written: then it must not live on. */
  public start(shell: KeptShell, nonce: string | null): string | null {
    if (!this.records.start(shell.record, nonce, shell.output?.marks ?? null))
      return null;
    this.settledIds.delete(shell.record.id);
    shell.isStarting = true;
    shell.livesOn = true;
    return shell.record.key;
  }

  /** Its start is over, whether it runs or not. Asks the host, which makes its record sure. */
  public async startedAsync(shell: KeptShell): Promise<void> {
    shell.isStarting = false;
    try {
      await this.askAsync();
    }
    catch (error: unknown) {
      // Until a host says that it has the shell, this run can still write its record, and the next one finds it.
      this.log.write(Resources.formatLastingListFailed(FailureText.read(error)));
    }
  }

  /**
   * Takes a shell that lives on into a terminal, which has to have its row or gets it in the same write, by `saveRow`. Its text comes along unless the terminal it was in is gone or was cleared since: then nothing it
   * printed so far is played back, now or later. Null when it isn't there any more.
   */
  public async attachAsync(record: ShellRecord, terminal: SavedTerminal, answer: ListedShells, onlyRunning: boolean = false, saveRow: () => boolean = () => true): Promise<{ readonly shell: KeptShell; readonly attached: AttachedPty } | null> {
    const hostId: string = record.hostId!;
    const taken: { record?: ShellRecord; replay?: ReplayPlace } = {};
    // Only once the host answered, all at one moment: the terminal can be cleared while it's asked.
    const attached: AttachedPty | null = await this.spawner.attachAsync(record.key, hostId, (replay, isTruncated) => {
      const isSeen: boolean = this.records.isSeen(record);
      const isSaved: boolean = isSeen && this.texts?.isSaved(record.id) === true;
      const seen: string | null = this.texts?.readSeen(record.id) ?? null;
      const placed: ShellRecord | null = this.records.place(record, hostId, terminal.sessionId, KeptShells.markOf(replay), saveRow);
      if (Object.isNull(placed))
        throw new Error("its record could not be written");
      const discarded: number = isSeen ? ClearMark.findDiscarded(placed.cleared, replay, isTruncated) : replay.length;
      taken.record = placed;
      taken.replay = KeptShells.placeIn(replay, isTruncated, discarded, isSaved, seen);
      return discarded;
    }, onlyRunning);
    if (Object.isNull(attached)) {
      await this.askAgainAsync(record, hostId);
      return null;
    }
    const shell: KeptShell = this.take(taken.record!, answer);
    shell.replay = taken.replay!;
    return { shell, attached };
  }

  /**
   * Where a playback goes on with what is saved of its shell, without its first `discarded` signs. A place that is only likely, in one that lost its start, can cost some
   * lines twice or a gap, so it's good enough to go on saving from. It says neither that a program's clear before it counted, for which it
   * has to be proven, nor which command runs there.
   */
  private static placeIn(replay: string, isTruncated: boolean, discarded: number, isSaved: boolean, seen: string | null): ReplayPlace {
    const proven: number | null = ClearMark.prove(seen, replay, isTruncated);
    const found: number | null = proven ?? (isTruncated ? ClearMark.find(seen, replay, isTruncated) : null);
    const start: number = isSaved ? found ?? replay.length : 0;
    return { start: Math.max(0, start - discarded), isFound: !Object.isNull(found), counted: Math.max(0, (proven ?? 0) - discarded) };
  }

  /** Whether any text of the terminal comes from another machine. So it is while nobody can say. */
  public isRemote(terminalId: string): boolean {
    return this.list()?.some(t => t.terminalId === terminalId && t.isRemote) !== false;
  }

  /** Takes a shell nobody has a record of. Nobody gets to see what it printed so far, and nothing of it is kept: nobody knows under which settings it started. */
  public async adoptAsync(listed: ListedShell, terminal: SavedTerminal, answer: ListedShells, saveRow: () => boolean): Promise<{ readonly shell: KeptShell; readonly attached: AttachedPty } | null> {
    let mark: string = String.empty;
    const attached: AttachedPty | null = await this.spawner.attachAsync(listed.key, answer.hostId!, replay => {
      mark = KeptShells.markOf(replay);
      return replay.length;
    }, true);
    if (Object.isNull(attached)) {
      await this.endUnknownAsync(listed, answer, true);
      return null;
    }
    const record: ShellRecord | null = this.records.adopt(terminal.sessionId, answer.hostId!, listed.key, mark, saveRow);
    if (Object.isNull(record))
      throw new Error("its record could not be written");
    return { shell: this.take(record, answer), attached };
  }

  private take(record: ShellRecord, answer: ListedShells): KeptShell {
    const shell: KeptShell = new KeptShell(record, answer.hostId);
    this.shells.set(record.id, shell);
    return shell;
  }

  private static markOf(replay: string): string {
    const mark: ClearMark = new ClearMark();
    mark.discard(replay);
    return mark.toText();
  }

  /**
   * The person cleared the terminal. This one write removes all that is saved from before it. Tells whether it was written; if not, nothing is cleared.
   */
  public clear(terminalId: string, shell: KeptShell | null, mark: string): boolean {
    let removed: readonly ShellRecord[] | null;
    if (Object.isNull(shell)) {
      removed = this.records.clearTerminal(terminalId);
      if (Object.isNull(removed))
        return false;
    }
    else {
      const written = this.records.clear(shell.record, shell.hostId, mark);
      if (Object.isNull(written))
        return false;
      shell.record = written.record;
      ({ removed } = written);
      this.moveText(shell, t => shell.output?.expect(t, written.record.place.number));
    }
    for (const record of removed)
      this.letGo(record.id);
    return true;
  }

  /** The shell's record names another text, since what the terminal still has can be from before the clear. Without that name nothing more of it is kept. */
  private moveText(shell: KeptShell, move: (textId: string) => void): void {
    const textId: string | null = this.texts?.idOf(shell.record.id) ?? null;
    if (Object.isNull(textId))
      shell.output?.close();
    else
      move(textId);
  }

  /** Keeps the text of a shell from now on. `before` is the terminal's shell until now, after a restart in this run. Where it may still run, nothing above it is given away for its text. */
  public open(shell: KeptShell, livedOn: boolean = false, before: KeptShell | null = null): void {
    shell.output = this.texts?.open(shell.record, livedOn) ?? null;
    if (!Object.isNull(shell.output) && !Object.isNullOrUndefined(before?.output) && this.isOver(before))
      shell.output.above = [before.output.currentId, ...before.output.above];
  }

  /** Its record says that it ended, or is gone. Not when the records can't be read. */
  private isOver({ record }: KeptShell): boolean {
    return this.list()?.every(t => t.id !== record.id || t.state === ShellState.Over) ?? false;
  }

  /** For a saved terminal whose shell has no record, so that a program's clear counts there too. */
  public openUnkept(terminalId: string, isRemote: boolean): KeptOutput | null {
    return this.texts?.openUnkept(terminalId, isRemote) ?? null;
  }

  /** Before the terminals of the last run open: removes what has nothing left to show. */
  public sweep(): void {
    for (const record of this.records.sweep())
      this.letGo(record.id);
  }

  /**
   * The texts of a terminal's ended shells that stand above its next shell, or above `shown`, which lives on. The newest ones are joined, back to the first shell of which
   * something isn't certain: that it ended, or what it printed. So no text is ever shown in another order than it was printed. What is left out stays and waits. Everything
   * is read at one moment; if that fails, there is none.
   */
  public readOlder(terminalId: string, shells: ShellsOfTab | null, shown: ShellRecord | null = null): OlderTexts {
    const none: OlderTexts = { text: null, isRemote: false, isWaiting: false };
    // Also for a new terminal, which has none: a crash after this one must not bring back what was closed before.
    this.tryAgain();
    if (Object.isNull(shells) || Object.isNull(this.texts))
      return none;
    const over: ReadonlySet<string> = new Set<string>(shells.over.map(t => t.id));
    try {
      const { found, empty, isWaiting } = this.records.readTogether(() => {
        const own: readonly ShellRecord[] = this.records.list().filter(t => t.terminalId === terminalId && !t.isClosed);
        const place: number = own.findIndex(t => t.id === shown?.id);
        return this.readNewest(place < 0 ? own : own.slice(0, place), over);
      });
      // Nothing is saved of these. Where something is that only isn't shown now, the record stays.
      for (const record of empty)
        this.remove(record);
      const records = found.flatMap(t => t.text.records);
      const isRemote: boolean = found.some(t => t.record.isRemote);
      return records.length === 0 ? { text: null, isRemote, isWaiting } : { text: { header: found.findLast(t => t.text.records.length > 0)!.text.header, records, under: found.flatMap(t => t.text.under) }, isRemote, isWaiting };
    }
    catch (error: unknown) {
      this.log.write(Resources.formatKeptTextUnreadable(terminalId, FailureText.read(error)));
      return none;
    }
  }

  private readNewest(own: readonly ShellRecord[], over: ReadonlySet<string>):
    { readonly found: readonly { readonly record: ShellRecord; readonly text: KeptText }[]; readonly empty: readonly ShellRecord[]; readonly isWaiting: boolean } {
    const found: { readonly record: ShellRecord; readonly text: KeptText }[] = [];
    const empty: ShellRecord[] = [];
    let isWaiting: boolean = false;
    for (const [index, record] of [...own.entries()].reverse()) {
      if (!over.has(record.id)) {
        isWaiting = own.slice(0, index + 1).some(t => this.texts!.has(t.id));
        break;
      }
      let text: KeptText | null;
      try {
        text = this.texts!.read(record.id);
      }
      catch (error: unknown) {
        this.log.write(Resources.formatKeptTextUnreadable(record.terminalId, FailureText.read(error)));
        break;
      }
      if (Object.isNull(text))
        empty.push(record);
      else
        found.unshift({ record, text });
    }
    return { found, empty, isWaiting };
  }

  /**
   * The person closed a terminal, or with `isByPerson` false the window it stood in. In one write its row and its shells that ended go, and the one it shows counts as
   * closed: nothing of it is shown from now on, and once its end is sure, all that is saved of it goes. Another shell of the terminal that may still run isn't what
   * the person closed: it stays, and is shown in a tab of its own once its host answers. Where only the window went, such a shell keeps the row too, for its text.
   */
  public async closeAsync(terminalId: string, shell: KeptShell | null, isByPerson: boolean, stopAsync: () => Promise<boolean>): Promise<void> {
    this.forgetBy(terminalId, () => {
      const forgotten: ForgottenTerminal | null = this.records.forgetTerminal(terminalId, shell?.record ?? null, shell?.hostId ?? null, isByPerson);
      if (!Object.isNull(shell) && !Object.isNullOrUndefined(forgotten?.closed))
        shell.record = { ...shell.record, isClosed: true };
      return forgotten;
    });
    shell?.output?.close();
    this.forgetAgain();
    if (shell?.livesOn !== true) {
      await stopAsync();
      return;
    }
    await this.endAsync(shell, stopAsync);
  }

  /** The same for a terminal that isn't open. The shell it showed last is ended where its host can be reached. */
  public async closeLeftAsync(terminal: SavedTerminal, hostId: string | null): Promise<void> {
    const endAsync = (closed: ShellRecord): Promise<boolean> => this.endLeftAsync(closed, hostId);
    const closed: ShellRecord | null = this.forgetBy(terminal.sessionId, () => this.records.forgetTerminal(terminal.sessionId, null, hostId, true), t => this.followLateEnd(endAsync(t)));
    if (!Object.isNull(closed))
      await endAsync(closed);
  }

  /** Forgets a terminal that nobody closed by hand. Gives the shell it showed if that is marked as closed. */
  public forget(terminalId: string, isByPerson: boolean = false, shown: ShellRecord | null = null, hostId: string | null = null): ShellRecord | null {
    return this.forgetBy(terminalId, () => this.records.forgetTerminal(terminalId, shown, hostId, isByPerson));
  }

  /**
   * What can't be written now is tried again once a clear that waited is written, as the next terminal opens and as the app ends, so that no closed tab comes back.
   * `onClosed` gets the shell that it showed when that is marked as closed only then.
   */
  private forgetBy(terminalId: string, write: () => ForgottenTerminal | null, onClosed: (closed: ShellRecord) => void = () => undefined): ShellRecord | null {
    const forgotten: ForgottenTerminal | null = write();
    if (Object.isNull(forgotten)) {
      this.unforgotten.set(terminalId, () => {
        const closed: ShellRecord | null = this.forgetBy(terminalId, write, onClosed);
        if (!Object.isNull(closed))
          onClosed(closed);
      });
      return null;
    }
    this.unforgotten.delete(terminalId);
    for (const record of forgotten.removed)
      this.letGo(record.id);
    return forgotten.closed;
  }

  /** The terminal opens again, such as in another window, so that it was closed before counts no more. */
  public reopen(terminalId: string): void {
    this.unforgotten.delete(terminalId);
  }

  private forgetAgain(): void {
    for (const forget of [...this.unforgotten.values()])
      forget();
  }

  /** Tries again what couldn't be written before. */
  public tryAgain(): void {
    this.texts?.tryAgain();
    this.forgetAgain();
  }

  /** The last try of this run, before its database closes. It waits until the shells whose close is written only now, or was late before, were ended too. */
  public async finishAsync(): Promise<void> {
    this.tryAgain();
    // What one of them writes may bring the next.
    while (this.lateEnds.size > 0)
      await Promise.allSettled(this.lateEnds);
  }

  private followLateEnd(ending: Promise<boolean>): void {
    this.lateEnds.add(ending);
    const remove = (): void => void this.lateEnds.delete(ending);
    ending.then(remove, remove);
  }

  /**
   * Ends a shell. `stopAsync` ends it over its own connection; where that one says nothing, its terminal host is asked. Tells whether it surely ended; until then its
   * record stays as it is.
   */
  public endAsync(shell: KeptShell, stopAsync: () => Promise<boolean>): Promise<boolean> {
    return this.inTurnAsync(shell.record.id, async () => {
      let hasStopped: boolean;
      try {
        hasStopped = await stopAsync();
      }
      catch (error: unknown) {
        if (await this.askOfAsync(shell, false))
          return true;
        throw error;
      }
      if (!hasStopped)
        return await this.askOfAsync(shell, true);
      this.finish(shell.record, shell.hostId);
      return true;
    });
  }

  /** Ends a shell in the host that named it, which no terminal of this run has. With `onlyEnded` it only lets go of one that ended by itself. */
  public endLeftAsync(record: ShellRecord, hostId: string | null, onlyEnded: boolean = false): Promise<boolean> {
    return this.inTurnAsync(record.id, () => this.forgetAsync(record, hostId, onlyEnded));
  }

  /** The same for a shell no record knows. */
  public async endUnknownAsync(listed: ListedShell, answer: ListedShells, onlyEnded: boolean = false): Promise<boolean> {
    try {
      const isGone: boolean = await this.spawner.forgetAsync(listed.key, answer.hostId, onlyEnded);
      if (isGone)
        this.released(listed.key);
      return isGone;
    }
    catch (error: unknown) {
      this.log.write(Resources.formatLastingForgetFailed(listed.key, FailureText.read(error)));
      return false;
    }
  }

  /** The shell was seen to exit: tells whether its host says so too. */
  public hasEndedAsync(shell: KeptShell): Promise<boolean> {
    return this.inTurnAsync(shell.record.id, () => this.askOfAsync(shell, true));
  }

  /** Removes a record that is over and has no text. Of one that may still run nothing is removed. */
  public remove(record: ShellRecord, hostId: string | null = null): void {
    if (this.records.remove(record, hostId))
      this.letGo(record.id);
  }

  private async askOfAsync(shell: KeptShell, onlyEnded: boolean): Promise<boolean> {
    // Its start may not be sure yet, and then no host is known to ask.
    if (shell.livesOn && Object.isNull(shell.hostId))
      await this.askAsync().catch((error: unknown) => this.log.write(Resources.formatLastingListFailed(FailureText.read(error))));
    return !shell.livesOn || await this.forgetAsync(shell.record, shell.hostId, onlyEnded);
  }

  private async askAgainAsync(record: ShellRecord, hostId: string): Promise<void> {
    await this.inTurnAsync(record.id, () => this.forgetAsync(record, hostId, true));
  }

  private async forgetAsync(record: ShellRecord, hostId: string | null, onlyEnded: boolean): Promise<boolean> {
    if (Object.isNull(hostId))
      return false;
    try {
      const isGone: boolean = await this.spawner.forgetAsync(record.key, hostId, onlyEnded);
      if (isGone)
        this.finish(record, hostId);
      return isGone;
    }
    catch (error: unknown) {
      this.log.write(Resources.formatLastingForgetFailed(record.terminalId, FailureText.read(error)));
      return false;
    }
  }

  /** It surely ended. What the person closed goes, and the rest is its terminal's from now on. */
  private finish(record: ShellRecord, hostId: string | null): void {
    if (record.isClosed)
      this.remove(record, hostId);
    else if (this.records.end(record, hostId))
      this.letGo(record.id);
  }

  private letGo(shellId: string): void {
    const shell: KeptShell | undefined = this.shells.get(shellId);
    if (!Object.isUndefined(shell)) {
      shell.livesOn = false;
      shell.record = { ...shell.record, state: ShellState.Over };
      this.shells.delete(shellId);
    }
    this.released(shellId);
  }

  private async inTurnAsync(shellId: string, workAsync: () => Promise<boolean>): Promise<boolean> {
    const before: Promise<unknown> | undefined = this.asked.get(shellId);
    const work: Promise<boolean> = Object.isUndefined(before) ? workAsync() : before.then(workAsync, workAsync);
    this.asked.set(shellId, work);
    try {
      return await work;
    }
    finally {
      if (this.asked.get(shellId) === work)
        this.asked.delete(shellId);
    }
  }
}
