/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { signal, type WritableSignal } from "@angular/core";
import type { JsonValue } from "@noldova/context.json";
import { SettingOption } from "@noldova/desktop.protocol";
import { MenuRowContribution, type IWindowPartContext } from "@noldova/desktop.window";
import { TerminalNames, TerminalShellKind, TerminalShells, type TerminalShell } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";

export class TerminalShellMenu {
  private readonly context: IWindowPartContext;
  private readonly shells: WritableSignal<readonly TerminalShell[] | null> = signal<readonly TerminalShell[] | null>(null);

  public constructor(context: IWindowPartContext) {
    this.context = context;
  }

  public async loadAsync(): Promise<void> {
    try {
      this.shells.set(TerminalShells.fromJson(await this.context.requestAsync(TerminalNames.shellsMethod, null)).shells);
    }
    catch (error) {
      this.shells.set([]);
      this.context.log(Resources.formatShellsFailed(error));
    }
    this.context.refreshSettingOptions(Resources.defaultShellSetting);
  }

  public listRows(): readonly MenuRowContribution[] {
    const chosen: TerminalShell | undefined = this.findDefault();
    return (this.shells() ?? []).filter(t => t.kind !== TerminalShellKind.Ssh).map(t => t === chosen
      ? new MenuRowContribution(Resources.newCommand, {}, Resources.formatDefaultShellRow(t.name),
        Resources.shellKindIcons[t.kind])
      : new MenuRowContribution(Resources.newWithShellCommand, { [Resources.shellIdArgument]: t.id }, t.name,
        Resources.shellKindIcons[t.kind]));
  }

  public sshRows(): readonly MenuRowContribution[] {
    return (this.shells() ?? []).filter(t => t.kind === TerminalShellKind.Ssh)
      .map(t => new MenuRowContribution(Resources.newWithShellCommand, { [Resources.shellIdArgument]: t.id }, t.name, Resources.shellKindIcons[t.kind]));
  }

  public sshCount(): string | null {
    const count: number = (this.shells() ?? []).filter(t => t.kind === TerminalShellKind.Ssh).length;
    return count === 0 ? null : Resources.formatSshCount(count);
  }

  public listOptions(): readonly SettingOption[] | null {
    const shells: readonly TerminalShell[] | null = this.shells();
    if (Object.isNull(shells))
      return null;
    const systemDefault: TerminalShell | undefined = shells.find(t => t.isDefault);
    return [
      new SettingOption(String.empty, Object.isUndefined(systemDefault) ? Resources.systemDefaultShell : Resources.formatSystemDefaultShell(systemDefault.name)),
      ...shells.filter(t => t.kind !== TerminalShellKind.Ssh).map(t => new SettingOption(t.id, t.name))
    ];
  }

  private findDefault(): TerminalShell | undefined {
    const chosen: JsonValue | undefined = this.context.readSetting(Resources.defaultShellSetting);
    const shells: readonly TerminalShell[] = this.shells() ?? [];
    return shells.find(t => t.id === chosen) ?? shells.find(t => t.isDefault);
  }
}
