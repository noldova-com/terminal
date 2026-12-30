/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalCommandEnded, TerminalCommandStarted, TerminalInputEdge, TerminalNames } from "@noldova/terminal.protocol";
import type { IWindowPartContext } from "@noldova/desktop.window";
import type { IBuffer, IDisposable, IMarker, Terminal } from "@xterm/xterm";

import { CommandTokenKind } from "../enums/command-token-kind.ts";
import { CommandLineTokens } from "./command-line-tokens.ts";
import type { CommandSuggestion } from "./command-suggestion.ts";
import type { CompletionList } from "./completion-list.ts";
import { LocalAi, type LocalAiAnswer, type LocalAiQuestion, type LocalAiState } from "./local-ai.ts";
import { PromptNote, type NotePart } from "./prompt-note.ts";

type Failure = { readonly command: string; readonly exitCode: number };

/** What stands under the prompt: something that goes when the line changes, or the work on a question. The words are what Esc brings back. */
type Standing = { readonly line: string; readonly words: string; readonly isWritten: boolean };

/**
 * ⌘ Enter at a prompt: the model on this Mac writes a command from the person's words, or says why the last command failed and writes a corrected one.
 * It only writes; Enter is the person's. Until the model is downloaded, this follows nothing.
 */
export class PromptHelp {
  private static readonly quietMilliseconds: number = 150;
  private static readonly writtenMilliseconds: number = 1500;
  private static readonly maximumLines: number = 60;
  private static readonly maximumNameLength: number = 24;
  private static readonly backspace: string = "\x7f";
  /** Ended well, or ended or paused by the person: 128 and the number of a signal like Ctrl+C or Ctrl+Z. */
  private static readonly quietCodes: ReadonlySet<number> = new Set([0, 130, 131, 141, 143, 145, 146, 147, 148]);
  private static readonly starters: ReadonlySet<string> = PromptHelp.wordsOf("show list find what what's whats why how which where when who delete remove create make give count display tell compress extract zip unzip check search rename copy move go change can could please i is are does do add install uninstall update upgrade download convert print open close stop kill free clean empty undo revert commit push pull switch build run sort replace get turn start write save merge compare");
  private static readonly smallWords: ReadonlySet<string> = PromptHelp.wordsOf("the a an to in of my all me this that these those and or for with into here it its are is than bigger larger biggest largest files folder folders last every each which there by from on");
  /** Commands that take a sentence. */
  private static readonly sayers: ReadonlySet<string> = PromptHelp.wordsOf("echo printf say git man cat grep ssh sudo claude codex");
  private readonly context: IWindowPartContext;
  private readonly terminal: Terminal;
  private readonly suggestion: CommandSuggestion;
  private readonly completions: CompletionList;
  private readonly type: (text: string) => void;
  private readonly sessionId: () => string;
  private readonly note: PromptNote;
  private readonly stops: (() => void)[] = [];
  private isOn: boolean = false;
  private timer: ReturnType<typeof setTimeout> | undefined = undefined;
  private started: string | null = null;
  private failure: Failure | null = null;
  private output: string = "";
  private edges: IMarker[] = [];
  private asking: AbortController | null = null;
  private standing: Standing | null = null;
  private writtenAt: number = 0;

  public constructor(context: IWindowPartContext, terminal: Terminal, container: HTMLElement, suggestion: CommandSuggestion, completions: CompletionList, type: (text: string) => void,
    sessionId: () => string) {
    this.context = context;
    this.terminal = terminal;
    this.suggestion = suggestion;
    this.completions = completions;
    this.type = type;
    this.sessionId = sessionId;
    this.note = new PromptNote(terminal, container);
  }

  /** Follows the terminal while the model is there. */
  public enable(isOn: boolean): void {
    this.isOn = isOn;
    this.reset();
    if (isOn)
      this.follow();
    else
      this.unfollow();
  }

  public reset(): void {
    this.started = null;
    this.failure = null;
    this.output = "";
    this.forgetEdges();
    this.leave();
  }

  public dispose(): void {
    this.reset();
    this.unfollow();
  }

  /** The shell's marks: after a prompt, the first end is where a command's output starts, the second where it ends. */
  public mark(edge: TerminalInputEdge, isLive: boolean): void {
    if (!this.isOn)
      return;
    if (edge === TerminalInputEdge.End) {
      this.leave();
      if (isLive && this.edges.length < 2)
        this.edges.push(this.terminal.registerMarker(0));
    }
    else if (edge === TerminalInputEdge.Start) {
      this.output = isLive ? this.readOutput() : "";
      this.forgetEdges();
      this.refreshSoon();
    }
  }

