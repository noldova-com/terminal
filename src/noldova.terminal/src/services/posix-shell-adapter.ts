/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import "@noldova/context.core";

import path from "node:path";

import type { IShellAdapter } from "../interfaces/i-shell-adapter.ts";
import { ProgramCall } from "../models/program-call.ts";
import type { ShellLine } from "../models/shell-line.ts";
import { Resources } from "../resources.ts";
import { ShellWords } from "./shell-words.ts";

export class PosixShellAdapter implements IShellAdapter {
  public readonly ignoresCase: boolean;
  public readonly separator: string = Resources.posixSeparator;
  public readonly takesBareNames: boolean;
  public readonly optionsKeys: string | null;
  public readonly folderKeys: string | null;
  public readonly takesWindowsNames: boolean;
  public readonly followsLinks: boolean;
  public readonly isCommandPrompt: boolean = false;
  public readonly looksUpMissing: boolean = false;

  private readonly isGitBash: boolean;
  private readonly paths: typeof path;
  private readonly rootFolder: string | null;

  public constructor(isWindows: boolean, optionsKeys: string | null, folderKeys: string | null, isBash: boolean, rootFolder: string | null = null) {
    this.ignoresCase = isWindows;
    this.optionsKeys = optionsKeys;
    this.folderKeys = folderKeys;
    this.isGitBash = isWindows && isBash;
    this.takesWindowsNames = isWindows;
    this.followsLinks = !isWindows;
    this.paths = isWindows ? path.win32 : path.posix;
    this.takesBareNames = this.isGitBash;
    this.rootFolder = rootFolder;
  }

  public readWords(line: string): ShellLine {
    return ShellWords.read(line, false);
  }

  public writeWord(value: string, quote: string | null, closesQuote: boolean, escapesWildcards: boolean, keepsHome: boolean): string {
    return ShellWords.write(value, quote, false, closesQuote, escapesWildcards, keepsHome);
  }

  public escapesWildcards(): boolean {
    return false;
  }

  public expandsHome(startsQuoted: boolean): boolean {
    return !startsQuoted;
  }

  public listBuiltins(shellNames: ReadonlySet<string> | null, shellBuiltins: ReadonlySet<string> | null): readonly string[] {
    return [...new Set([...shellBuiltins ?? [], ...shellNames ?? []])]
      .filter(t => !t.startsWith(Resources.helperNamePrefix) && t !== Resources.autocdName && !t.startsWith(Resources.suffixAliasNameStart));
  }

  public toLocalPath(folder: string, temporaryFolder: string | null): string | null {
    if (!this.isGitBash || !folder.startsWith(Resources.posixSeparator))
      return folder;
    if (Resources.sharePath.test(folder))
      return null;
    // Git Bash resolves dots before it looks where a folder lies, and nothing lies above its root. Of a bash whose root isn't known, only a plain drive or temporary path is read.
    const value: string = Object.isNull(this.rootFolder) ? folder : path.posix.normalize(folder);
    const temporary: string = Resources.gitBashTemporaryFolder;
    if (PosixShellAdapter.isIn(value, temporary))
      return !Object.isNull(temporaryFolder) && path.win32.isAbsolute(temporaryFolder) ? path.win32.join(temporaryFolder, value.slice(temporary.length)) : null;
    if (!Resources.gitBashDrivePath.test(value))
      return this.toRootPath(value);
    return Resources.formatCompletionSourceWindowsDrivePath(value.charAt(1).toUpperCase(),
      value.slice(Resources.completionSourceGitBashDrivePrefixLength).replaceAll(Resources.posixSeparator, Resources.windowsSeparator));
  }

  private static isIn(value: string, folder: string): boolean {
    return value === folder || value.startsWith(`${folder}${Resources.posixSeparator}`);
  }

  private toRootPath(value: string): string | null {
    if (Object.isNull(this.rootFolder))
      return null;
    const bin: string = Resources.gitBashBinFolder;
    const isBin: boolean = PosixShellAdapter.isIn(value, bin);
    const rest: string[] = (isBin ? value.slice(bin.length) : value).split(Resources.posixSeparator).filter(t => t !== String.empty);
    return path.win32.join(this.rootFolder, ...isBin ? Resources.gitBashBinTarget : [], ...rest);
  }

  public readSearchFolders(value: string): readonly string[] {
    return value.split(this.paths.delimiter).filter(t => this.paths.isAbsolute(t));
  }

  public toProgramCall(file: string, args: readonly string[]): ProgramCall {
    return new ProgramCall(file, args);
  }

  public toMissingCall(): ProgramCall | null {
    return null;
  }
}
