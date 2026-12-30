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
import { Resources as ProtocolResources, TerminalCompletion, TerminalCompletionItem, TerminalCompletionKind, TerminalMissingCommands } from "@noldova/terminal.protocol";

import { CommandFailedException } from "../exceptions/command-failed.exception.ts";
import { CommandTimedOutException } from "../exceptions/command-timed-out.exception.ts";
import type { ICommandRunner } from "../interfaces/i-command-runner.ts";
import type { IDriveReader } from "../interfaces/i-drive-reader.ts";
import type { IFileSystemReader } from "../interfaces/i-file-system-reader.ts";
import type { IShellAdapter } from "../interfaces/i-shell-adapter.ts";
import { CommandListing } from "../models/command-listing.ts";
import type { CommandRun } from "../models/command-run.ts";
import { CompletionCandidate } from "../models/completion-candidate.ts";
import type { FolderEntry } from "../models/folder-entry.ts";
import { PowerShellLookup } from "../models/powershell-lookup.ts";
import type { ProgramCall } from "../models/program-call.ts";
import type { Shell } from "../models/shell.ts";
import { ShellLine } from "../models/shell-line.ts";
import type { ToolCommand } from "../models/tool-command.ts";
import { UnlinkedText } from "../models/unlinked-text.ts";
import { Resources } from "../resources.ts";
import { BoundedReads } from "./bounded-reads.ts";
import type { CommandTracker } from "./command-tracker.ts";
import { FailureText } from "./failure-text.ts";
import { LocalFileReader } from "./local-file-reader.ts";
import { SharedReads } from "./shared-reads.ts";
import { ShellAdapters } from "./shell-adapters.ts";

export class CompletionSource {
  private readonly runner: ICommandRunner;
  private readonly isWindows: boolean;
  private readonly paths: typeof path;
  private readonly homeFolder: string;
  private readonly adapters: ShellAdapters;
  private readonly shared: SharedReads;
  private readonly localShared: SharedReads;
  private readonly stuck: string[] = [];
  private readonly listed: WeakMap<CommandTracker, CommandListing> = new WeakMap<CommandTracker, CommandListing>();
  private readonly looked: WeakMap<CommandTracker, PowerShellLookup> = new WeakMap<CommandTracker, PowerShellLookup>();
  private readonly skipped: WeakMap<CommandTracker, string> = new WeakMap<CommandTracker, string>();
  private readonly failing: WeakSet<CommandTracker> = new WeakSet<CommandTracker>();
  private readonly lookups: WeakMap<CommandTracker, CommandRun> = new WeakMap<CommandTracker, CommandRun>();
  private readonly log: IModuleLog;

  public constructor(fileSystem: IFileSystemReader, runner: ICommandRunner, platform: string, homeFolder: string, log: IModuleLog, drives: IDriveReader) {
    this.runner = runner;
    this.log = log;
    this.isWindows = platform === Resources.windowsPlatform;
    this.paths = this.isWindows ? path.win32 : path.posix;
    this.homeFolder = homeFolder;
    this.adapters = new ShellAdapters(this.isWindows);
    this.shared = new SharedReads(fileSystem);
    this.localShared = new SharedReads(new LocalFileReader(fileSystem, drives));
  }

  public async completeAsync(key: string, target: Shell, line: string, cursor: number, folder: string,
    environment: Readonly<Record<string, string>>, shellNames: ReadonlySet<string> | null, shellBuiltins: ReadonlySet<string> | null): Promise<TerminalCompletion> {
    const shell: IShellAdapter | null = this.adapters.of(target);
    if (Object.isNull(shell))
      return new TerminalCompletion(cursor, []);
    if (this.stuck.includes(key))
      return new TerminalCompletion(cursor, [], false, true);
    const builtins: readonly string[] = shell.listBuiltins(shellNames, shellBuiltins);
    return this.readAsync(key, async t => shell.isCommandPrompt && !await this.takesFolderAsync(t, shell, line.slice(0, cursor), folder)
      ? new TerminalCompletion(cursor, [], false, t.wasCutShort)
      : this.completeLineAsync(t, shell, builtins, line.slice(0, cursor), folder, environment), shell.isCommandPrompt ? this.localShared : this.shared);
  }

  public adapterOf(target: Shell): IShellAdapter | null {
    return this.adapters.of(target);
  }

