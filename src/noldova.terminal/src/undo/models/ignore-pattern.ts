/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

export class IgnorePattern {
  private static readonly comment: string = "#";
  private static readonly negation: string = "!";
  private static readonly escape: string = "\\";
  private static readonly separator: string = "/";
  private static readonly anyDepth: string = "**";
  private static readonly trailingSpaces: RegExp = /(?<!\\)\s+$/u;
  private static readonly specialCharacters: RegExp = /[$()+.^{|}]/u;

  public readonly isNegated: boolean;
  public readonly isFolderOnly: boolean;
  private readonly expression: RegExp;

  private constructor(isNegated: boolean, isFolderOnly: boolean, expression: RegExp) {
    this.isNegated = isNegated;
    this.isFolderOnly = isFolderOnly;
    this.expression = expression;
  }

  public static parse(line: string): IgnorePattern | null {
    let text: string = line.replace(IgnorePattern.trailingSpaces, "");
    if (text.length === 0 || text.startsWith(IgnorePattern.comment))
      return null;
    const isNegated: boolean = text.startsWith(IgnorePattern.negation);
    if (isNegated)
      text = text.slice(IgnorePattern.negation.length);
    else if (text.startsWith(`${IgnorePattern.escape}${IgnorePattern.negation}`) || text.startsWith(`${IgnorePattern.escape}${IgnorePattern.comment}`))
      text = text.slice(IgnorePattern.escape.length);
    const isFolderOnly: boolean = text.endsWith(IgnorePattern.separator);
    if (isFolderOnly)
      text = text.slice(0, -IgnorePattern.separator.length);
    if (text.length === 0)
      return null;
    const isAnchored: boolean = text.slice(0, -1).includes(IgnorePattern.separator);
    if (text.startsWith(IgnorePattern.separator))
      text = text.slice(IgnorePattern.separator.length);
    const body: string = IgnorePattern.expressionOf(text);
    return new IgnorePattern(isNegated, isFolderOnly, new RegExp(isAnchored ? `^${body}$` : `^(?:.*/)?${body}$`, "u"));
  }

  public matches(relativePath: string, isFolder: boolean): boolean {
    return (isFolder || !this.isFolderOnly) && this.expression.test(relativePath);
  }

  private static expressionOf(glob: string): string {
    const parts: string[] = [];
    const segments: readonly string[] = glob.split(IgnorePattern.separator);
    for (const [index, segment] of segments.entries()) {
      const isLast: boolean = index === segments.length - 1;
      if (segment === IgnorePattern.anyDepth)
        parts.push(isLast ? ".*" : "(?:.*/)?");
      else
        parts.push(`${IgnorePattern.segmentOf(segment)}${isLast ? "" : "/"}`);
    }
    return parts.join("");
  }

  private static segmentOf(segment: string): string {
    let expression: string = "";
    for (let index = 0; index < segment.length; index++) {
      const character: string = segment.charAt(index);
      if (character === IgnorePattern.escape && index + 1 < segment.length) {
        index++;
        expression += IgnorePattern.literalOf(segment.charAt(index));
      }
      else if (character === "*")
        expression += "[^/]*";
      else if (character === "?")
        expression += "[^/]";
      else if (character === "[") {
        const end: number = segment.indexOf("]", index + 2);
        if (end < 0)
          expression += "\\[";
        else {
          const inside: string = segment.slice(index + 1, end);
          expression += `[${inside.startsWith("!") ? `^${inside.slice(1)}` : inside}]`;
          index = end;
        }
      }
      else
        expression += IgnorePattern.literalOf(character);
    }
    return expression;
  }

  private static literalOf(character: string): string {
    return IgnorePattern.specialCharacters.test(character) || character === "\\" || character === "[" || character === "]" || character === "*" || character === "?"
      ? `\\${character}` : character;
  }
}
