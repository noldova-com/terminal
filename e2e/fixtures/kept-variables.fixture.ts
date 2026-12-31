/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";

import type { ICommandRunner } from "../../src/noldova.terminal/src/interfaces/i-command-runner.ts";
import type { CommandRun } from "../../src/noldova.terminal/src/models/command-run.ts";
import { PowerShellCheck } from "./power-shell-check.fixture.ts";
import { WindowsReaders } from "./windows-readers.fixture.ts";

/**
 * Stands in for the variables Windows keeps for the computer and for the person, so that a test reads and changes none of the real ones. For null, the
 * real program looks for a key that isn't there, and for "no program" the program itself isn't there.
 */
export class KeptVariables implements ICommandRunner {
  private readonly machine: Readonly<Record<string, string>> | null;
  private readonly user: Readonly<Record<string, string>> | "no program" | null;
  private readonly isOpen: boolean;
  /** What ran, in its order. */
  public readonly calls: string[] = [];
  /** The other accounts that could read the folder at each export. */
  public readonly readers: (readonly string[])[] = [];

  /** `isOpen` tells that the folder can't be closed to others. */
  public constructor(machine: Readonly<Record<string, string>> | null, user: Readonly<Record<string, string>> | "no program" | null, isOpen: boolean = false) {
    this.machine = machine;
    this.user = user;
    this.isOpen = isOpen;
  }

  public async runAsync(file: string, args: readonly string[], timeoutMilliseconds: number): Promise<string> {
    const name: string = path.basename(file);
    if (name !== "reg.exe") {
      this.calls.push(name);
      if (this.isOpen)
        throw new Error("The folder stays open to others.");
      return await PowerShellCheck.programs.runAsync(file, args, timeoutMilliseconds);
    }
    const [action = String.empty, key = String.empty, target = String.empty, ...rest]: readonly string[] = args;
    this.calls.push(`${name} ${action}`);
    const variables: Readonly<Record<string, string>> | "no program" | null = key.startsWith("HKLM") ? this.machine : this.user;
    if (variables === "no program")
      return await PowerShellCheck.programs.runAsync(path.join(path.dirname(file), "no-such-program.exe"), args, timeoutMilliseconds);
    if (Object.isNull(variables)) {
      const missing: string = `HKCU\\Software\\noldova-test-${randomUUID()}`;
      return await PowerShellCheck.programs.runAsync(file, action === "export" ? [action, missing, target, ...rest] : [action, missing], timeoutMilliseconds);
    }
    this.readers.push(await WindowsReaders.readNamesAsync(path.dirname(target)));
    const lines: string = Object.entries(variables).map(([t, u]) => `"${t}"="${u.replaceAll("\\", "\\\\")}"\r\n`).join(String.empty);
    await writeFile(target, `\uFEFFWindows Registry Editor Version 5.00\r\n\r\n[${key}]\r\n${lines}`, "utf16le");
    return String.empty;
  }

  public start(): CommandRun {
    throw new Error("Windows' variables are only read.");
  }
}
