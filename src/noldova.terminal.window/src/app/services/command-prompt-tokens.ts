/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources } from "../../resources.ts";
import { CommandTokenKind } from "../enums/command-token-kind.ts";
import { CommandToken } from "../models/command-token.ts";

export class CommandPromptTokens {
  public static read(text: string): readonly CommandToken[] {
    const tokens: CommandToken[] = [];
    let expectsCommand: boolean = true;
    let expectsTarget: boolean = false;
    let expectsList: boolean = false;
    for (const match of text.matchAll(Resources.commandPromptParts)) {
      const part: string = match[0];
      const start: number = match.index;
      const end: number = start + part.length;
      if (Resources.commandPromptOperator.test(part)) {
        tokens.push(new CommandToken(start, end, CommandTokenKind.Operator));
        expectsTarget = Resources.redirectionPattern.test(part);
        expectsCommand = !expectsList && (expectsCommand || !expectsTarget);
        expectsList = expectsList && expectsTarget;
        continue;
      }
      const name: string = part.toLowerCase();
      if (expectsCommand && !expectsTarget && Resources.commandPromptRemark.test(text.slice(start))) {
        tokens.push(new CommandToken(start, text.length, CommandTokenKind.Comment));
        return tokens;
      }
      const isKeyword: boolean = !expectsTarget &&
        (expectsCommand ? Resources.commandPromptKeywords : Resources.commandPromptInnerKeywords).includes(name);
      if (isKeyword)
        tokens.push(new CommandToken(start, end, CommandTokenKind.Keyword));
      else
        tokens.push(...CommandPromptTokens.readWord(part, start, CommandPromptTokens.kindOf(part, expectsCommand && !expectsTarget)));
      if (!expectsTarget) {
        expectsCommand = isKeyword && Resources.commandPromptCommandKeywords.includes(name);
        expectsList = isKeyword && name === Resources.commandPromptListKeyword;
      }
      expectsTarget = false;
    }
    return tokens;
  }

  private static kindOf(word: string, isCommand: boolean): CommandTokenKind | null {
    if (isCommand)
      return CommandTokenKind.Command;
    if (Resources.commandPromptOption.test(word))
      return CommandTokenKind.Option;
    return Resources.commandPromptPath.test(word) ? CommandTokenKind.Path : null;
  }

  private static readWord(word: string, start: number, kind: CommandTokenKind | null): readonly CommandToken[] {
    const tokens: CommandToken[] = [];
    let read: number = 0;
    const add = (end: number, added: CommandTokenKind | null): void => {
      if (end > read && !Object.isNull(added))
        tokens.push(new CommandToken(start + read, start + end, added));
      read = end;
    };
    let isQuoted: boolean = false;
    for (const match of word.matchAll(Resources.commandPromptInnerParts)) {
      const isQuote: boolean = match[0] === Resources.doubleQuote;
      add(match.index + (isQuote && isQuoted ? 1 : 0), isQuoted ? CommandTokenKind.String : kind);
      if (isQuote)
        isQuoted = !isQuoted;
      else
        add(match.index + match[0].length, CommandTokenKind.Variable);
    }
    add(word.length, isQuoted ? CommandTokenKind.String : kind);
    return tokens;
  }
}
