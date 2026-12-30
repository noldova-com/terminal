/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { ApplicationRef, createComponent, type ComponentRef, type EnvironmentInjector } from "@angular/core";
import {
  Resources as ProtocolResources,
  TerminalCompletionKind,
  type TerminalCommandDescriptions,
  type TerminalCompletion,
  type TerminalCompletionItem
} from "@noldova/terminal.protocol";
import { CompletionChoice, CompletionListComponent } from "@noldova/ui.components.angular";
import type { IBuffer, IBufferCell, IBufferLine, IDisposable, Terminal } from "@xterm/xterm";

import { Resources } from "../../resources.ts";
import type { CommandSuggestion } from "./command-suggestion.ts";

export class CompletionList {
  private readonly terminal: Terminal;
  private readonly container: HTMLElement;
  private readonly suggestion: CommandSuggestion;
  private readonly log: (message: string) => void;
  private readonly injector: EnvironmentInjector;
  private readonly input: (text: string) => void;
  private readonly subscriptions: readonly IDisposable[];
  private readonly listId: string = crypto.randomUUID();
  private readonly described: Map<string, string | null> = new Map<string, string | null>();
  private readonly closeListener: () => void = (): void => this.close();
  private completer: ((line: string, cursor: number, asksShell: boolean) => Promise<TerminalCompletion>) | null = null;
  private describer: ((names: readonly string[]) => Promise<TerminalCommandDescriptions>) | null = null;
  private shell: number = 0;
  private isEnabled: boolean = true;
  private asked: number = 0;
  private isAsking: boolean = false;
  private isRefreshing: boolean = false;
  private isMatching: boolean = true;
  private askedLine: string = String.empty;
  private replyLine: string = String.empty;
  private needsShell: boolean = false;
  private pressed: readonly TerminalCompletionItem[] | null = null;
  private prefix: string = String.empty;
  private items: readonly TerminalCompletionItem[] = [];
  private shown: readonly TerminalCompletionItem[] = [];
  private active: number = 0;
  private list: ComponentRef<CompletionListComponent> | null = null;
  private choices: readonly CompletionChoice[] = [];

  public constructor(terminal: Terminal, container: HTMLElement, suggestion: CommandSuggestion, log: (message: string) => void,
    injector: EnvironmentInjector, input: (text: string) => void = t => terminal.input(t)) {
    this.terminal = terminal;
    this.input = input;
    this.container = container;
    this.suggestion = suggestion;
    this.log = log;
    this.injector = injector;
    terminal.textarea?.addEventListener(Resources.blurEvent, this.closeListener);
    this.subscriptions = [
      terminal.onData(input => {
        if (this.items.length > 0 && Resources.completionBlank.test(input)) {
          const line: string | null = this.suggestion.readLine();
          if (!Object.isNull(line) && this.suggestion.hasWordBreak(line.slice(this.prefix.length)))
            this.close();
        }
      }),
      terminal.onWriteParsed(() => this.narrow()),
      terminal.onCursorMove(() => this.narrow()),
      terminal.onResize(this.closeListener),
      terminal.onScroll(this.closeListener),
      { dispose: () => terminal.textarea?.removeEventListener(Resources.blurEvent, this.closeListener) }
    ];
  }

  public enable(isEnabled: boolean): void {
    this.isEnabled = isEnabled;
    if (!isEnabled)
      this.close();
  }

  public setCompleter(completer: (line: string, cursor: number, asksShell: boolean) => Promise<TerminalCompletion>): void {
    this.completer = completer;
    this.describer = null;
    this.shell++;
    this.described.clear();
    this.close();
  }

  public setDescriber(describer: (names: readonly string[]) => Promise<TerminalCommandDescriptions>): void {
    this.describer = describer;
  }

