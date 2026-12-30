/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { signal, type Signal, type WritableSignal } from "@angular/core";
import { Confirmation, type IWindowDialog, type IWindowPartContext } from "@noldova/desktop.window";
import { TerminalNames, type TerminalShell, TerminalShellKind, TerminalShells } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";
import type { MachineFormComponent, MachineDraft } from "../components/machine-form/machine-form.component.ts";
import { SshCommand, type SshTarget } from "./ssh-command.ts";

export type Machine = { readonly id: string; readonly name: string; readonly address: string; readonly port: number | null };

/** The machine a terminal is connected to: a saved one, or where its ssh signed in. */
export type ConnectedMachine = { readonly saved: Machine } | { readonly target: SshTarget };

/** The panel's lists. */
export type MachineSection = "shells" | "machines";

type OpenSections = Readonly<Record<MachineSection, boolean>>;

type OpenTerminal = { readonly sessionId: string; readonly shellId: string; readonly line: string | null };

/** The shells of this computer, the saved machines and the hosts of the SSH settings, as this window sees them. */
export class Machines {
  private static readonly shellIdPrefix: string = "machine-";
  private static readonly tab: string = "[role=tab]";
  private static shared: Machines | null = null;
  private static following: AbortController | null = null;
  private readonly context: IWindowPartContext;
  private isRead: boolean = false;
  private isReadingOpen: boolean = false;
  private hasSections: boolean = false;
  private isAskedAgain: boolean = false;
  private readonly openTerminals: WritableSignal<ReadonlyMap<string, OpenTerminal>> = signal<ReadonlyMap<string, OpenTerminal>>(new Map<string, OpenTerminal>());
  private readonly knownShells: WritableSignal<readonly TerminalShell[]> = signal<readonly TerminalShell[]>([]);
  private readonly knownHosts: WritableSignal<readonly TerminalShell[]> = signal<readonly TerminalShell[]>([]);
  private readonly knownMachines: WritableSignal<readonly Machine[]> = signal<readonly Machine[]>([]);
  private readonly openSections: WritableSignal<OpenSections> = signal<OpenSections>({ shells: true, machines: false });
  public readonly sections: Signal<OpenSections> = this.openSections.asReadonly();
  public readonly shells: Signal<readonly TerminalShell[]> = this.knownShells.asReadonly();
  public readonly hosts: Signal<readonly TerminalShell[]> = this.knownHosts.asReadonly();
  public readonly saved: Signal<readonly Machine[]> = this.knownMachines.asReadonly();

  private constructor(context: IWindowPartContext) {
    this.context = context;
    context.onEvent(TerminalNames.shellsChangedEvent, () => {
      if (this.isRead)
        void this.loadAsync();
    });
  }

  public static get current(): Machines | null {
    return Machines.shared;
  }

  public static serve(context: IWindowPartContext): Machines {
    const machines: Machines = new Machines(context);
    Machines.shared = machines;
    Machines.following?.abort();
    Machines.following = new AbortController();
    // A tab's menu can't wait for an answer, so it's asked when the person points at a tab.
    for (const name of ["pointerover", "pointerdown", "focusin"])
      document.addEventListener(name, t => {
        const [tab, before] = [t.target, t instanceof PointerEvent && name === "pointerover" ? t.relatedTarget : null].map(u => u instanceof Element ? u.closest(Machines.tab) : null);
        if (!Object.isNull(tab) && !Object.isUndefined(tab) && tab !== before)
          void machines.readOpenAsync();
      }, { capture: true, passive: true, signal: Machines.following.signal });
    return machines;
  }

  /** Reads the lists, and again from now on when they change; nothing is read before the panel shows or a tab is pointed at. */
  public async loadAsync(): Promise<void> {
    this.isRead = true;
    try {
      const [shells, saved] = await Promise.all([this.context.requestAsync(TerminalNames.shellsMethod, null), this.context.requestAsync("terminal.machineList", null)]);
      const all: readonly TerminalShell[] = TerminalShells.fromJson(shells).shells;
      this.knownShells.set(all.filter(t => t.kind !== TerminalShellKind.Ssh));
      this.knownHosts.set(all.filter(t => t.kind === TerminalShellKind.Ssh && !t.id.startsWith(Machines.shellIdPrefix)));
      const list = saved as unknown as { readonly machines: readonly Machine[]; readonly sections: OpenSections };
      this.knownMachines.set(list.machines);
      if (!this.hasSections)
        this.openSections.set(list.sections);
      this.hasSections = true;
    }
    catch (error) {
      this.context.log(`The machines couldn't be listed: ${error}`);
    }
  }

  /** Opens or closes a list of the panel, also for the next start. */
  public async openSectionAsync(name: MachineSection, isOpen: boolean): Promise<void> {
    if (this.hasSections && this.openSections()[name] === isOpen)
      return;
    this.openSections.update(t => ({ ...t, [name]: isOpen }));
    await this.context.requestAsync("terminal.machineSection", { name, isOpen });
  }

  /** Null for a terminal that is connected to no machine. */
  public connectionOf(sessionId: string, typed: string | null): ConnectedMachine | null {
    const terminal: OpenTerminal | undefined = this.openTerminals().get(sessionId);
    const opened: Machine | undefined = this.saved().find(t => Machines.shellIdPrefix + t.id === terminal?.shellId);
    if (!Object.isUndefined(opened))
      return { saved: opened };
    const host: TerminalShell | undefined = this.hosts().find(t => t.id === terminal?.shellId);
    const target: SshTarget | null = (Object.isString(terminal?.line) ? SshCommand.readRunning(terminal.line) : null)
      ?? (Object.isNull(typed) ? null : SshCommand.read(typed)) ?? (Object.isUndefined(host) ? null : Machines.targetOf(host));
    if (Object.isNull(target))
      return null;
    const saved: Machine | undefined = this.savedOf(target);
    return Object.isUndefined(saved) ? { target } : { saved };
  }