  public toLocalFolder(folder: string, target: Shell, environment: Readonly<Record<string, string>>): string | null {
    const shell: IShellAdapter | null = this.adapters.of(target);
    return Object.isNull(shell) ? folder : shell.toLocalPath(folder, this.readVariable(environment, Resources.temporaryFolderVariable) ?? null);
  }

  public followsCommand(target: Shell, line: string, cursor: number): boolean {
    const shell: IShellAdapter | null = this.adapters.of(target);
    return !Object.isNull(shell) && shell.readWords(line.slice(0, cursor)).words.length > 0;
  }

  public addOptions(completion: TerminalCompletion, target: Shell, line: string, cursor: number, options: readonly string[]): TerminalCompletion {
    const ignoresCase: boolean = this.adapters.of(target)?.ignoresCase === true;
    const prefix: string = CompletionSource.keyOf(line.slice(completion.replaceFrom, cursor), ignoresCase);
    const labels: ReadonlySet<string> = new Set(completion.items.map(t => t.label));
    const added: readonly TerminalCompletionItem[] = [...new Set(options)]
      .filter(t => t.trim().length > 0 &&
        t.length <= ProtocolResources.maximumPathLength &&
        !ProtocolResources.controlCharacters.test(t) &&
        !labels.has(t) &&
        CompletionSource.keyOf(t, ignoresCase).startsWith(prefix))
      .map(t => new TerminalCompletionItem(t, t, TerminalCompletionKind.Option));
    if (added.length === 0)
      return completion;
    const items: readonly TerminalCompletionItem[] = [...completion.items, ...added].sort((a, b) => a.label.localeCompare(b.label, Resources.sortLocale));
    return new TerminalCompletion(completion.replaceFrom, items.slice(0, ProtocolResources.maximumCompletionItems), completion.isShellTab, completion.isCutShort);
  }

  public async findMissingAsync(key: string, shell: CommandTracker, prompt: number, target: Shell, folder: string, names: readonly string[],
    shellNames: ReadonlySet<string> | null, environment: Readonly<Record<string, string>>): Promise<TerminalMissingCommands> {
    const adapter: IShellAdapter | null = this.adapters.of(target);
    if (Object.isNull(adapter) || adapter.isCommandPrompt || adapter.looksUpMissing || Object.isNull(shellNames) || this.stuck.includes(key))
      return new TerminalMissingCommands([]);
    const unnamed: readonly string[] = names.filter(t => !this.isPath(adapter, t) && !t.startsWith(Resources.helperNamePrefix) && !this.hasSuffixAlias(t, shellNames));
    const isAutocd: boolean = shellNames.has(Resources.autocdName);
    const asked: readonly string[] = unnamed.filter(t => !shellNames.has(t));
    const call: ProgramCall | null = adapter.toMissingCall(asked, this.readVariable(environment, Resources.pathVariable) ?? String.empty, isAutocd ? folder : null);
    if (!Object.isNull(call))
      return this.askMissingAsync(shell, call, asked);
    const takesBareNames: boolean = adapter.takesBareNames;
    const search: string = JSON.stringify([target.kind, target.name, this.readVariable(environment, Resources.pathVariable),
      this.readVariable(environment, Resources.pathExtensionsVariable)]);
    const last: CommandListing | undefined = this.listed.get(shell);
    const listed: readonly string[] | null = !Object.isUndefined(last) && last.prompt === prompt && last.search === search ? last.commands : null;
    return this.readAsync(key, async reads => {
      const commands: readonly string[] = listed ?? (await this.listCommandsAsync(reads, adapter, [], environment, takesBareNames)).map(t => t.value);
      if (reads.wasCutShort)
        return new TerminalMissingCommands([]);
      this.listed.set(shell, new CommandListing(prompt, search, commands));
      const found: readonly string[] = [...shellNames, ...commands];
      const known: ReadonlySet<string> = new Set(adapter.takesWindowsNames ? found.map(t => t.toLowerCase()) : found);
      const unknown: readonly string[] = unnamed.filter(t => !known.has(this.toCommandName(adapter, t)));
      const missing: readonly string[] = unknown.length > 0 && isAutocd
        ? await this.dropFoldersAsync(reads, adapter, folder, environment, unknown)
        : unknown;
      return new TerminalMissingCommands(reads.wasCutShort ? [] : missing);
    });
  }

