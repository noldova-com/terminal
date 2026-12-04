/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IModuleLog } from "@noldova/desktop.runtime";
import { TerminalCommandDescription, TerminalCommandDescriptions, TerminalShellKind } from "@noldova/terminal.protocol";

import { CommandFailedException } from "../exceptions/command-failed.exception.ts";
import type { ICommandRunner } from "../interfaces/i-command-runner.ts";
import { DescribeGroup } from "../models/describe-group.ts";
import { KnownDescription } from "../models/known-description.ts";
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
    environment: Readonly<Record<string, string>>): Promise<TerminalCommandDescriptions> {
    const asked: readonly string[] = [...new Set(names)].filter(t => Resources.describedNamePattern.test(t));
    const isPowerShell: boolean = kind === TerminalShellKind.PowerShell;
    if (!isPowerShell && kind !== TerminalShellKind.Bash && kind !== TerminalShellKind.Zsh && kind !== TerminalShellKind.Fish)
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
      void this.runAsync(groups.filter((_t, i) => i % Resources.whatisRuns === lane), kind, program, shellEnvironment);
    const items: readonly (TerminalCommandDescription | null)[] = await Promise.all(pending);
    return new TerminalCommandDescriptions(items.flatMap(t => Object.isNull(t) ? [] : [t]));
  }

  private describeOneAsync(kind: TerminalShellKind, program: string, now: number, groups: DescribeGroup[], name: string): Promise<string | null> {
    const isPowerShell: boolean = kind === TerminalShellKind.PowerShell;
    const perRun: number = isPowerShell ? Number.POSITIVE_INFINITY : Resources.whatisNamesPerRun;
    const own: string | undefined = isPowerShell ? Resources.powerShellDescriptions.get(name.toLowerCase()) : undefined;
    if (!Object.isUndefined(own))
      return Promise.resolve(own);
    const key: string = JSON.stringify([kind, program, isPowerShell ? name.toLowerCase() : name]);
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
    environment: Readonly<Record<string, string>>): Promise<void> {
    for (const group of groups) {
      try {
        group.answer.resolve(await this.lookUpAsync(kind, program, group.names, environment));
      }
      catch (error: unknown) {
        group.answer.reject(error);
      }
    }
  }

  private async lookUpAsync(kind: TerminalShellKind, program: string, names: readonly string[],
    environment: Readonly<Record<string, string>>): Promise<ReadonlyMap<string, string> | null> {
    try {
      if (kind === TerminalShellKind.PowerShell) {
        const output: string = await this.runner.runAsync(program, [...Resources.environmentReadArguments,
          Buffer.from(Resources.formatPowerShellDescribeScript(names), Resources.utf16Encoding).toString(Resources.base64Encoding)],
        Resources.describeMilliseconds, environment);
        return CommandDescriber.readPowerShell(output, names);
      }
      const output: string = await this.runner.runAsync(kind === TerminalShellKind.Fish ? Resources.describeShellProgram : program, [...kind === TerminalShellKind.Zsh ? [Resources.zshNoStartupArgument] : [],
        ...Resources.posixOneShotArguments, Resources.whatisScript, Resources.whatisScriptName, ...names], Resources.describeMilliseconds, environment);
      return CommandDescriber.readWhatis(output, names);
    }
    catch (error: unknown) {
      if (!(error instanceof CommandFailedException))
        throw error;
      this.log.write(Resources.formatDescribeFailed(names.length, error.message));
      return null;
    }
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
