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
import { ShellLine } from "../models/shell-line.ts";
import { Resources } from "../resources.ts";

export class FishShellAdapter implements IShellAdapter {
  public readonly ignoresCase: boolean = false;
  public readonly separator: string = Resources.posixSeparator;
  public readonly takesBareNames: boolean = false;
  public readonly optionsKeys: string | null = Resources.fishOptionsKeys;
  public readonly folderKeys: string | null = null;
  public readonly looksUpMissing: boolean = false;
  public readonly takesWindowsNames: boolean = false;
  public readonly followsLinks: boolean = true;
  public readonly isCommandPrompt: boolean = false;

  public readWords(line: string): ShellLine {
    let words: string[] = [];
    let value: string = String.empty;
    let start: number = line.length;
    let isInWord: boolean = false;
    let quote: string | null = null;
    let startsQuoted: boolean = false;
    for (let index: number = 0; index < line.length; index++) {
      const character: string = line.charAt(index);
      if (!isInWord && Object.isNull(quote) && !Resources.wordBreaks.includes(character) && !Resources.fishCommandBreaks.includes(character)) {
        isInWord = true;
        start = index;
        startsQuoted = character === Resources.posixEscape || character === Resources.singleQuote || character === Resources.doubleQuote;
      }
      const next: string = line.charAt(index + 1);
      if (character === Resources.posixEscape &&
        index + 1 < line.length &&
        (Object.isNull(quote) || (quote === Resources.singleQuote ? Resources.fishSingleQuotedEscapes : Resources.fishDoubleQuotedEscapes).includes(next))) {
        value += next;
        index++;
      }
      else if (!Object.isNull(quote)) {
        if (character === quote)
          quote = null;
        else
          value += character;
      }
      else if (character === Resources.singleQuote || character === Resources.doubleQuote)
        quote = character;
      else if (Resources.wordBreaks.includes(character)) {
        if (isInWord)
          words = words.length === 0 && Resources.fishCommandKeywords.includes(value) ? [] : [...words, value];
        value = String.empty;
        isInWord = false;
      }
      else if (Resources.fishCommandBreaks.includes(character)) {
        words = [];
        value = String.empty;
        isInWord = false;
      }
      else
        value += character;
    }
    return new ShellLine(words, isInWord ? start : line.length, value, quote, isInWord && startsQuoted);
  }

  public writeWord(value: string, quote: string | null, closesQuote: boolean, _escapesWildcards: boolean, keepsHome: boolean): string {
    if (Object.isNull(quote))
      return `${!keepsHome && value.startsWith(Resources.homeWord) ? Resources.posixEscape : String.empty}${value.replace(Resources.fishSpecial,
        Resources.shellWordsPosixEscapeReplacement)}`;
    const body: string = value.replace(quote === Resources.singleQuote ? Resources.fishSingleQuotedSpecial : Resources.fishDoubleQuotedSpecial,
      Resources.shellWordsPosixEscapeReplacement);
    return `${quote}${body}${closesQuote ? quote : String.empty}`;
  }

  public escapesWildcards(): boolean {
    return false;
  }

  public expandsHome(startsQuoted: boolean): boolean {
    return !startsQuoted;
  }

  public listBuiltins(shellNames: ReadonlySet<string> | null, shellBuiltins: ReadonlySet<string> | null): readonly string[] {
    return [...new Set([...shellBuiltins ?? [], ...shellNames ?? []])].filter(t => !t.startsWith(Resources.helperNamePrefix));
  }

  public toLocalPath(value: string): string | null {
    return value;
  }

  public readSearchFolders(value: string): readonly string[] {
    return value.split(path.posix.delimiter).filter(t => path.posix.isAbsolute(t));
  }

  public toProgramCall(file: string, args: readonly string[]): ProgramCall {
    return new ProgramCall(file, args);
  }

  public toMissingCall(): ProgramCall | null {
    return null;
  }
}