  public async findMissingPowerShellAsync(shell: CommandTracker, program: string, names: readonly string[], shellNames: ReadonlySet<string> | null,
    environment: Readonly<Record<string, string>>): Promise<TerminalMissingCommands> {
    if (Object.isNull(shellNames)) {
      const reason: string = shell.isPathReset
        ? Resources.powerShellLookupPathReset
        : shell.isModulePathReset
          ? Resources.powerShellLookupModulePathReset
          : shell.isNamesReset ? Resources.powerShellLookupNamesTooLong : Resources.powerShellLookupNamesUnreported;
      if (this.skipped.get(shell) !== reason)
        this.log.write(Resources.formatPowerShellLookupSkipped(reason));
      this.skipped.set(shell, reason);
      return new TerminalMissingCommands([]);
    }
    this.skipped.delete(shell);
    const variables: Readonly<Record<string, string>> = await this.toLongModulePathsAsync(Object.fromEntries([Resources.pathVariable,
      Resources.pathExtensionsVariable, Resources.modulePathVariable]
      .flatMap(t => {
      const value: string | undefined = this.readVariable(environment, this.isWindows ? t.toUpperCase() : t);
      return Object.isUndefined(value) ? [] : [[t, value]];
    })));
    const search: string = JSON.stringify([program, variables]);
    const last: PowerShellLookup | undefined = this.looked.get(shell);
    const answers: Map<string, boolean> = !Object.isUndefined(last) && last.shellNames === shellNames && last.search === search ? last.answers : new Map<string, boolean>();
    this.looked.set(shell, new PowerShellLookup(shellNames, search, answers));
    const known: ReadonlySet<string> = new Set([...shellNames].map(t => t.toLowerCase()));
    const asked: readonly string[] = [...new Set(names)].filter(t => !this.isPath(null, t) &&
      Resources.powerShellLookupNamePattern.test(t) &&
      !known.has(t.toLowerCase()) &&
      !known.has(`${Resources.powerShellImplicitVerb}${t}`.toLowerCase()));
    const unasked: readonly string[] = asked.filter(t => !answers.has(t));
    if (unasked.length > 0 && !this.lookups.has(shell)) {
      const run: CommandRun = this.runner.start(program, [...Resources.environmentReadArguments,
        Buffer.from(Resources.formatPowerShellLookupScript(unasked), Resources.utf16Encoding).toString(Resources.base64Encoding)], Resources.powerShellLookupMilliseconds,
        Resources.powerShellLookupEndMilliseconds, variables);
      this.lookups.set(shell, run);
      void run.ended.then(() => this.lookups.delete(shell));
      try {
        const output: string = await run.answer;
        const missing: ReadonlySet<string> = new Set(output.split(Resources.lineBreaks).map(t => t.trim()));
        for (const [index, name] of unasked.entries())
          answers.set(name, missing.has(String(index)));
        this.failing.delete(shell);
      }
      catch (error: unknown) {
        if (!(error instanceof CommandFailedException))
          throw error;
        if (!this.failing.has(shell))
          this.log.write(Resources.formatPowerShellLookupFailed(unasked.length, FailureText.read(error)));
        this.failing.add(shell);
      }
    }
    return new TerminalMissingCommands(asked.filter(t => answers.get(t) === true));
  }

  private async askMissingAsync(shell: CommandTracker, call: ProgramCall, names: readonly string[]): Promise<TerminalMissingCommands> {
    if (names.length === 0)
      return new TerminalMissingCommands([]);
    try {
      const output: string = await this.runner.runAsync(call.file, call.args, Resources.completionCommandMilliseconds);
      this.failing.delete(shell);
      const missing: ReadonlySet<string> = new Set(output.split(Resources.lineBreaks));
      return new TerminalMissingCommands(names.filter((_, index) => missing.has(String(index))));
    }
    catch (error: unknown) {
      if (!(error instanceof CommandFailedException))
        throw error;
      if (!this.failing.has(shell))
        this.log.write(Resources.formatWslLookupFailed(FailureText.read(error)));
      this.failing.add(shell);
      return new TerminalMissingCommands([]);
    }
  }

  private hasSuffixAlias(name: string, shellNames: ReadonlySet<string>): boolean {
    const start: number = name.lastIndexOf(Resources.suffixStart);
    return start > 0 && shellNames.has(`${Resources.suffixAliasNameStart}${name.slice(start + 1)}`);
  }

