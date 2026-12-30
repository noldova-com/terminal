/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Component, output, type OutputEmitterRef, signal, type WritableSignal } from "@angular/core";
import { ButtonComponent, ButtonVariant, DialogComponent, FieldMessageComponent, FieldMessageKind, TextFieldComponent } from "@noldova/ui.components.angular";

/** What the form holds, as the person typed it. */
export type MachineDraft = { readonly name: string; readonly address: string; readonly port: string; readonly userName: string };

/** The form a machine is saved and changed with. */
@Component({
  selector: "nol-terminal-machine-form",
  templateUrl: "./machine-form.component.html",
  styleUrl: "./machine-form.component.css",
  imports: [ButtonComponent, DialogComponent, FieldMessageComponent, TextFieldComponent]
})
export class MachineFormComponent {
  protected readonly secondary: ButtonVariant = ButtonVariant.Secondary;
  protected readonly errorKind: FieldMessageKind = FieldMessageKind.Error;
  protected readonly draft: WritableSignal<MachineDraft> = signal<MachineDraft>({ name: "", address: "", port: "", userName: "" });
  protected readonly isNew: WritableSignal<boolean> = signal(true);
  protected readonly isSaving: WritableSignal<boolean> = signal(false);
  protected readonly leftOut: WritableSignal<string> = signal("");
  protected readonly isUserLost: WritableSignal<boolean> = signal(false);
  protected readonly hostName: WritableSignal<string | null> = signal<string | null>(null);
  protected readonly failure: WritableSignal<string | null> = signal<string | null>(null);
  public readonly dismissed: OutputEmitterRef<void> = output<void>();
  public readonly saved: OutputEmitterRef<MachineDraft> = output<MachineDraft>();

  public start(draft: MachineDraft, isNew: boolean, leftOut: readonly string[], isUserLost: boolean, hostName: string | null): void {
    this.hostName.set(hostName);
    this.draft.set(draft);
    this.isNew.set(isNew);
    this.leftOut.set(leftOut.join("  "));
    this.isUserLost.set(isUserLost);
  }

  public fail(error: unknown): void {
    this.isSaving.set(false);
    this.failure.set(`It couldn't be saved: ${error instanceof Error ? error.message : String(error)}`);
  }

  protected type(field: keyof MachineDraft, event: Event): void {
    this.draft.update(t => ({ ...t, [field]: (event.target as HTMLInputElement).value }));
    this.failure.set(null);
  }

  protected save(event: Event): void {
    event.preventDefault();
    if (this.isSaving())
      return;
    const typed: MachineDraft = this.draft();
    const address: string = typed.address.trim();
    const draft: MachineDraft = { name: typed.name.trim() || address, address, port: typed.port.trim(), userName: typed.userName.trim() };
    this.failure.set(MachineFormComponent.problemOf(draft));
    if (!Object.isNull(this.failure()))
      return;
    this.isSaving.set(true);
    this.saved.emit(draft);
  }

  private static problemOf(draft: MachineDraft): string | null {
    if (draft.address === "")
      return "Type the machine's address, such as db.example.com.";
    if (!/^[\p{L}\p{N}_.:%[\]][\p{L}\p{N}_.:%[\]-]*$/u.test(draft.address))
      return "The address can't have spaces or signs such as @ or /. The user name has its own field.";
    if (draft.port !== "" && (!/^\d{1,5}$/u.test(draft.port) || Number(draft.port) < 1 || Number(draft.port) > 65_535))
      return "The port must be a number from 1 to 65535.";
    return draft.userName.startsWith("-") || /\p{Cc}/u.test(draft.userName) ? "The user name can't start with a hyphen." : null;
  }
}
