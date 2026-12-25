/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IShellAdapter } from "../interfaces/i-shell-adapter.ts";
import { ProgramCall } from "../models/program-call.ts";
import { ShellLine } from "../models/shell-line.ts";
import { Resources } from "../resources.ts";

export class CommandPromptShellAdapter implements IShellAdapter {
  public readonly ignoresCase: boolean = true;
  public readonly separator: string = Resources.windowsSeparator;
  public readonly takesBareNames: boolean = false;
  public readonly optionsKeys: string | null = null;
  public readonly folderKeys: string | null = null;
  public readonly looksUpMissing: boolean = false;
  public readonly takesWindowsNames: boolean = true;
  public readonly followsLinks: boolean = false;
  public readonly isCommandPrompt: boolean = true;

  public readWords(line: string): ShellLine {
    let words: string[] = [];
    let value: string = String.empty;
    let start: number = line.length;
    let isInWord: boolean = false;
    let isQuoted: boolean = false;
    let startsQuoted: boolean = false;
    for (let index: number = 0; index < line.length; index++) {
      const character: string = line.charAt(index);
      const isBreak: boolean = !isQuoted && Resources.commandPromptCommandBreaks.includes(character);
      if (isBreak || !isQuoted && Resources.commandPromptWordBreaks.includes(character)) {
        if (isInWord)
          words.push(value);
        if (isBreak)
          words = [];
        value = String.empty;
        isInWord = false;
        continue;
      }
      if (!isInWord) {
        isInWord = true;
        start = index;
        startsQuoted = character === Resources.doubleQuote;
      }
      if (character === Resources.doubleQuote)
        isQuoted = !isQuoted;
      else if (character === Resources.commandPromptEscape && !isQuoted && index + 1 < line.length) {
        index++;
        value += line.charAt(index);
      }
      else
        value += character;
    }
    return new ShellLine(words, isInWord ? start : line.length, value, isQuoted ? Resources.doubleQuote : null, isInWord && startsQuoted);
  }

  public writeWord(value: string, quote: string | null, closesQuote: boolean): string {
    return Object.isNull(quote) && !Resources.commandPromptSpecial.test(value)
      ? value
      : `${Resources.doubleQuote}${value}${closesQuote ? Resources.doubleQuote : String.empty}`;
  }

  public escapesWildcards(): boolean {
    return false;
  }

  public expandsHome(): boolean {
    return false;
  }

  public listBuiltins(): readonly string[] {
    return Resources.commandPromptBuiltins;
  }

  public toLocalPath(value: string): string | null {
    return value;
  }

  public readSearchFolders(value: string): readonly string[] {
    return value
      .replaceAll(Resources.doubleQuote, String.empty)
      .split(Resources.windowsPathListSeparator)
      .filter(t => t !== String.empty);
  }

  public toProgramCall(file: string, args: readonly string[]): ProgramCall {
    return new ProgramCall(file, args);
  }

  public toMissingCall(): ProgramCall | null {
    return null;
  }
}
