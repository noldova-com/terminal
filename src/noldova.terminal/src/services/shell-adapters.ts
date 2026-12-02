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
import { Resources } from "../resources.ts";
import { PosixShellAdapter } from "./posix-shell-adapter.ts";
import { PowerShellShellAdapter } from "./powershell-shell-adapter.ts";

export class ShellAdapters {
  private readonly adapters: ReadonlyMap<TerminalShellKind, IShellAdapter>;

  public constructor(isWindows: boolean) {
    this.adapters = new Map<TerminalShellKind, IShellAdapter>([
      [TerminalShellKind.PowerShell, new PowerShellShellAdapter(isWindows)],
      [TerminalShellKind.Bash, new PosixShellAdapter(isWindows, null, null, true)],
      [TerminalShellKind.Zsh, new PosixShellAdapter(isWindows, Resources.zshOptionsKeys, Resources.zshFolderKeys, false)]
    ]);
  }

  public of(kind: TerminalShellKind): IShellAdapter | null {
    return this.adapters.get(kind) ?? null;
  }
}
