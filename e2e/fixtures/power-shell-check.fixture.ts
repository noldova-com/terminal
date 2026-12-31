/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { spawnSync, type SpawnSyncReturns } from "node:child_process";

import type { Shell } from "../../src/noldova.terminal/src/models/shell.ts";
import { FileSystemReader } from "../../src/noldova.terminal/src/services/file-system.reader.ts";
import { ShellLocator } from "../../src/noldova.terminal/src/services/shell-locator.ts";
import type { OwnHome } from "./own-home.fixture.ts";

/** Makes sure that each PowerShell the app would start takes its profiles and its history from a home, since a computer can have the person's folders at a fixed place. */
export class PowerShellCheck {
  private static readonly script: string =
    "$PROFILE.CurrentUserAllHosts; $PROFILE.CurrentUserCurrentHost; Import-Module PSReadLine; (Get-PSReadLineOption).HistorySavePath";

  /** Checks the very programs the terminal finds with these variables, and returns them. One that doesn't answer isn't safe either. */
  public static async requireAsync(home: OwnHome, source: NodeJS.ProcessEnv): Promise<readonly string[]> {
    const environment: Record<string, string> = home.environmentFrom(source);
    const programs: readonly string[] = await PowerShellCheck.locateAsync(environment);
    for (const program of programs) {
      const { error, status, stdout }: SpawnSyncReturns<string> = spawnSync(program, ["-NoProfile", "-NonInteractive", "-Command", PowerShellCheck.script],
        { encoding: "utf8", env: environment });
      if (!Object.isUndefined(error) || status !== 0)
        throw new Error(`The tests don't start here, since ${program} doesn't say where its profiles and its history are: ${error?.message ?? `exit code ${status}`}`);
      const files: readonly string[] = stdout.split(/\r?\n/u).filter(t => t.length > 0);
      if (files.length !== 3 || files.some(t => !t.toLowerCase().startsWith(home.folder.toLowerCase())))
        throw new Error(`The tests don't start here, since ${program} would run the person's own profiles or write to the person's history: ${files.join(", ")}`);
    }
    return programs;
  }

  private static async locateAsync(environment: Record<string, string>): Promise<readonly string[]> {
    // The runner lists WSL's distributions and Visual Studio's shells, which are no PowerShell of their own.
    const runner = { runAsync: () => Promise.resolve(String.empty), start: () => { throw new Error("Only installed shells are looked for."); } };
    // Windows gives a program its variables in any case, and a plain object doesn't.
    const variables = new Proxy(environment, {
      get: (target, name) => Object.entries(target).find(([t]) => t.toUpperCase() === String(name).toUpperCase())?.[1]
    });
    const locator: ShellLocator = new ShellLocator("win32", process.arch, variables, null, new FileSystemReader(), runner, { write: () => undefined });
    const shells: readonly (Shell | undefined)[] = [await locator.findAsync("pwsh"), await locator.findAsync("powershell")];
    return shells.flatMap(t => Object.isUndefined(t) ? [] : [t.file]);
  }
}
