/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { execFile, type SpawnSyncReturns } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

import type { ICommandRunner } from "../../src/noldova.terminal/src/interfaces/i-command-runner.ts";
import { EnvironmentTools } from "../../src/noldova.terminal/src/models/environment-tools.ts";
import type { Shell } from "../../src/noldova.terminal/src/models/shell.ts";
import { FileSystemWriter } from "../../src/noldova.terminal/src/services/file-system-writer.ts";
import { FileSystemReader } from "../../src/noldova.terminal/src/services/file-system.reader.ts";
import { ShellLocator } from "../../src/noldova.terminal/src/services/shell-locator.ts";
import { WindowsEnvironment } from "../../src/noldova.terminal/src/services/windows-environment.ts";
import type { OwnHome } from "./own-home.fixture.ts";
import { Probe } from "./probe.fixture.ts";

/** Makes sure that each PowerShell the app would start takes its profiles and its history from a home, since a computer can have the person's folders at a fixed place. */
export class PowerShellCheck {
  private static readonly script: string =
    "$PROFILE.CurrentUserAllHosts; $PROFILE.CurrentUserCurrentHost; Import-Module PSReadLine; (Get-PSReadLineOption).HistorySavePath";

  /** Reads the variables Windows keeps for the computer and for the person, as the terminal does. */
  public static readonly registry: ICommandRunner = {
    runAsync: async (file, args, timeout) => (await promisify(execFile)(file, args, { timeout })).stdout,
    start: () => { throw new Error("Windows' variables are only read."); }
  };

  /**
   * Checks the very programs the terminal finds with these variables, and returns them. One that doesn't answer isn't safe either.
   * `registry` runs the program that reads the variables Windows keeps, which the terminal lays over the app's before it starts a shell.
   */
  public static async requireAsync(home: OwnHome, source: NodeJS.ProcessEnv, registry: ICommandRunner = PowerShellCheck.registry): Promise<readonly string[]> {
    const environment: Record<string, string> = home.environmentFrom(source);
    const shellEnvironment: Record<string, string> = await PowerShellCheck.readShellEnvironmentAsync(home, environment, registry);
    const programs: readonly string[] = await PowerShellCheck.locateAsync(environment);
    for (const program of programs) {
      const { error, status, stdout }: SpawnSyncReturns<string> = Probe.run("where its profiles and its history are", program,
        ["-NoProfile", "-NonInteractive", "-Command", PowerShellCheck.script], { env: shellEnvironment });
      if (!Object.isUndefined(error) || status !== 0)
        throw new Error(`The tests don't start here, since ${program} doesn't say where its profiles and its history are: ${error?.message ?? `exit code ${status}`}`);
      const files: readonly string[] = stdout.split(/\r?\n/u).filter(t => t.length > 0);
      if (files.length !== 3 || files.some(t => !t.toLowerCase().startsWith(home.folder.toLowerCase())))
        throw new Error(`The tests don't start here, since ${program} would run the person's own profiles or write to the person's history: ${files.join(", ")}`);
    }
    return programs;
  }

  /** The variables a shell gets from the terminal. */
  private static async readShellEnvironmentAsync(home: OwnHome, environment: Record<string, string>, registry: ICommandRunner): Promise<Record<string, string>> {
    const failures: string[] = [];
    const tools: EnvironmentTools = new EnvironmentTools({ start: () => { throw new Error("Windows' variables are read without a shell."); } }, registry,
      new FileSystemReader(), new FileSystemWriter(), null, path.join(home.environment["LOCALAPPDATA"] ?? home.folder, "Temp"), { isRunning: () => true }, process.pid);
    const read: Readonly<Record<string, string | undefined>> | null = await new WindowsEnvironment(PowerShellCheck.inAnyCase(environment), tools,
      { write: t => { failures.push(t); } }).readAsync();
    if (Object.isNull(read))
      throw new Error(`The tests don't start here, since the variables Windows keeps weren't read: ${failures.join(" ")}`);
    const variables: Record<string, string> = Object.fromEntries(Object.entries(read).flatMap(([t, u]) => Object.isUndefined(u) ? [] : [[t, u]]));
    for (const [name, value] of Object.entries(home.environment)) {
      const kept: string | undefined = Object.entries(variables).find(([t]) => t.toUpperCase() === name)?.[1];
      if (kept?.toLowerCase() !== value.toLowerCase())
        throw new Error(`The tests don't start here, since Windows keeps a ${name} for this computer or person that leads each shell out of the test's home: ${kept}`);
    }
    return variables;
  }

  private static async locateAsync(environment: Record<string, string>): Promise<readonly string[]> {
    // The runner lists WSL's distributions and Visual Studio's shells, which are no PowerShell of their own.
    const runner = { runAsync: () => Promise.resolve(String.empty), start: () => { throw new Error("Only installed shells are looked for."); } };
    const locator: ShellLocator = new ShellLocator("win32", process.arch, PowerShellCheck.inAnyCase(environment), null, new FileSystemReader(), runner, { write: () => undefined });
    const shells: readonly (Shell | undefined)[] = [await locator.findAsync("pwsh"), await locator.findAsync("powershell")];
    return shells.flatMap(t => Object.isUndefined(t) ? [] : [t.file]);
  }

  /** Windows gives a program its variables in any case, and a plain object doesn't. */
  private static inAnyCase(environment: Record<string, string>): Record<string, string> {
    return new Proxy(environment, {
      get: (target, name) => Object.entries(target).find(([t]) => t.toUpperCase() === String(name).toUpperCase())?.[1]
    });
  }
}
