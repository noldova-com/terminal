/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Component, computed, ElementRef, ErrorHandler, inject, signal, type Signal, type WritableSignal } from "@angular/core";
import { type TerminalShell } from "@noldova/terminal.protocol";
import { ContextMenuTriggerDirective, IconButtonComponent, MenuComponent, MenuItemComponent, SectionHeaderActionDirective, SectionHeaderCaretPosition, SectionHeaderComponent, TooltipDirective } from "@noldova/ui.components.angular";

import { Resources } from "../../../resources.ts";
import { Machines, type Machine, type MachineSection } from "../../services/machines.ts";

/** The shells, and every machine in one list, the saved ones first; a click opens it in a new tab. */
@Component({
  selector: "nol-terminal-machines",
  templateUrl: "./machines.component.html",
  styleUrl: "./machines.component.css",
  imports: [ContextMenuTriggerDirective, IconButtonComponent, MenuComponent, MenuItemComponent, SectionHeaderActionDirective, SectionHeaderComponent, TooltipDirective],
  host: { "(keydown.arrowdown)": "step($event, 1)", "(keydown.arrowup)": "step($event, -1)" }
})
export class MachinesComponent {
  /** A longer name may not fit, so the tooltip has it too. */
  private static readonly shortName: number = 20;
  private readonly host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly errors: ErrorHandler = inject(ErrorHandler);
  private readonly machines: Machines | null = Machines.current;
  protected readonly icons: typeof Resources.shellKindIcons = Resources.shellKindIcons;
  protected readonly caretPosition: SectionHeaderCaretPosition = SectionHeaderCaretPosition.Start;
  protected readonly sections: Signal<Readonly<Record<MachineSection, boolean>>> = computed(() => this.machines?.sections() ?? { shells: true, machines: false });
  protected readonly shells: Signal<readonly TerminalShell[]> = computed(() => this.machines?.shells() ?? []);
  protected readonly saved: Signal<readonly Machine[]> = computed(() => this.machines?.saved() ?? []);
  /** A machine of the SSH settings that is saved too shows once, as the saved one. */
  protected readonly hosts: Signal<readonly TerminalShell[]> = computed(() => this.machines?.hosts().filter(t => !("saved" in (this.machines?.hostOf(t) ?? {}))) ?? []);
  protected readonly chosen: WritableSignal<Machine | null> = signal<Machine | null>(null);
  protected readonly chosenHost: WritableSignal<TerminalShell | null> = signal<TerminalShell | null>(null);
  public constructor() {
    void this.machines?.loadAsync();
  }

  protected addressOf(machine: Machine): string {
    const address: string = Object.isNull(machine.port) ? machine.address : `${machine.address}:${machine.port}`;
    return address === machine.name ? "" : address;
  }

  protected hostTooltipOf(shell: TerminalShell): string {
    return shell.name.length > MachinesComponent.shortName ? `${shell.name}, from your SSH settings` : "From your SSH settings";
  }

  protected open(shell: TerminalShell | null): void {
    if (!Object.isNull(shell))
      this.run(this.machines?.openAsync(shell.id));
  }

  protected openSaved(machine: Machine | null): void {
    if (!Object.isNull(machine))
      this.run(this.machines?.openSavedAsync(machine));
  }

  protected saveHost(): void {
    const host: TerminalShell | null = this.chosenHost();
    if (!Object.isNull(host))
      this.run(this.machines?.saveOrChangeAsync(this.machines.hostOf(host)));
  }

  protected openSection(name: MachineSection, isOpen: boolean): void {
    this.run(this.machines?.openSectionAsync(name, isOpen));
  }

  protected add(): void {
    this.run(this.machines?.addAsync());
  }

  protected edit(machine: Machine | null): void {
    if (!Object.isNull(machine))
      this.run(this.machines?.editAsync(machine));
  }

  protected remove(machine: Machine | null): void {
    if (!Object.isNull(machine))
      this.run(this.machines?.removeAsync(machine));
  }

  protected step(event: Event, by: number): void {
    const rows: readonly HTMLElement[] = [...this.host.querySelectorAll<HTMLElement>(".row")];
    const at: number = rows.indexOf(document.activeElement as HTMLElement);
    if (at < 0)
      return;
    event.preventDefault();
    rows[at + by]?.focus();
  }

  private run(work: Promise<void> | undefined): void {
    work?.catch((error: unknown) => this.errors.handleError(error));
  }
}
