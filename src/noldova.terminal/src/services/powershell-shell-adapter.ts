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
import { PowerShellBinding } from "./powershell-binding.ts";
import { ShellWords } from "./shell-words.ts";

export class PowerShellShellAdapter implements IShellAdapter {
  public readonly ignoresCase: boolean = true;
  public readonly separator: string;
  public readonly takesBareNames: boolean = false;
  public readonly optionsKeys: string | null = Resources.powerShellOptionsKeys;
  public readonly folderKeys: string | null = Resources.powerShellFolderKeys;
  public readonly takesWindowsNames: boolean;
  public readonly followsLinks: boolean;
  public readonly isCommandPrompt: boolean = false;
  public readonly looksUpMissing: boolean = true;
  private readonly binding: PowerShellBinding;

  private readonly paths: typeof path;

  public constructor(isWindows: boolean) {
    this.separator = isWindows ? Resources.windowsSeparator : Resources.posixSeparator;
    this.binding = new PowerShellBinding(isWindows);
    this.takesWindowsNames = isWindows;
    this.followsLinks = !isWindows;
    this.paths = isWindows ? path.win32 : path.posix;
  }

  public readWords(line: string): ShellLine {
    return ShellWords.read(line, true);
  }

  public writeWord(value: string, quote: string | null, closesQuote: boolean, escapesWildcards: boolean, keepsHome: boolean, isCommand: boolean = false): string {
    const text: string = ShellWords.write(value, quote, true, closesQuote, escapesWildcards, keepsHome);
    return isCommand && text.startsWith(Resources.singleQuote) ? Resources.powerShellInvocation + text : text;
  }

  public escapesWildcards(words: readonly string[]): boolean {
    return this.binding.bindsWildcardPath(words);
  }

  public expandsHome(): boolean {
    return true;
  }

  public listBuiltins(): readonly string[] {
    return Resources.powerShellBuiltins;
  }

  public toLocalPath(value: string): string | null {
    return value;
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
