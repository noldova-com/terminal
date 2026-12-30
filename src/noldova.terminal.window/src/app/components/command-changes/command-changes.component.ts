/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { afterRenderEffect, Component, computed, ElementRef, inject, type OutputEmitterRef, type Signal, type WritableSignal, output, signal, viewChild } from "@angular/core";
import { ButtonComponent, ButtonVariant, DialogComponent, DialogSize, DiffViewComponent, type DiffFile } from "@noldova/ui.components.angular";

import { Resources } from "../../../resources.ts";
import type { UndoOutcome } from "../../models/undo-outcome.ts";

@Component({
  selector: "nol-terminal-command-changes",
  templateUrl: "./command-changes.component.html",
  styleUrl: "./command-changes.component.css",
  imports: [ButtonComponent, DialogComponent, DiffViewComponent]
})
export class CommandChangesComponent {
  protected readonly resources: typeof Resources = Resources;
  protected readonly size: DialogSize = DialogSize.Large;
  protected readonly secondary: ButtonVariant = ButtonVariant.Secondary;
  protected readonly isAsking: WritableSignal<boolean> = signal<boolean>(false);
  private readonly undoButton: Signal<ElementRef<HTMLButtonElement> | undefined> = viewChild("undoButton", { read: ElementRef });
  private readonly cancelButton: Signal<ElementRef<HTMLButtonElement> | undefined> = viewChild("cancelButton", { read: ElementRef });
  private readonly panel: Signal<ElementRef<HTMLElement> | undefined> = viewChild("panel", { read: ElementRef });
  private readonly host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private isFocusPlaced: boolean = false;

  public readonly files: WritableSignal<readonly DiffFile[]> = signal<readonly DiffFile[]>([]);
  public readonly cutChanges: WritableSignal<number> = signal<number>(0);
  public readonly folder: WritableSignal<string> = signal<string>("");
  public readonly notes: WritableSignal<readonly string[]> = signal<readonly string[]>([]);
  public readonly changeCount: WritableSignal<number> = signal<number>(0);
  public readonly canUndo: WritableSignal<boolean> = signal<boolean>(false);
  public readonly isUndoing: WritableSignal<boolean> = signal<boolean>(false);
  public readonly outcome: WritableSignal<UndoOutcome | null> = signal<UndoOutcome | null>(null);
  public readonly dismissed: OutputEmitterRef<void> = output<void>();
  public readonly undo: OutputEmitterRef<void> = output<void>();
  public readonly focusesUndo: WritableSignal<boolean> = signal<boolean>(false);
  public readonly isUnknown: WritableSignal<boolean> = signal<boolean>(false);
  public readonly isLoaded: WritableSignal<boolean> = signal<boolean>(false);
  protected readonly isListed: Signal<boolean> = computed(() => this.files().length > 0 || !this.isUnknown());

  public constructor() {
    // The button that was pressed is gone, and a second press of the same key must not answer the question.
    afterRenderEffect(() => this.cancelButton()?.nativeElement.focus());
    afterRenderEffect(() => {
      const button: ElementRef<HTMLButtonElement> | undefined = this.undoButton();
      const panel: ElementRef<HTMLElement> | undefined = this.panel();
      if (!this.isLoaded() || this.isFocusPlaced || Object.isUndefined(panel))
        return;
      this.isFocusPlaced = true;
      const active: Element | null = document.activeElement;
      if (active !== panel.nativeElement && this.host.contains(active))
        return;
      const first: HTMLElement | null = panel.nativeElement.querySelector<HTMLElement>(Resources.diffFileSelector);
      if (this.focusesUndo() && !Object.isUndefined(button))
        button.nativeElement.focus();
      else
        first?.focus();
    });
  }

  protected requestUndo(): void {
    this.isAsking.set(true);
  }

  protected answer(isUndo: boolean): void {
    this.isAsking.set(false);
    if (isUndo)
      this.undo.emit();
  }
}
