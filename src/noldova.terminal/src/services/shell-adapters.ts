/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import "@noldova/context.core";

import path from "node:path";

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
  private readonly gitBashes: Map<string, IShellAdapter> = new Map<string, IShellAdapter>();
  private readonly isWindows: boolean;

  public constructor(isWindows: boolean) {
    this.isWindows = isWindows;
    this.adapters = new Map<TerminalShellKind, IShellAdapter>([
      [TerminalShellKind.PowerShell, new PowerShellShellAdapter(isWindows)],
      [TerminalShellKind.CommandPrompt, new CommandPromptShellAdapter()],
      [TerminalShellKind.Bash, new PosixShellAdapter(isWindows, null, null, true)],
      [TerminalShellKind.Zsh, new PosixShellAdapter(isWindows, Resources.zshOptionsKeys, Resources.zshFolderKeys, false)],
      [TerminalShellKind.Fish, new FishShellAdapter()]
    ]);
  }

  public of(shell: Shell): IShellAdapter | null {
    if (shell.kind === TerminalShellKind.Bash && this.isWindows)
      return this.ofGitBash(shell.file);
    if (shell.kind !== TerminalShellKind.Wsl)
      return this.adapters.get(shell.kind) ?? null;
    const key: string = JSON.stringify([shell.file, shell.name]);
    const adapter: IShellAdapter = this.distributions.get(key) ?? new WslShellAdapter(shell.file, shell.name);
    this.distributions.set(key, adapter);
    return adapter;
  }

  private ofGitBash(file: string): IShellAdapter {
    const adapter: IShellAdapter = this.gitBashes.get(file) ?? new PosixShellAdapter(true, null, null, true, ShellAdapters.toGitFolder(file));
    this.gitBashes.set(file, adapter);
    return adapter;
  }

  private static toGitFolder(file: string): string | null {
    if (!path.win32.isAbsolute(file) || path.win32.parse(file).root.length < 2)
      return null;
    let folder: string = path.win32.dirname(file);
    if (path.win32.basename(folder).toLowerCase() !== Resources.gitBashProgramFolders[0])
      return null;
    for (const name of Resources.gitBashProgramFolders)
      if (path.win32.basename(folder).toLowerCase() === name)
        folder = path.win32.dirname(folder);
    return folder;
  }
}
