/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Component, computed, DestroyRef, ElementRef, inject, output, signal, viewChild, type OutputEmitterRef, type Signal,
  type WritableSignal } from "@angular/core";
import { IconButtonComponent, TextFieldBoxComponent, TextFieldComponent, TextFieldEndDirective } from "@noldova/ui.components.angular";
import { SearchAddon, type ISearchOptions, type ISearchResultChangeEvent } from "@xterm/addon-search";
import type { IDisposable, Terminal } from "@xterm/xterm";

import { Resources } from "../../../resources.ts";

@Component({
  selector: "nol-terminal-find",
  templateUrl: "./terminal-find.component.html",
  styleUrl: "./terminal-find.component.css",
  imports: [IconButtonComponent, TextFieldBoxComponent, TextFieldComponent, TextFieldEndDirective]
})
export class TerminalFindComponent {
  private readonly field: Signal<ElementRef<HTMLInputElement>> = viewChild.required<string, ElementRef<HTMLInputElement>>("field", { read: ElementRef });
  private readonly results: WritableSignal<ISearchResultChangeEvent | null> = signal<ISearchResultChangeEvent | null>(null);
  private readonly addon: SearchAddon = new SearchAddon({ highlightLimit: Resources.findLimit });
  private terminal: Terminal | null = null;
  private listening: IDisposable | null = null;

  protected readonly resources: typeof Resources = Resources;
  protected readonly text: WritableSignal<string> = signal<string>(String.empty);
  protected readonly isCaseSensitive: WritableSignal<boolean> = signal<boolean>(false);
  protected readonly state: Signal<string> = computed(() => {
    const results: ISearchResultChangeEvent | null = this.results();
    return this.text() === String.empty || Object.isNull(results) ? String.empty : Resources.formatFindState(results.resultIndex, results.resultCount);
  });

  public readonly dismissed: OutputEmitterRef<void> = output<void>();

  public constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.listening?.dispose();
      this.addon.dispose();
      this.terminal?.clearSelection();
    });
  }

  public open(terminal: Terminal): void {
    if (Object.isNull(this.terminal)) {
      this.terminal = terminal;
      terminal.loadAddon(this.addon);
      this.listening = this.addon.onDidChangeResults(t => this.results.set(t));
    }
    const selected: string = terminal.getSelection();
    if (selected !== String.empty && !selected.includes(Resources.lineFeed))
      this.text.set(selected);
    const field: HTMLInputElement = this.field().nativeElement;
    field.value = this.text();
    field.focus();
    field.select();
    this.find(true, true);
  }

  public find(isBackward: boolean, isTyping: boolean = false): void {
    const text: string = this.text();
    if (text === String.empty) {
      this.addon.clearDecorations();
      this.terminal?.clearSelection();
      return;
    }
    const options: ISearchOptions = { caseSensitive: this.isCaseSensitive(), incremental: isTyping && !isBackward, decorations: this.colors() };
    if (isBackward)
      this.addon.findPrevious(text, options);
    else
      this.addon.findNext(text, options);
  }

  protected type(): void {
    this.text.set(this.field().nativeElement.value);
    this.terminal?.clearSelection();
    this.find(true, true);
  }

  protected toggleCase(): void {
    this.isCaseSensitive.update(t => !t);
    // The addon overlooks that only an option changed, and would keep the marks and the count of the last search.
    this.addon.clearDecorations();
    this.terminal?.clearSelection();
    this.find(true, true);
  }

  protected key(event: KeyboardEvent): void {
    if (event.isComposing)
      return;
    if (event.key === Resources.escapeKey)
      this.dismissed.emit();
    // On a button, Enter presses it.
    else if (event.key === Resources.enterKey && event.target === this.field().nativeElement)
      this.find(!event.shiftKey);
    else
      return;
    event.preventDefault();
    event.stopPropagation();
  }

  private colors(): NonNullable<ISearchOptions["decorations"]> {
    const isDark: boolean = getComputedStyle(this.field().nativeElement).colorScheme === Resources.darkScheme;
    const match: string = isDark ? Resources.darkFindMatch : Resources.lightFindMatch;
    const active: string = isDark ? Resources.darkFindActive : Resources.lightFindActive;
    return { matchBackground: match, matchOverviewRuler: match, activeMatchBackground: active, activeMatchColorOverviewRuler: active };
  }
}
