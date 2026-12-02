/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import type { ShellLine } from "../models/shell-line.ts";

export interface IShellAdapter {
  readonly ignoresCase: boolean;
  readonly separator: string;
  readonly takesBareNames: boolean;
  readonly optionsKeys: string | null;
  readonly folderKeys: string | null;
  readonly looksUpMissing: boolean;
  readWords(line: string): ShellLine;
  writeWord(value: string, quote: string | null, closesQuote: boolean, escapesWildcards: boolean, keepsHome: boolean): string;
  escapesWildcards(words: readonly string[]): boolean;
  expandsHome(startsQuoted: boolean): boolean;
  listBuiltins(shellNames: ReadonlySet<string> | null, shellBuiltins: ReadonlySet<string> | null): readonly string[];
  toLocalPath(value: string, temporaryFolder: string | null): string | null;
}
