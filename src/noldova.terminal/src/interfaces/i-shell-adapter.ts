/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import type { ProgramCall } from "../models/program-call.ts";
import type { ShellLine } from "../models/shell-line.ts";

export interface IShellAdapter {
  readonly ignoresCase: boolean;
  readonly separator: string;
  readonly takesBareNames: boolean;
  readonly optionsKeys: string | null;
  readonly folderKeys: string | null;
  readonly looksUpMissing: boolean;
  readonly takesWindowsNames: boolean;
  readonly followsLinks: boolean;
  readonly isCommandPrompt: boolean;
  readWords(line: string): ShellLine;
  writeWord(value: string, quote: string | null, closesQuote: boolean, escapesWildcards: boolean, keepsHome: boolean, isCommand: boolean): string;
  escapesWildcards(words: readonly string[]): boolean;
  expandsHome(startsQuoted: boolean): boolean;
  listBuiltins(shellNames: ReadonlySet<string> | null, shellBuiltins: ReadonlySet<string> | null): readonly string[];
  toLocalPath(value: string, temporaryFolder: string | null): string | null;
  readSearchFolders(value: string): readonly string[];
  toProgramCall(file: string, args: readonly string[]): ProgramCall;
  toMissingCall(names: readonly string[], searchPath: string, folder: string | null): ProgramCall | null;
}
