/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */


import "@noldova/context.core";

import { Resources } from "../resources.ts";
import { PatternPart } from "./pattern-part.ts";
import type { PatternToken } from "./pattern-token.ts";

export class ShellDateFormats {
  public readonly shortDate: string;
  public readonly longDate: string;
  public readonly shortTime: string;
  public readonly longTime: string;
  public readonly timeStyle: string;

  private constructor(shortDate: string, longDate: string, time: string, timeStyle: string) {
    this.shortDate = shortDate;
    this.longDate = longDate;
    this.shortTime = time;
    this.longTime = time;
    this.timeStyle = timeStyle;
  }

  public static create(timeFormat: string, dateTimeFormat: string): ShellDateFormats {
    const parts: readonly PatternPart[] = ShellDateFormats.partsOf(dateTimeFormat);
    const dates: readonly number[] = parts.flatMap((t, index) => t.token?.isDate === true ? [index] : []);
    const date: readonly PatternPart[] = dates.length === 0 ? ShellDateFormats.partsOf(Resources.fallbackDatePattern)
      : parts.slice(Math.min(...dates), Math.max(...dates) + 1);
    return new ShellDateFormats(ShellDateFormats.toDotNet(ShellDateFormats.withoutWeekday(date)), ShellDateFormats.toDotNet(date),
      ShellDateFormats.toDotNet(ShellDateFormats.partsOf(timeFormat)), Resources.timeStylePrefix + ShellDateFormats.toStrftime(parts));
  }

  private static partsOf(pattern: string): PatternPart[] {
    const parts: PatternPart[] = [];
    let literal: string = "";
    let index: number = 0;
    while (index < pattern.length) {
      const token: PatternToken | undefined = Resources.patternTokens.find(t => pattern.startsWith(t.pattern, index));
      if (pattern.startsWith(Resources.patternQuote, index)) {
        const end: number = pattern.indexOf(Resources.patternQuote, index + 1);
        const stop: number = end < 0 ? pattern.length : end;
        literal += pattern.slice(index + 1, stop);
        index = stop + 1;
      }
      else if (Object.isUndefined(token)) {
        literal += pattern.charAt(index);
        index++;
      }
      else {
        parts.push(...ShellDateFormats.literalOf(literal), new PatternPart(token, token.pattern));
        literal = "";
        index += token.pattern.length;
      }
    }
    parts.push(...ShellDateFormats.literalOf(literal));
    return parts;
  }

  private static literalOf(text: string): readonly PatternPart[] {
    return text.length === 0 ? [] : [new PatternPart(null, text)];
  }

  private static withoutWeekday(parts: readonly PatternPart[]): PatternPart[] {
    const dropped: Set<number> = new Set<number>();
    for (const [index, part] of parts.entries()) {
      if (part.token?.isWeekday !== true)
        continue;
      const neighbor: number = index === parts.length - 1 ? index - 1 : index + 1;
      dropped.add(index);
      if (parts[neighbor]?.token === null)
        dropped.add(neighbor);
    }
    const kept: PatternPart[] = parts.filter((_, index) => !dropped.has(index));
    const first: number = kept.findIndex(t => !Object.isNull(t.token));
    return first < 0 ? ShellDateFormats.partsOf(Resources.fallbackDatePattern) : kept.slice(first, kept.findLastIndex(t => !Object.isNull(t.token)) + 1);
  }

  private static toDotNet(parts: readonly PatternPart[]): string {
    return parts.map(t => Object.isNull(t.token)
      ? [...t.text].map(character => character === Resources.patternSpace ? character : Resources.dotNetEscape + character).join("") : t.token.dotNet).join("");
  }

  private static toStrftime(parts: readonly PatternPart[]): string {
    return parts.map(t => Object.isNull(t.token)
      ? t.text.replaceAll(Resources.strftimePercent, Resources.strftimeEscapedPercent).replaceAll(Resources.lineFeed, Resources.patternSpace)
      : t.token.strftime).join("");
  }
}