  public take(event: KeyboardEvent): boolean {
    if (event.isComposing || event.key === Resources.composingKey)
      return false;
    const isPlain: boolean = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
    const isDown: boolean = event.type === Resources.keyDownEvent;
    const isTab: boolean = isPlain && event.key === Resources.completeKey;
    if (isPlain && (this.isAsking || !this.isMatching) && Resources.completionInsertKeys.includes(event.key)) {
      event.preventDefault();
      return true;
    }
    if (isDown && this.isAsking && !Resources.modifierKeys.includes(event.key))
      this.close();
    if (!Object.isNull(this.list)) {
      if (isPlain &&
        (Resources.completionMoveKeys.includes(event.key) ||
          Resources.completionInsertKeys.includes(event.key) ||
          event.key === Resources.completionCloseKey)) {
        event.preventDefault();
        if (isDown)
          this.press(event.key);
        return true;
      }
      if (isDown && !CompletionList.isTyping(event))
        this.close();
      return false;
    }
    if (!isTab || !this.isEnabled || Object.isNull(this.completer))
      return false;
    const line: string | null = this.suggestion.readLine();
    if (Object.isNull(line) || line.length > ProtocolResources.maximumSuggestionLength)
      return false;
    event.preventDefault();
    if (isDown)
      void this.askAsync(this.completer, line);
    return true;
  }

  public get isOpen(): boolean {
    return !Object.isNull(this.list);
  }

  public close(): void {
    this.asked++;
    this.isAsking = false;
    this.isRefreshing = false;
    this.isMatching = true;
    this.items = [];
    this.shown = [];
    this.active = 0;
    this.pressed = null;
    for (const name of [Resources.activeDescendantAttribute, Resources.controlsAttribute, Resources.expandedAttribute, Resources.autocompleteAttribute])
      this.terminal.textarea?.removeAttribute(name);
    const element: HTMLElement | undefined = this.list?.location.nativeElement;
    this.list?.destroy();
    this.list = null;
    element?.remove();
  }

  public dispose(): void {
    for (const subscription of this.subscriptions)
      subscription.dispose();
    this.close();
  }

  private async askAsync(completer: (line: string, cursor: number, asksShell: boolean) => Promise<TerminalCompletion>, line: string): Promise<void> {
    const asked: number = ++this.asked;
    this.isAsking = true;
    let completion: TerminalCompletion | null = null;
    try {
      completion = await completer(line, line.length, true);
    }
    catch (error) {
      this.log(Resources.formatCompletionFailed(error));
    }
    if (asked !== this.asked)
      return;
    this.isAsking = false;
    if (completion?.isShellTab === true || this.suggestion.readLine() !== line)
      return;
    if (Object.isNull(completion) || completion.items.length === 0 || this.suggestion.needsNativeTab(line.slice(completion.replaceFrom))) {
      this.input(Resources.tabInput);
      return;
    }
    this.show(line, completion);
  }

  private async refreshAsync(completer: (line: string, cursor: number, asksShell: boolean) => Promise<TerminalCompletion>, line: string): Promise<void> {
    const asked: number = ++this.asked;
    this.isRefreshing = true;
    this.askedLine = line;
    let completion: TerminalCompletion | null = null;
    try {
      completion = await completer(line, line.length, false);
    }
    catch (error) {
      this.log(Resources.formatCompletionRefreshFailed(error));
    }
    if (asked !== this.asked)
      return;
    this.isRefreshing = false;
    if (Object.isNull(completion) || completion.items.length === 0) {
      this.close();
      return;
    }
    this.show(line, completion);
  }

  private show(line: string, completion: TerminalCompletion): void {
    this.askedLine = line;
    this.replyLine = line;
    this.prefix = line.slice(0, completion.replaceFrom);
    this.items = completion.items;
    this.needsShell = Resources.completionSyntax.test(line.slice(completion.replaceFrom)) ||
      this.items.some(t => Resources.completionSyntax.test(t.text));
    this.narrow();
  }

  private press(key: string): void {
    if (Resources.completionMoveKeys.includes(key)) {
      const step: number = key === Resources.completionMoveKeys[0] ? -1 : 1;
      this.active = (this.active + step + this.shown.length) % this.shown.length;
      this.render();
    }
    else if (Resources.completionInsertKeys.includes(key)) {
      for (const item of this.shown.slice(this.active, this.active + 1))
        this.insert(item);
    }
    else
      this.close();
  }