  public take(event: KeyboardEvent): boolean {
    if (event.type !== "keydown" || event.isComposing || event.altKey || event.ctrlKey || event.shiftKey || this.completions.isOpen)
      return false;
    const isAsked: boolean = event.key === "Enter" && event.metaKey && this.ask();
    const isLeft: boolean = event.key === "Escape" && !event.metaKey && this.back();
    if (isAsked || isLeft)
      event.preventDefault();
    return isAsked || isLeft;
  }

  private follow(): void {
    if (this.stops.length > 0)
      return;
    const subscriptions: readonly IDisposable[] = [this.terminal.onWriteParsed(() => this.refreshSoon()), this.terminal.onCursorMove(() => this.refreshSoon()),
      this.terminal.onScroll(() => this.note.place()), this.terminal.onResize(() => this.refreshSoon())];
    this.stops.push(...subscriptions.map(t => () => t.dispose()),
      this.context.onEvent(TerminalNames.commandStartedEvent, t => {
        const started: TerminalCommandStarted = TerminalCommandStarted.fromJson(t);
        if (started.sessionId !== this.sessionId())
          return;
        this.started = started.command;
        this.failure = null;
      }),
      this.context.onEvent(TerminalNames.commandEndedEvent, t => {
        const { sessionId, exitCode } = TerminalCommandEnded.fromJson(t);
        if (sessionId !== this.sessionId())
          return;
        this.failure = Object.isNull(this.started) || Object.isNull(exitCode) || PromptHelp.quietCodes.has(exitCode) ? null : { command: this.started, exitCode };
        this.started = null;
        this.refreshSoon();
      }));
  }

  private unfollow(): void {
    clearTimeout(this.timer);
    for (const stop of this.stops.splice(0))
      stop();
  }

  /** Whether there was something to ask, or a word to say about it. */
  private ask(): boolean {
    const line: string | null = this.suggestion.readLine();
    const state: LocalAiState | null = LocalAi.state();
    if (Object.isNull(line) || state?.canRun !== true)
      return false;
    if (!Object.isNull(this.asking))
      return true;
    if (!state.isThere)
      this.say(line, [{ text: Object.isNull(state.got) ? "Local AI can write this as a command. It's off until you download it." : "Local AI is still downloading." },
        { text: "Open settings", press: () => LocalAi.openSettings() }]);
    else if (this.suggestion.hasTextBehind())
      this.say(line, [{ text: "Move the cursor to the end of the line first." }]);
    else if (line.trim().length > 0)
      void this.askAsync(line, { words: line.trim() });
    else if (!Object.isNull(this.failure))
      void this.askAsync(line, { ...this.failure, output: this.output });
    else
      this.say(line, [{ text: "Type what you want in your own words, then press ⌘↩." }]);
    return true;
  }

  private async askAsync(line: string, question: LocalAiQuestion): Promise<void> {
    const asking: AbortController = new AbortController();
    this.leave();
    this.asking = asking;
    this.standing = { line, words: line, isWritten: false };
    this.note.show([[{ text: "Local AI is thinking…" }, { text: "esc  Stop", press: () => void this.back() }]], true);
    let answer: LocalAiAnswer | null = null;
    try {
      answer = await LocalAi.askAsync(this.sessionId(), question, asking.signal);
    }
    catch (error) {
      if (!asking.signal.aborted)
        this.context.log(`The local AI didn't answer: ${error instanceof Error ? error.message : error}`);
    }
    if (this.asking !== asking)
      return;
    this.asking = null;
    if (this.suggestion.readLine() !== line)
      this.leave();
    else if (Object.isNull(answer))
      this.say(line, [{ text: "Local AI didn't answer. Press ⌘↩ to try again." }]);
    else
      this.answer(line, answer, "words" in question);
  }

  private answer(line: string, { command, does, why, marks }: LocalAiAnswer, isFromWords: boolean): void {
    const back: NotePart = { text: isFromWords ? "esc  Your words back" : "esc  Clear", press: () => void this.back() };
    const reasons: readonly (readonly NotePart[])[] = why === "" ? [] : [[{ text: why }]];
    if (command === "") {
      this.standing = { line, words: line, isWritten: false };
      this.note.show(why === "" ? [[{ text: "Local AI knows no command for this. Try other words." }]] : reasons, false);
      return;
    }
    this.standing = { line: command, words: line, isWritten: true };
    this.writtenAt = Date.now();
    this.type(PromptHelp.backspace.repeat([...line].length) + command);
    const warnings: readonly NotePart[] = marks.map(t => ({ text: t, isWarning: true })), rest: readonly NotePart[] = [...does === "" ? [] : [{ text: does }], back];
    this.note.show([...reasons, ...marks.length > 1 && does !== "" ? [warnings, rest] : [[...warnings, ...rest]]], false);
  }

