/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import path from "node:path";

import type { IModuleLog } from "@noldova/desktop.runtime";
import { TerminalCommandDescription, TerminalCommandDescriptions, TerminalShellKind } from "@noldova/terminal.protocol";

import { CommandFailedException } from "../exceptions/command-failed.exception.ts";
import type { ICommandRunner } from "../interfaces/i-command-runner.ts";
import type { IShellAdapter } from "../interfaces/i-shell-adapter.ts";
import { DescribeGroup } from "../models/describe-group.ts";
import { KnownDescription } from "../models/known-description.ts";
import type { ProgramCall } from "../models/program-call.ts";
import { Resources } from "../resources.ts";

export class CommandDescriber {
  private readonly runner: ICommandRunner;
  private readonly log: IModuleLog;
  private readonly known: Map<string, KnownDescription> = new Map<string, KnownDescription>();

  public constructor(runner: ICommandRunner, log: IModuleLog) {
    this.runner = runner;
    this.log = log;
  }

  public async describeAsync(kind: TerminalShellKind, program: string, names: readonly string[],
    environment: Readonly<Record<string, string>>, adapter: IShellAdapter | null = null): Promise<TerminalCommandDescriptions> {
    const asked: readonly string[] = [...new Set(names)].filter(t => Resources.describedNamePattern.test(t));
    const isWindowsShell: boolean = kind === TerminalShellKind.PowerShell || kind === TerminalShellKind.CommandPrompt;
    const isWsl: boolean = kind === TerminalShellKind.Wsl && !Object.isNull(adapter);
    if (!isWindowsShell && !isWsl && kind !== TerminalShellKind.Bash && kind !== TerminalShellKind.Zsh && kind !== TerminalShellKind.Fish)
      return new TerminalCommandDescriptions([]);
    const now: number = Date.now();
    const groups: DescribeGroup[] = [];
    const pending: readonly Promise<TerminalCommandDescription | null>[] = asked.map(async name => {
      const description: string | null = await this.describeOneAsync(kind, program, now, groups, name);
      return Object.isNull(description) ? null : new TerminalCommandDescription(name, description);
    });
    const shellEnvironment: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(environment)
      .filter(([t]) => t !== Resources.bashStartupVariable));
    for (let lane: number = 0; lane < Resources.whatisRuns; lane++)
      void this.runAsync(groups.filter((_t, i) => i % Resources.whatisRuns === lane), kind, program, shellEnvironment, isWsl ? adapter : null);
    const items: readonly (TerminalCommandDescription | null)[] = await Promise.all(pending);
    return new TerminalCommandDescriptions(items.flatMap(t => Object.isNull(t) ? [] : [t]));
  }

  private describeOneAsync(kind: TerminalShellKind, program: string, now: number, groups: DescribeGroup[], name: string): Promise<string | null> {
    const isWindowsShell: boolean = kind === TerminalShellKind.PowerShell || kind === TerminalShellKind.CommandPrompt;
    const perRun: number = isWindowsShell ? Number.POSITIVE_INFINITY : Resources.whatisNamesPerRun;
    const owned: ReadonlyMap<string, string> | null = kind === TerminalShellKind.PowerShell
      ? Resources.powerShellDescriptions
      : kind === TerminalShellKind.CommandPrompt ? Resources.commandPromptDescriptions : null;
    const own: string | undefined = owned?.get(name.toLowerCase());
    if (!Object.isUndefined(own))
      return Promise.resolve(own);
    const key: string = JSON.stringify([kind, program, isWindowsShell ? name.toLowerCase() : name]);
    const known: KnownDescription | undefined = this.known.get(key);
    if (!Object.isUndefined(known) && known.isFresh(now))
      return known.description;
    let group: DescribeGroup | undefined = groups.at(-1);
    if (Object.isUndefined(group) || group.names.length === perRun) {
      group = new DescribeGroup();
      groups.push(group);
    }
    group.names.push(name);
    const entry: KnownDescription = new KnownDescription(group.answer.promise.then(t => {
      if (!Object.isNull(t))
        return t.get(name) ?? null;
      entry.failedAt = Date.now();
      return null;
    }, (error: unknown) => {
      this.known.delete(key);
      throw error;
    }));
    this.known.set(key, entry);
    return entry.description;
  }

  private async runAsync(groups: readonly DescribeGroup[], kind: TerminalShellKind, program: string,
    environment: Readonly<Record<string, string>>, wsl: IShellAdapter | null): Promise<void> {
    for (const group of groups) {
      try {
        group.answer.resolve(await this.lookUpAsync(kind, program, group.names, environment, wsl));
      }
      catch (error: unknown) {
        group.answer.reject(error);
      }
    }
  }

  private async lookUpAsync(kind: TerminalShellKind, program: string, names: readonly string[],
    environment: Readonly<Record<string, string>>, wsl: IShellAdapter | null): Promise<ReadonlyMap<string, string> | null> {
    try {
      if (kind === TerminalShellKind.PowerShell || kind === TerminalShellKind.CommandPrompt) {
        const isCommandPrompt: boolean = kind === TerminalShellKind.CommandPrompt;
        return await this.lookUpWindowsAsync(isCommandPrompt ? CommandDescriber.findWindowsPowerShell(environment) : program, names, isCommandPrompt, environment);
      }
      if (!Object.isNull(wsl)) {
        const call: ProgramCall = wsl.toProgramCall(Resources.describeShellProgram, [...Resources.posixOneShotArguments, Resources.whatisScript,
          Resources.whatisScriptName, ...names]);
        return CommandDescriber.readWhatis(await this.runner.runAsync(call.file, call.args, Resources.describeMilliseconds, environment), names);
      }
      const output: string = await this.runner.runAsync(kind === TerminalShellKind.Fish ? Resources.describeShellProgram : program, [...kind === TerminalShellKind.Zsh ? [Resources.zshNoStartupArgument] : [],
        ...Resources.posixOneShotArguments, Resources.whatisScript, Resources.whatisScriptName, ...names], Resources.describeMilliseconds, environment);
      const found: ReadonlyMap<string, string> = CommandDescriber.readWhatis(output, names);
      const missing: readonly string[] = names.filter(t => !found.has(t));
      if (kind !== TerminalShellKind.Bash || !CommandDescriber.isWindowsProgram(program) || missing.length === 0)
        return found;
      const windows: ReadonlyMap<string, string> | null = await this.lookUpWindowsAsync(CommandDescriber.findWindowsPowerShell(environment), missing, true, environment);
      return new Map<string, string>([...found, ...windows ?? []]);
    }
    catch (error: unknown) {
      if (!(error instanceof CommandFailedException))
        throw error;
      this.log.write(Resources.formatDescribeFailed(names.length, error.message));
      return null;
    }
  }

  private async lookUpWindowsAsync(powerShell: string | null, names: readonly string[], isProgramsOnly: boolean,
    environment: Readonly<Record<string, string>>): Promise<ReadonlyMap<string, string> | null> {
    if (Object.isNull(powerShell))
      return null;
    const output: string = await this.runner.runAsync(powerShell, [...Resources.environmentReadArguments,
      Buffer.from(Resources.formatPowerShellDescribeScript(names, isProgramsOnly), Resources.utf16Encoding).toString(Resources.base64Encoding)],
    Resources.describeMilliseconds, environment);
    return CommandDescriber.readPowerShell(output, names);
  }

  private static isWindowsProgram(program: string): boolean {
    return path.win32.isAbsolute(program) && path.win32.parse(program).root.length > 1;
  }

  private static findWindowsPowerShell(environment: Readonly<Record<string, string>>): string | null {
    const root: string | undefined = Object.entries(environment).find(([t]) => t.toLowerCase() === Resources.systemRootVariable.toLowerCase())?.[1];
    return Object.isUndefined(root) || root === String.empty ? null : path.win32.join(root, ...Resources.windowsPowerShellPath);
  }

  private static readPowerShell(output: string, names: readonly string[]): ReadonlyMap<string, string> {
    const found: Map<string, string> = new Map<string, string>();
    for (const line of output.split(Resources.lineBreaks)) {
      const tab: number = line.indexOf(Resources.describedSeparator);
      const index: number = Number(line.slice(0, tab));
      const name: string | undefined = names[index];
      const description: string | null = tab > 0 ? CommandDescriber.toLine(line.slice(tab + 1)) : null;
      if (!Object.isUndefined(name) && !Object.isNull(description))
        found.set(name, description);
    }
    return found;
  }

  private static readWhatis(output: string, names: readonly string[]): ReadonlyMap<string, string> {
    const asked: ReadonlySet<string> = new Set(names);
    const found: Map<string, string> = new Map<string, string>();
    const ranks: Map<string, number> = new Map<string, number>();
    for (const line of output.split(Resources.lineBreaks)) {
      const dash: RegExpExecArray | null = Resources.whatisDash.exec(line);
      const description: string | null = Object.isNull(dash) ? null : CommandDescriber.toLine(line.slice(dash.index + dash[0].length));
      if (Object.isNull(dash) || Object.isNull(description))
        continue;
      for (const [index, entry] of line.slice(0, dash.index).split(Resources.whatisEntrySeparator).entries()) {
        const page: RegExpExecArray | null = Resources.whatisEntry.exec(entry);
        const name: string = page?.[1] ?? String.empty;
        const section: string = page?.[2] ?? String.empty;
        const rank: number = Resources.whatisSections.findIndex(t => section.startsWith(t));
        const order: number = (rank < 0 ? Resources.whatisSections.length : rank) * 2 + (index === 0 ? 0 : 1);
        if (asked.has(name) && order < (ranks.get(name) ?? Number.POSITIVE_INFINITY)) {
          found.set(name, description);
          ranks.set(name, order);
        }
      }
    }
    return found;
  }

  private static toLine(text: string): string | null {
    const line: string = text.replace(Resources.controlCharacters, " ").replace(Resources.whitespaceRuns, " ").trim();
    return line.length === 0 ? null : [...line].slice(0, Resources.maximumDescribedLength).join(String.empty);
  }
}