  private insert(item: TerminalCompletionItem): void {
    const line: string | null = this.suggestion.readLine();
    if (Object.isNull(line) || !this.matches(item, line))
      return;
    const word: string = line.slice(this.prefix.length);
    if (this.suggestion.needsNativeTab(word))
      return;
    const text: string = item.text.startsWith(word)
      ? item.text.slice(word.length)
      : Resources.eraseInput.repeat([...word].length) + item.text;
    this.close();
    if (text.length > 0)
      this.input(text);
  }

  private narrow(): void {
    if (this.items.length === 0)
      return;
    const line: string | null = this.suggestion.readTyped();
    if (Object.isNull(line) || !line.startsWith(this.prefix)) {
      this.close();
      return;
    }
    const word: string = line.slice(this.prefix.length);
    if (this.suggestion.needsNativeTab(word) || this.suggestion.hasWordBreak(word)) {
      this.close();
      return;
    }
    if (line !== this.askedLine && (!line.startsWith(this.askedLine) || this.needsShell && CompletionList.isComplex(word)) && !Object.isNull(this.completer))
      void this.refreshAsync(this.completer, line);
    const current: TerminalCompletionItem | undefined = this.shown[this.active];
    const shown: readonly TerminalCompletionItem[] = this.items.filter(t => this.matches(t, line));
    this.isMatching = shown.length > 0;
    if (shown.length === 0) {
      if (!this.isRefreshing)
        this.close();
      return;
    }
    this.shown = shown;
    this.active = Object.isUndefined(current) ? 0 : Math.max(shown.findIndex(t => t.text === current.text), 0);
    this.render(line.length - this.prefix.length);
  }

  private static isComplex(word: string): boolean {
    return Resources.completionComplexWord.test(word.replace(Resources.completionOpening, String.empty));
  }

  private matches(item: TerminalCompletionItem, line: string): boolean {
    const word: string = line.slice(this.prefix.length);
    if (this.needsShell) {
      if (line === this.replyLine)
        return true;
      if (CompletionList.isComplex(word))
        return false;
      return item.text.replace(Resources.completionOpening, String.empty).toLocaleLowerCase()
        .startsWith(word.replace(Resources.completionOpening, String.empty).toLocaleLowerCase());
    }
    return line.startsWith(this.prefix) && item.text.toLocaleLowerCase().startsWith(word.toLocaleLowerCase());
  }

  private render(wordLength: number | null = null): void {
    const list: ComponentRef<CompletionListComponent> = this.list ?? this.create();
    if (!Object.isNull(wordLength)) {
      this.choices = this.shown.map(t => new CompletionChoice(t.label, Resources.completionKinds[t.kind], null, null, false, null, this.descriptionOf(t)));
      list.setInput(Resources.completionListInputs.choices, this.choices);
    }
    list.setInput(Resources.completionListInputs.active, this.active);
    list.changeDetectorRef.detectChanges();
    this.terminal.textarea?.setAttribute(Resources.activeDescendantAttribute, CompletionListComponent.optionId(this.listId, this.active));
    this.terminal.textarea?.setAttribute(Resources.controlsAttribute, this.listId);
    this.terminal.textarea?.setAttribute(Resources.expandedAttribute, String(true));
    this.terminal.textarea?.setAttribute(Resources.autocompleteAttribute, Resources.listAutocomplete);
    if (!Object.isNull(wordLength))
      this.place(list, wordLength);
    this.describeNear();
  }

  private descriptionOf(item: TerminalCompletionItem): string | null {
    return item.kind === TerminalCompletionKind.Command ? item.description ?? this.described.get(item.label) ?? null : item.description;
  }