  private say(line: string, parts: readonly NotePart[]): void {
    this.leave();
    this.standing = { line, words: line, isWritten: false };
    this.note.show([parts], false);
    this.follow();
  }

  /** Stops the question, or takes the written command back. False when nothing stands there. */
  private back(): boolean {
    const standing: Standing | null = this.standing;
    if (Object.isNull(standing))
      return false;
    const line: string = this.suggestion.readLine() ?? "";
    if (Object.isNull(this.asking) && line.trim() === "")
      this.failure = null;
    this.leave();
    if (standing.isWritten) {
      this.failure = null;
      this.type(PromptHelp.backspace.repeat([...line].length) + standing.words);
    }
    this.terminal.focus();
    this.refreshSoon();
    return true;
  }

  private leave(): void {
    this.asking?.abort();
    this.asking = null;
    this.standing = null;
    this.writtenAt = 0;
    this.note.hide();
    if (!this.isOn)
      this.unfollow();
  }

  private refreshSoon(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh(), PromptHelp.quietMilliseconds);
  }

  private refresh(): void {
    const line: string | null = this.suggestion.readLine();
    if (!Object.isNull(this.standing)) {
      if (line === this.standing.line)
        this.writtenAt = 0;
      else if (Date.now() - this.writtenAt > PromptHelp.writtenMilliseconds)
        this.leave();
      this.note.place();
    }
    if (!Object.isNull(this.standing) || !this.isOn)
      return;
    const offer: string | null = Object.isNull(line) || this.completions.isOpen ? null
      : line.trim() === "" ? !Object.isNull(this.failure) && this.output !== "" ? `${PromptHelp.nameOf(this.failure.command)} failed. Press ⌘↩ to see why` : null
        : PromptHelp.isSentence(line) ? "Write this as a command  ⌘↩" : null;
    if (Object.isNull(offer))
      this.note.hide();
    else
      this.note.show([[{ text: offer, press: () => {
        this.ask();
        this.terminal.focus();
      } }]], true);
  }

  private readOutput(): string {
    const [start, end] = this.edges;
    const buffer: IBuffer = this.terminal.buffer.active;
    if (Object.isUndefined(start) || Object.isUndefined(end) || end.isDisposed)
      return "";
    const lines: string[] = [];
    for (let row: number = Math.max(0, start.line, end.line - PromptHelp.maximumLines); row < end.line; row++) {
      const line = buffer.getLine(row);
      const text: string = line?.translateToString(true) ?? "";
      if (line?.isWrapped === true && lines.length > 0)
        lines.push(lines.pop() + text);
      else
        lines.push(text);
    }
    return lines.join("\n").trim();
  }

  private forgetEdges(): void {
    for (const edge of this.edges.splice(0))
      edge.dispose();
  }

  /** The program a command runs, without its folder; of several, the first one with "…". */
  private static nameOf(command: string): string {
    const text: string = command.trim().replace(/^sudo\s+(?=[^-\s])/, "");
    const names: readonly string[] = CommandLineTokens.read(text, false, false).filter(t => t.kind === CommandTokenKind.Command).map(t => text.slice(t.start, t.end));
    const name: string = (names[0] ?? text.split(/\s/)[0] ?? "").replace(/["']/g, "").replace(/^.*\/(?=.)/, "");
    return (name.length > PromptHelp.maximumNameLength ? `${name.slice(0, PromptHelp.maximumNameLength - 1)}…` : name) + (names.length > 1 ? " …" : "");
  }

  private static wordsOf(text: string): ReadonlySet<string> {
    return new Set(text.split(" "));
  }

  private static isSentence(line: string): boolean {
    const text: string = line.trim();
    const words: readonly string[] = text.toLowerCase().split(/\s+/);
    const [first = ""] = words;
    if (words.length < 3 || /[|<>=$`{}\\]/.test(text) || words.some(t => t.startsWith("-")) || /[./:~]/.test(first) || PromptHelp.sayers.has(first))
      return false;
    const small: number = words.filter(t => PromptHelp.smallWords.has(t.replace(/[?,.!]+$/, ""))).length;
    return text.endsWith("?") || small >= 2 || small === 1 && PromptHelp.starters.has(first);
  }
}