  public hostOf(shell: TerminalShell): ConnectedMachine {
    const target: SshTarget = Machines.targetOf(shell);
    const saved: Machine | undefined = this.savedOf(target);
    return Object.isUndefined(saved) ? { target } : { saved };
  }

  public async saveOrChangeAsync(connected: ConnectedMachine | null): Promise<void> {
    await (!Object.isNull(connected) && "saved" in connected ? this.editAsync(connected.saved) : this.addAsync(connected?.target ?? null));
  }

  public async openAsync(shellId: string): Promise<void> {
    await this.context.runCommandAsync(Resources.newWithShellCommand, { [Resources.shellIdArgument]: shellId });
  }

  public async openSavedAsync(machine: Machine): Promise<void> {
    await this.openAsync(Machines.shellIdPrefix + machine.id);
  }

  public async addAsync(target: SshTarget | null = null): Promise<void> {
    if (Object.isNull(target)) {
      await this.askAsync(null, { name: "", address: "", port: "", userName: "" }, []);
      return;
    }
    const settings: { readonly hostName: string | null; readonly port: number | null; readonly userName: string | null } | null = await this.context.requestAsync("terminal.machineSettings", { address: target.address })
      .then(t => t as unknown as { readonly hostName: string | null; readonly port: number | null; readonly userName: string | null }, (error: unknown) => {
        this.context.log(`The SSH settings of a machine couldn't be read: ${error}`);
        return null;
      });
    await this.askAsync(null, { name: target.address, address: target.address, port: Machines.portText(target.port ?? settings?.port), userName: target.userName ?? settings?.userName ?? "" },
      target.leftOut, false, settings?.hostName ?? null);
  }

  public async editAsync(machine: Machine): Promise<void> {
    let userName: string = "";
    let isUserLost: boolean = false;
    try {
      const answer: unknown = await this.context.requestAsync("terminal.machineUser", { id: machine.id });
      userName = (answer as { readonly userName: string | null }).userName ?? "";
    }
    catch (error) {
      isUserLost = true;
      this.context.log(`The user name of a saved machine couldn't be read: ${error}`);
    }
    await this.askAsync(machine.id, { name: machine.name, address: machine.address, port: Machines.portText(machine.port), userName }, [], isUserLost);
  }

  public async removeAsync(machine: Machine): Promise<void> {
    if (await this.context.confirmAsync(new Confirmation("Remove this machine?", `${machine.name} goes from the list, with its user name. Terminals that are open stay open.`, "Remove", true)))
      await this.context.requestAsync("terminal.machineRemove", { id: machine.id });
  }

  private async askAsync(id: string | null, draft: MachineDraft, leftOut: readonly string[], isUserLost: boolean = false, hostName: string | null = null): Promise<void> {
    const dialog: IWindowDialog<MachineFormComponent> | null = await this.context.openDialogAsync(
      async () => (await import("../components/machine-form/machine-form.component.ts")).MachineFormComponent, "input");
    const form: MachineFormComponent | undefined = dialog?.componentRef?.instance;
    if (Object.isNull(dialog) || Object.isUndefined(form))
      return;
    form.start(draft, Object.isNull(id), leftOut, isUserLost, hostName);
    form.dismissed.subscribe(() => dialog.close());
    form.saved.subscribe(t => void this.saveAsync(id, t).then(() => dialog.close(), (error: unknown) => form.fail(error)));
  }

  private async saveAsync(id: string | null, draft: MachineDraft): Promise<void> {
    await this.context.requestAsync("terminal.machineSave", { id, name: draft.name, address: draft.address, port: draft.port === "" ? null : Number(draft.port), userName: draft.userName === "" ? null : draft.userName });
    // A new machine is shown, also in a list that was closed.
    if (Object.isNull(id))
      await this.openSectionAsync("machines", true).catch((error: unknown) => this.context.log(`The list of machines couldn't stay open: ${error}`));
  }

  /** Reads which machine each terminal is connected to. */
  public async readOpenAsync(): Promise<void> {
    if (this.isReadingOpen) {
      this.isAskedAgain = true;
      return;
    }
    this.isReadingOpen = true;
    try {
      const [answer] = await Promise.all([this.context.requestAsync("terminal.machinesOpen", null), this.isRead ? null : this.loadAsync()]);
      const { terminals } = answer as unknown as { readonly terminals: readonly OpenTerminal[] };
      const before: ReadonlyMap<string, OpenTerminal> = this.openTerminals();
      if (terminals.length !== before.size || terminals.some(t => before.get(t.sessionId)?.shellId !== t.shellId || before.get(t.sessionId)?.line !== t.line))
        this.openTerminals.set(new Map(terminals.map(t => [t.sessionId, t])));
    }
    catch (error) {
      this.context.log(`The machines the terminals are connected to couldn't be read: ${error}`);
    }
    finally {
      this.isReadingOpen = false;
    }
    if (this.isAskedAgain) {
      this.isAskedAgain = false;
      await this.readOpenAsync();
    }
  }

  /** A name of the SSH settings brings its port along, so there a target without one means the same machine. */
  private savedOf(target: SshTarget): Machine | undefined {
    const isNamed: boolean = this.hosts().some(t => t.name === target.address);
    return this.saved().find(t => t.address === target.address && (t.port === target.port || isNamed && Object.isNull(target.port)));
  }

  private static targetOf(host: TerminalShell): SshTarget {
    return { address: host.name, port: null, userName: null, leftOut: [] };
  }

  private static portText(port: number | null | undefined): string {
    return Object.isNumber(port) ? String(port) : "";
  }
}
