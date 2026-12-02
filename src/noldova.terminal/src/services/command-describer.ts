/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { IModuleLog } from "@noldova/desktop.runtime";
import { TerminalCommandDescription, TerminalCommandDescriptions, TerminalShellKind } from "@noldova/terminal.protocol";

import { CommandFailedException } from "../exceptions/command-failed.exception.ts";
import type { ICommandRunner } from "../interfaces/i-command-runner.ts";
import { Resources } from "../resources.ts";

export class CommandDescriber {
  private readonly runner: ICommandRunner;
  private readonly log: IModuleLog;
  private readonly known: Map<string, Promise<string | null>> = new Map<string, Promise<string | null>>();

  public constructor(runner: ICommandRunner, log: IModuleLog) {
    this.runner = runner;
    this.log = log;
  }

  public async describeAsync(kind: TerminalShellKind, program: string, names: readonly string[],
    environment: Readonly<Record<string, string>>): Promise<TerminalCommandDescriptions> {
    const asked: readonly string[] = [...new Set(names)].filter(t => Resources.describedNamePattern.test(t));
    const isPowerShell: boolean = kind === TerminalShellKind.PowerShell;
    if (!isPowerShell && kind !== TerminalShellKind.Bash && kind !== TerminalShellKind.Zsh)
      return new TerminalCommandDescriptions([]);
    const keyOf: (name: string) => string = name => JSON.stringify([kind, program, isPowerShell ? name.toLowerCase() : name]);
    const ownOf: (name: string) => string | undefined = name => isPowerShell ? Resources.powerShellDescriptions.get(name.toLowerCase()) : undefined;
    let run: Promise<ReadonlyMap<string, string>> | null = null;
    const describeAsync: (name: string) => Promise<string | null> = name => {
      const own: string | undefined = ownOf(name);
      if (!Object.isUndefined(own))
        return Promise.resolve(own);
      const key: string = keyOf(name);
      const known: Promise<string | null> | undefined = this.known.get(key);
      if (!Object.isUndefined(known))
        return known;
      run ??= this.lookUpAsync(isPowerShell, program, asked.filter(t => Object.isUndefined(ownOf(t)) && !this.known.has(keyOf(t))), environment);
      const description: Promise<string | null> = run.then(t => t.get(name) ?? null, (error: unknown) => {
        this.known.delete(key);
        if (error instanceof CommandFailedException)
          return null;
        throw error;
      });
      this.known.set(key, description);
      return description;
    };
    const items: readonly (TerminalCommandDescription | null)[] = await Promise.all(asked.map(async t => {
      const description: string | null = await describeAsync(t);
      return Object.isNull(description) ? null : new TerminalCommandDescription(t, description);
    }));
    return new TerminalCommandDescriptions(items.flatMap(t => Object.isNull(t) ? [] : [t]));
  }

  private async lookUpAsync(isPowerShell: boolean, program: string, names: readonly string[],
    environment: Readonly<Record<string, string>>): Promise<ReadonlyMap<string, string>> {
    try {
      if (isPowerShell) {
        const output: string = await this.runner.runAsync(program, [...Resources.environmentReadArguments,
          Buffer.from(Resources.formatPowerShellDescribeScript(names), Resources.utf16Encoding).toString(Resources.base64Encoding)],
        Resources.describeMilliseconds, environment);
        return CommandDescriber.readPowerShell(output, names);
      }
      const size: number = Math.ceil(names.length / Resources.whatisRuns);
      const groups: readonly (readonly string[])[] = Array.from({ length: Math.ceil(names.length / size) }, (_t, i) => names.slice(i * size, (i + 1) * size));
      const outputs: readonly string[] = await Promise.all(groups.map(t => this.runner.runAsync(program, [...Resources.posixOneShotArguments,
        Resources.whatisScript, Resources.whatisScriptName, ...t], Resources.describeMilliseconds, environment)));
      return CommandDescriber.readWhatis(outputs.join("\n"), names);
    }
    catch (error: unknown) {
      if (error instanceof CommandFailedException)
        this.log.write(Resources.formatDescribeFailed(names.length, error.message));
      throw error;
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
        const name: string = page?.[1] ?? "";
        const section: string = page?.[2] ?? "";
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
    return line.length === 0 ? null : [...line].slice(0, Resources.maximumDescribedLength).join("");
  }
}
