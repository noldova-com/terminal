/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from "node:path";

import type { IShellAdapter } from "../interfaces/i-shell-adapter.ts";
import { ProgramCall } from "../models/program-call.ts";
import type { ShellLine } from "../models/shell-line.ts";
import { Resources } from "../resources.ts";
import { PosixShellAdapter } from "./posix-shell-adapter.ts";

export class WslShellAdapter implements IShellAdapter {
  public readonly ignoresCase: boolean = false;
  public readonly separator: string = Resources.posixSeparator;
  public readonly takesBareNames: boolean = false;
  public readonly optionsKeys: string | null = null;
  public readonly folderKeys: string | null = null;
  public readonly looksUpMissing: boolean = false;
  public readonly takesWindowsNames: boolean = false;
  private readonly posix: PosixShellAdapter = new PosixShellAdapter(false, null, null, false);
  private readonly launcher: string;
  private readonly distribution: string;
  private readonly share: string;

  public constructor(launcher: string, distribution: string) {
    this.launcher = launcher;
    this.distribution = distribution;
    this.share = `${Resources.wslShareRoot}${distribution}`;
  }

  public readWords(line: string): ShellLine {
    return this.posix.readWords(line);
  }

  public writeWord(value: string, quote: string | null, closesQuote: boolean, escapesWildcards: boolean, keepsHome: boolean): string {
    return this.posix.writeWord(value, quote, closesQuote, escapesWildcards, keepsHome);
  }

  public escapesWildcards(): boolean {
    return false;
  }

  public expandsHome(startsQuoted: boolean): boolean {
    return this.posix.expandsHome(startsQuoted);
  }

  public listBuiltins(shellNames: ReadonlySet<string> | null, shellBuiltins: ReadonlySet<string> | null): readonly string[] {
    return this.posix.listBuiltins(shellNames, shellBuiltins);
  }

  public toLocalPath(value: string): string | null {
    return path.posix.isAbsolute(value) ? `${this.share}${value.replaceAll(Resources.posixSeparator, Resources.windowsSeparator)}` : value;
  }

  public readSearchFolders(value: string): readonly string[] {
    return value.split(path.posix.delimiter).filter(t => path.posix.isAbsolute(t)).map(t => `${this.share}${t.replaceAll(Resources.posixSeparator, Resources.windowsSeparator)}`);
  }

  public toProgramCall(file: string, args: readonly string[]): ProgramCall {
    return new ProgramCall(this.launcher, [Resources.wslDistributionArgument, this.distribution, Resources.wslExecArgument, ...[file, ...args].map(t => this.toShellPath(t))]);
  }

  private toShellPath(value: string): string {
    const lowered: string = value.toLowerCase();
    const share: string = this.share.toLowerCase();
    if (lowered !== share && !lowered.startsWith(`${share}${Resources.windowsSeparator}`))
      return value;
    return value.slice(this.share.length).replaceAll(Resources.windowsSeparator, Resources.posixSeparator) || Resources.posixSeparator;
  }
}