  private async dropFoldersAsync(reads: BoundedReads, shell: IShellAdapter, folder: string, environment: Readonly<Record<string, string>>,
    names: readonly string[]): Promise<readonly string[]> {
    const workFolder: string | null = shell.toLocalPath(folder, this.readVariable(environment, Resources.temporaryFolderVariable) ?? null);
    if (Object.isNull(workFolder))
      return names;
    const folders: ReadonlySet<string> = new Set((await reads.readEntriesAsync(workFolder, shell.followsLinks))
      .filter(t => t.isFolder || t.isLink)
      .map(t => shell.takesWindowsNames ? t.name.toLowerCase() : t.name));
    return names.filter(t => !folders.has(shell.takesWindowsNames ? t.toLowerCase() : t));
  }

  private async readAsync<T>(key: string, list: (reads: BoundedReads) => Promise<T>, shared: SharedReads = this.shared): Promise<T> {
    const reads: BoundedReads = new BoundedReads(shared, Resources.completionReadMilliseconds);
    try {
      return await list(reads);
    }
    finally {
      reads.end();
      for (const read of reads.listPendingReads()) {
        this.stuck.push(key);
        void Promise.allSettled([read]).then(() => this.stuck.splice(this.stuck.indexOf(key), 1));
      }
    }
  }

  private async takesFolderAsync(reads: BoundedReads, shell: IShellAdapter, line: string, folder: string): Promise<boolean> {
    const value: string = shell.readWords(line).value;
    const typedParts: readonly string[] = value.split(Resources.windowsPathSeparators).slice(0, -1);
    return !value.includes(Resources.commandPromptVariableMark) &&
      !value.startsWith(Resources.posixSeparator) &&
      !Resources.sharePath.test(value) &&
      !Resources.driveRelativePath.test(value) &&
      typedParts.every(t => t === Resources.currentFolderPart || t === Resources.parentFolderPart || !Resources.unsafePathPart.test(t.replace(Resources.driveStart, String.empty))) &&
      !Object.isNull(await reads.readRealPathOrNullAsync(folder));
  }

