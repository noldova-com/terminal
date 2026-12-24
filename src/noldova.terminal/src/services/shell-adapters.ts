/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import "@noldova/context.core";

import { TerminalShellKind } from "@noldova/terminal.protocol";

import type { IShellAdapter } from "../interfaces/i-shell-adapter.ts";
import type { Shell } from "../models/shell.ts";
import { Resources } from "../resources.ts";
import { CommandPromptShellAdapter } from "./command-prompt-shell-adapter.ts";
import { FishShellAdapter } from "./fish-shell-adapter.ts";
import { PosixShellAdapter } from "./posix-shell-adapter.ts";
import { PowerShellShellAdapter } from "./powershell-shell-adapter.ts";
import { WslShellAdapter } from "./wsl-shell-adapter.ts";

export class ShellAdapters {
  private readonly adapters: ReadonlyMap<TerminalShellKind, IShellAdapter>;
  private readonly distributions: Map<string, IShellAdapter> = new Map<string, IShellAdapter>();

  public constructor(isWindows: boolean) {
    this.adapters = new Map<TerminalShellKind, IShellAdapter>([
      [TerminalShellKind.PowerShell, new PowerShellShellAdapter(isWindows)],
      [TerminalShellKind.CommandPrompt, new CommandPromptShellAdapter()],
      [TerminalShellKind.Bash, new PosixShellAdapter(isWindows, null, null, true)],
      [TerminalShellKind.Zsh, new PosixShellAdapter(isWindows, Resources.zshOptionsKeys, Resources.zshFolderKeys, false)],
      [TerminalShellKind.Fish, new FishShellAdapter()]
    ]);
  }

  public of(shell: Shell): IShellAdapter | null {
    if (shell.kind !== TerminalShellKind.Wsl)
      return this.adapters.get(shell.kind) ?? null;
    const key: string = JSON.stringify([shell.file, shell.name]);
    const adapter: IShellAdapter = this.distributions.get(key) ?? new WslShellAdapter(shell.file, shell.name);
    this.distributions.set(key, adapter);
    return adapter;
  }
}