  private describeNear(): void {
    const describer: ((names: readonly string[]) => Promise<TerminalCommandDescriptions>) | null = this.describer;
    const near: readonly TerminalCompletionItem[] = [...this.shown.slice(this.active, this.active + 1),
      ...this.shown.slice(Math.max(this.active - Resources.describedRows + 1, 0), this.active + Resources.describedRows)];
    const names: readonly string[] = [...new Set(near.filter(t => t.kind === TerminalCompletionKind.Command && Object.isNull(t.description)
      && !this.described.has(t.label)).map(t => t.label))];
    if (Object.isNull(describer) || names.length === 0)
      return;
    for (const name of names)
      this.described.set(name, null);
    void this.describeAsync(describer, names);
  }

  private async describeAsync(describer: (names: readonly string[]) => Promise<TerminalCommandDescriptions>, names: readonly string[]): Promise<void> {
    const shell: number = this.shell;
    let answer: TerminalCommandDescriptions;
    try {
      answer = await describer(names);
    }
    catch (error) {
      this.log(Resources.formatDescribeFailed(error));
      return;
    }
    if (shell !== this.shell || answer.items.length === 0)
      return;
    for (const item of answer.items)
      this.described.set(item.name, item.description);
    this.narrow();
  }

  private create(): ComponentRef<CompletionListComponent> {
    const list: ComponentRef<CompletionListComponent> = createComponent(CompletionListComponent, { environmentInjector: this.injector });
    list.setInput(Resources.completionListInputs.listId, this.listId);
    list.setInput(Resources.completionListInputs.label, Resources.completionsLabel);
    list.setInput(Resources.completionListInputs.isCode, true);
    list.instance.chosen.subscribe(t => this.choose(t));
    const element: HTMLElement = list.location.nativeElement;
    element.addEventListener(Resources.completionPressEvent, () => {
      this.pressed = this.shown;
    }, true);
    this.injector.get(ApplicationRef).attachView(list.hostView);
    this.container.append(list.location.nativeElement);
    this.list = list;
    return list;
  }

  private choose(choice: CompletionChoice): void {
    const pressed: readonly TerminalCompletionItem[] | null = this.pressed;
    this.pressed = null;
    const index: number = this.choices.indexOf(choice);
    for (const item of this.shown.slice(index, index + 1)) {
      if (this.isMatching && (Object.isNull(pressed) || pressed[index] === item))
        this.insert(item);
    }
  }

  private place(list: ComponentRef<CompletionListComponent>, wordLength: number): void {
    const element: HTMLElement = list.location.nativeElement;
    const buffer: IBuffer = this.terminal.buffer.active;
    const screen: Element | null = this.container.querySelector(Resources.xtermScreenSelector);
    const line: IBufferLine | undefined = buffer.getLine(buffer.baseY + buffer.cursorY);
    if (Object.isNull(screen) || Object.isUndefined(line))
      return;
    const box: DOMRect = this.container.getBoundingClientRect();
    const cells: DOMRect = screen.getBoundingClientRect();
    const cellWidth: number = cells.width / this.terminal.cols;
    const cellHeight: number = cells.height / this.terminal.rows;
    const cell: IBufferCell = buffer.getNullCell();
    let column: number = buffer.cursorX;
    let remaining: number = wordLength;
    while (column > 0 && remaining > 0) {
      column--;
      line.getCell(column, cell);
      if (cell.getWidth() > 0)
        remaining -= Math.max(cell.getChars().length, 1);
    }
    const left: number = cells.left - box.left + column * cellWidth;
    const above: number = cells.top - box.top + buffer.cursorY * cellHeight;
    const below: number = above + cellHeight;
    const roomBelow: number = box.height - below;
    list.setInput(Resources.completionListInputs.maxHeight, Math.max(roomBelow, above));
    list.changeDetectorRef.detectChanges();
    const size: DOMRect = element.getBoundingClientRect();
    element.style.top = Resources.formatPixels(size.height <= roomBelow || roomBelow >= above ? below : above - size.height);
    element.style.left = Resources.formatPixels(Math.max(Math.min(left, box.width - size.width), 0));
  }

  private static isTyping(event: KeyboardEvent): boolean {
    return !event.altKey && !event.ctrlKey && !event.metaKey && ([...event.key].length === 1 || event.key === Resources.backspaceKey);
  }
}