  private async completeLineAsync(reads: BoundedReads, shell: IShellAdapter, builtins: readonly string[], line: string, folder: string,
    environment: Readonly<Record<string, string>>): Promise<TerminalCompletion> {
    const typed: ShellLine = shell.readWords(line);
    const escapesWildcards: boolean = shell.escapesWildcards(typed.words);
    const shellLine: ShellLine = escapesWildcards
      ? new ShellLine(typed.words, typed.start, typed.value.replace(Resources.powerShellEscapedWildcards, Resources.completionSourceEscapedWildcardReplacement), typed.quote, typed.startsQuoted)
      : typed;
    const ignoresCase: boolean = shell.ignoresCase;
    const prefix: string = ignoresCase ? shellLine.value.toLowerCase() : shellLine.value;
    const expandsHome: boolean = shell.expandsHome(shellLine.startsQuoted);
    const keepsHome: boolean = expandsHome && this.isHome(shell, shellLine.value);
    const candidates: readonly CompletionCandidate[] = (await this.listAsync(reads, shell, builtins, shellLine, folder, environment, expandsHome))
      .filter(t => (ignoresCase ? t.value.toLowerCase() : t.value).startsWith(prefix) &&
        !(shell.isCommandPrompt && t.value.includes(Resources.commandPromptVariableMark)));
    const isCommand: boolean = shellLine.words.length === 0 && !shellLine.startsQuoted &&
      !Resources.explicitInvocation.test(line.slice(0, shellLine.start));
    const items: TerminalCompletionItem[] = [...new Map(candidates.map(t => [t.value, t])).values()]
      .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label, Resources.sortLocale))
      .flatMap(t => {
        const text: string = shell.writeWord(t.value, shellLine.quote, t.closesQuote,
          escapesWildcards && (t.kind === TerminalCompletionKind.File || t.kind === TerminalCompletionKind.Folder), keepsHome, isCommand);
        return text.length <= ProtocolResources.maximumPathLength && !ProtocolResources.controlCharacters.test(text)
          ? [new TerminalCompletionItem(text, t.label, t.kind, t.description)]
          : [];
      });
    return new TerminalCompletion(shellLine.start, items.slice(0, ProtocolResources.maximumCompletionItems), false, reads.wasCutShort);
  }

  private listAsync(reads: BoundedReads, shell: IShellAdapter, builtins: readonly string[], shellLine: ShellLine, folder: string,
    environment: Readonly<Record<string, string>>, expandsHome: boolean): Promise<readonly CompletionCandidate[]> {
    const words: readonly string[] = shellLine.words.map(t => this.toCommandName(shell, t));
    if (words.length === 0 && !this.isPath(shell, shellLine.value))
      return this.listCommandsAsync(reads, shell, builtins, environment);
    const temporaryFolder: string | null = this.readVariable(environment, Resources.temporaryFolderVariable) ?? null;
    const workFolder: string | null = shell.toLocalPath(folder, temporaryFolder);
    const home: string | null = this.homeOf(shell, environment);
    const paths = (): Promise<readonly CompletionCandidate[]> =>
      this.listPathsAsync(reads, shell, shellLine.value, workFolder, expandsHome ? home : null, temporaryFolder);
    const first: string | undefined = words[0];
    if (!Object.isNull(workFolder) && !Object.isUndefined(first) && words.length >= Resources.subcommandWordCount && !this.isPath(shell, shellLine.value)) {
      const listed: Promise<readonly CompletionCandidate[]> | null =
        this.listArgumentsAsync(reads, shell, first, shellLine.words.slice(1), workFolder, environment, paths);
      if (!Object.isNull(listed))
        return listed;
    }
    const command: string | undefined = words.length === 1 ? first : undefined;
    if (Object.isUndefined(command) || this.isPath(shell, shellLine.value))
      return paths();
    return this.listToolWordsAsync(reads, shell, command, workFolder, paths());
  }

  private listArgumentsAsync(reads: BoundedReads, shell: IShellAdapter, command: string, words: readonly string[], folder: string,
    environment: Readonly<Record<string, string>>, paths: () => Promise<readonly CompletionCandidate[]>): Promise<readonly CompletionCandidate[]> | null {
    const [subcommand = String.empty, ...rest] = words;
    const positional: readonly string[] = rest.filter(t => !t.startsWith(Resources.optionPrefix));
    if (command === Resources.gitCommand && !shell.isCommandPrompt)
      return this.listGitArgumentsAsync(reads, shell, subcommand, rest, positional, folder, environment, paths);
    if (rest.length === 0 && Resources.scriptRunCommands[command]?.includes(subcommand) === true)
      return this.listScriptsAsync(reads, shell, folder);
    if (command === Resources.dockerCommand && !shell.isCommandPrompt && positional.length === 0) {
      if (Resources.dockerRunningContainerCommands.includes(subcommand))
        return this.listDockerAsync(reads, shell, Resources.dockerContainerArguments, TerminalCompletionKind.Container, environment);
      if (Resources.dockerContainerCommands.includes(subcommand))
        return this.listDockerAsync(reads, shell, [...Resources.dockerContainerArguments, Resources.dockerAllArgument], TerminalCompletionKind.Container, environment);
      if (Resources.dockerImageCommands.includes(subcommand))
        return this.listDockerAsync(reads, shell, Resources.dockerImageArguments, TerminalCompletionKind.Image, environment);
    }
    return null;
  }

  private listGitArgumentsAsync(reads: BoundedReads, shell: IShellAdapter, subcommand: string, rest: readonly string[], positional: readonly string[],
    folder: string, environment: Readonly<Record<string, string>>, paths: () => Promise<readonly CompletionCandidate[]>): Promise<readonly CompletionCandidate[]> | null {
    const branches = (args: readonly string[], prefix: string | null = null): Promise<readonly CompletionCandidate[]> =>
      this.listBranchesAsync(reads, shell, folder, args, prefix, environment);
    if (Resources.gitBranchCommands.includes(subcommand) && rest.length === 0)
      return branches(Resources.gitBranchArguments);
    if (Resources.gitBranchOrPathCommands.includes(subcommand) && positional.length === 0)
      return Promise.all([branches(Resources.gitBranchArguments), paths()]).then(([found, files]) => [...found, ...files.map(t => t.ranked(1))]);
    if (subcommand === Resources.gitBranchCommand && positional.length === 0 && rest.some(t => Resources.gitBranchChangeOptions.includes(t)))
      return branches(Resources.gitLocalBranchArguments);
    if (subcommand === Resources.gitRestoreCommand && Resources.gitSourceOptions.includes(rest.at(-1) ?? String.empty))
      return branches(Resources.gitBranchArguments);
    if (!Resources.gitRemoteCommands.includes(subcommand))
      return null;
    const [remote] = positional;
    if (Object.isUndefined(remote))
      return this.runToolAsync(reads, shell, Resources.gitCommand, Resources.gitExecutableFile,
        [Resources.completionSourceGitFolderArgument, folder, ...Resources.gitRemoteArguments], environment)
        .then(lines => lines.map(t => new CompletionCandidate(t, t, TerminalCompletionKind.Remote, true)));
    if (positional.length > 1)
      return null;
    return subcommand === Resources.gitPushCommand
      ? branches(Resources.gitLocalBranchArguments)
      : branches([...Resources.gitRefsArguments, Resources.formatRemoteRefs(remote)], Resources.formatRemoteRefs(remote));
  }

  private async listDockerAsync(reads: BoundedReads, shell: IShellAdapter, args: readonly string[], kind: TerminalCompletionKind,
    environment: Readonly<Record<string, string>>): Promise<readonly CompletionCandidate[]> {
    return (await this.runToolAsync(reads, shell, Resources.dockerCommand, Resources.dockerExecutableFile, args, environment))
      .filter(t => !t.includes(Resources.dockerNoName))
      .map(t => new CompletionCandidate(t, t, kind, true));
  }

  private async runToolAsync(reads: BoundedReads, shell: IShellAdapter, command: string, windowsFile: string, args: readonly string[],
    environment: Readonly<Record<string, string>>): Promise<readonly string[]> {
    const program: string | null = await this.findProgramAsync(reads, shell, shell.takesWindowsNames ? windowsFile : command, environment);
    if (Object.isNull(program))
      return [];
    const call: ProgramCall = shell.toProgramCall(program, args);
    let output: string;
    try {
      output = await this.runner.runAsync(call.file, call.args, Resources.completionCommandMilliseconds);
    }
    catch (error: unknown) {
      if (!(error instanceof CommandFailedException))
        throw error;
      if (error instanceof CommandTimedOutException)
        reads.markCutShort();
      return [];
    }
    return output.split(Resources.lineBreaks).filter(t => t !== String.empty);
  }

  private async listToolWordsAsync(reads: BoundedReads, shell: IShellAdapter, command: string, workFolder: string | null,
    paths: Promise<readonly CompletionCandidate[]>): Promise<readonly CompletionCandidate[]> {
    const tool: ToolCommand | undefined = Resources.toolCommands.find(t => t.name === command);
    if (!Object.isUndefined(tool))
      return [...tool.words.map(t => new CompletionCandidate(t.name, t.name, TerminalCompletionKind.Command, true, t.description)),
        ...(await paths).map(t => t.ranked(1))];
    if (Resources.bareScriptCommands.includes(command) && !Object.isNull(workFolder))
      return [...await this.listScriptsAsync(reads, shell, workFolder), ...(await paths).map(t => t.ranked(1))];
    if (command === Resources.nodeCommand)
      return (await paths)
        .map(t => t.kind === TerminalCompletionKind.File && Resources.nodeScriptExtensions.includes(this.paths.extname(t.label).toLowerCase()) ? t : t.ranked(1));
    if (command === Resources.npxCommand && !Object.isNull(workFolder))
      return [...await this.listPackageBinsAsync(reads, shell, workFolder), ...(await paths).map(t => t.ranked(1))];
    return paths;
  }

  private async listPackageBinsAsync(reads: BoundedReads, shell: IShellAdapter, folder: string): Promise<readonly CompletionCandidate[]> {
    let current: string = folder;
    for (;;) {
      const bin: string = this.paths.join(current, ...Resources.packageBinFolder);
      const entries: readonly FolderEntry[] = await (shell.followsLinks
        ? reads.readEntriesAsync(bin, true)
        : reads.readUnlinkedEntriesAsync(this.paths.dirname(bin), bin));
      const names: readonly string[] = [...new Set(entries
        .filter(t => !t.isFolder)
        .map(t => shell.takesWindowsNames ? t.name.replace(Resources.packageBinExtension, String.empty) : t.name))];
      if (names.length > 0 || this.paths.dirname(current) === current)
        return names.map(t => new CompletionCandidate(t, t, TerminalCompletionKind.Command, true));
      current = this.paths.dirname(current);
    }
  }

  private async listPathsAsync(reads: BoundedReads, shell: IShellAdapter, value: string, workFolder: string | null,
    home: string | null, temporaryFolder: string | null): Promise<readonly CompletionCandidate[]> {
    const end: number = Math.max(value.lastIndexOf(Resources.posixSeparator), shell.takesWindowsNames ? value.lastIndexOf(Resources.windowsSeparator) : -1);
    const typedFolder: string = value.slice(0, end + 1);
    const folder: string | null = Object.isNull(workFolder) ? null : this.toFolder(shell, typedFolder, workFolder, home, temporaryFolder);
    if (Object.isNull(folder))
      return [];
    const separator: string = end >= 0 ? value.charAt(end) : shell.separator;
    const showsHidden: boolean = value.slice(end + 1).startsWith(Resources.hiddenPrefix);
    return (await reads.readEntriesAsync(folder, shell.followsLinks))
      .filter(t => showsHidden || !t.name.startsWith(Resources.hiddenPrefix))
      .map(t => t.isFolder
        ? new CompletionCandidate(`${typedFolder}${t.name}${separator}`, `${t.name}${separator}`, TerminalCompletionKind.Folder, false)
        : new CompletionCandidate(`${typedFolder}${t.name}`, t.name, TerminalCompletionKind.File, !t.isLink));
  }

  private async listCommandsAsync(reads: BoundedReads, shell: IShellAdapter, builtins: readonly string[], environment: Readonly<Record<string, string>>,
    takesBareNames: boolean = false): Promise<readonly CompletionCandidate[]> {
    const extensions: readonly string[] | null = shell.takesWindowsNames
      ? (this.readVariable(environment, Resources.pathExtensionsVariable) ?? Resources.defaultPathExtensions)
        .toLowerCase()
        .split(path.win32.delimiter)
        .filter(t => t !== String.empty)
      : null;
    const entries: readonly (readonly FolderEntry[])[] = await Promise.all(this.searchFolders(shell, environment).map(t => reads.readEntriesAsync(t, shell.followsLinks)));
    const names: string[] = [...builtins];
    for (const entry of entries.flat()) {
      const extension: string = this.paths.extname(entry.name).toLowerCase();
      if (!entry.isFolder && (Object.isNull(extensions) || extensions.includes(extension) || takesBareNames && extension === String.empty))
        names.push(Object.isNull(extensions) ? entry.name : entry.name.slice(0, entry.name.length - extension.length));
    }
    return names.map(t => new CompletionCandidate(t, t, TerminalCompletionKind.Command, true));
  }

  private async listBranchesAsync(reads: BoundedReads, shell: IShellAdapter, folder: string, args: readonly string[], remotePrefix: string | null,
    environment: Readonly<Record<string, string>>): Promise<readonly CompletionCandidate[]> {
    return (await this.runToolAsync(reads, shell, Resources.gitCommand, Resources.gitExecutableFile,
      [Resources.completionSourceGitFolderArgument, folder, ...args], environment))
      .filter(t => !t.endsWith(Resources.remoteHeadSuffix))
      .map(t => !Object.isNull(remotePrefix) ? t.startsWith(remotePrefix) ? t.slice(remotePrefix.length) : String.empty
        : t.startsWith(Resources.headsPrefix) ? t.slice(Resources.headsPrefix.length)
          : t.startsWith(Resources.remotesPrefix) ? t.slice(Resources.remotesPrefix.length) : String.empty)
      .filter(t => t !== String.empty)
      .map(t => new CompletionCandidate(t, t, TerminalCompletionKind.Branch, true));
  }

  private async listScriptsAsync(reads: BoundedReads, shell: IShellAdapter, folder: string): Promise<readonly CompletionCandidate[]> {
    const text: string | null = await this.readPackageAsync(reads, shell, folder);
    if (Object.isNull(text))
      return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    }
    catch (error: unknown) {
      if (!(error instanceof SyntaxError))
        throw error;
      return [];
    }
    if (!Object.isObject(parsed) || !(Resources.packageScriptsField in parsed))
      return [];
    const scripts: unknown = parsed[Resources.packageScriptsField];
    if (!Object.isObject(scripts) || Array.isArray(scripts))
      return [];
    return Object.keys(scripts).map(t => new CompletionCandidate(t, t, TerminalCompletionKind.Script, true));
  }

  private async readPackageAsync(reads: BoundedReads, shell: IShellAdapter, folder: string): Promise<string | null> {
    let current: string = folder;
    for (;;) {
      const file: string = this.paths.join(current, Resources.packageFile);
      const read: UnlinkedText = await (shell.followsLinks ? CompletionSource.readLinkedTextAsync(reads, file) : reads.readUnlinkedTextAsync(file));
      if (read.isLink || !Object.isNull(read.text) || this.paths.dirname(current) === current)
        return read.text;
      current = this.paths.dirname(current);
    }
  }

  private async findProgramAsync(reads: BoundedReads, shell: IShellAdapter, name: string, environment: Readonly<Record<string, string>>): Promise<string | null> {
    for (const folder of this.searchFolders(shell, environment)) {
      const file: string = this.paths.join(folder, name);
      if (await reads.isProgramAsync(file))
        return file;
    }
    return null;
  }

  private searchFolders(shell: IShellAdapter, environment: Readonly<Record<string, string>>): readonly string[] {
    return [...new Set(shell.readSearchFolders(this.readVariable(environment, Resources.pathVariable) ?? String.empty))];
  }

  private homeOf(shell: IShellAdapter, environment: Readonly<Record<string, string>>): string | null {
    if (shell.takesWindowsNames)
      return this.homeFolder;
    const home: string | undefined = this.readVariable(environment, Resources.homeVariable);
    const folder: string = !Object.isUndefined(home) && path.posix.isAbsolute(home) ? home : this.homeFolder;
    return path.posix.isAbsolute(folder) ? shell.toLocalPath(folder, null) : null;
  }

  private async toLongModulePathsAsync(variables: Readonly<Record<string, string>>): Promise<Readonly<Record<string, string>>> {
    const modulePath: string | undefined = variables[Resources.modulePathVariable];
    if (!this.isWindows || Object.isUndefined(modulePath) || !modulePath.includes(Resources.shortNameMark))
      return variables;
    const reads: BoundedReads = new BoundedReads(this.shared, Resources.completionReadMilliseconds);
    try {
      const entries: readonly string[] = await Promise.all(modulePath
        .split(Resources.windowsPathListSeparator)
        .map(async t => t.includes(Resources.shortNameMark) ? await reads.readRealPathOrNullAsync(t) ?? t : t));
      return { ...variables, [Resources.modulePathVariable]: entries.join(Resources.windowsPathListSeparator) };
    }
    finally {
      reads.end();
    }
  }

  private readVariable(environment: Readonly<Record<string, string>>, name: string): string | undefined {
    return this.isWindows ? Object.entries(environment).find(([t]) => t.toUpperCase() === name)?.[1] : environment[name];
  }

  private toFolder(shell: IShellAdapter, typedFolder: string, workFolder: string, home: string | null, temporaryFolder: string | null): string | null {
    const folder: string | null = !Object.isNull(home) && this.isHome(shell, typedFolder) ? this.paths.join(home, typedFolder.slice(Resources.homePrefix.length)) : shell.toLocalPath(typedFolder, temporaryFolder);
    return Object.isNull(folder) ? null : this.paths.resolve(workFolder, folder);
  }

  private toCommandName(shell: IShellAdapter, word: string): string {
    const name: string = (shell.takesWindowsNames ? path.win32 : path.posix).basename(word);
    return shell.takesWindowsNames ? name.toLowerCase().replace(Resources.windowsProgramExtension, String.empty) : name;
  }

  private isHome(shell: IShellAdapter, value: string): boolean {
    return value.startsWith(Resources.homePrefix) || (shell.takesWindowsNames && value.startsWith(Resources.windowsHomePrefix));
  }

  private isPath(shell: IShellAdapter | null, value: string): boolean {
    return value.includes(Resources.posixSeparator) ||
      ((shell?.takesWindowsNames ?? this.isWindows) && value.includes(Resources.windowsSeparator)) ||
      value.startsWith(Resources.hiddenPrefix) ||
      value.startsWith(Resources.homeWord);
  }

  private static async readLinkedTextAsync(reads: BoundedReads, file: string): Promise<UnlinkedText> {
    return new UnlinkedText(await reads.readTextOrNullAsync(file));
  }

  private static keyOf(text: string, ignoresCase: boolean): string {
    return ignoresCase ? text.toLowerCase() : text;
  }
}
