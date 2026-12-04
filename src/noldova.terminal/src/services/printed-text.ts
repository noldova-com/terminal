/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources } from "../resources.ts";
import { EscapeStripper } from "./escape-stripper.ts";

export class PrintedText {
  private readonly stripper: EscapeStripper = new EscapeStripper();
  private line: string[] = [];
  private column: number = 0;

  public isVisible(data: string): boolean {
    for (const part of data.split(Resources.printedTextBreaks)) {
      if (part === Resources.carriageReturn) {
        this.column = 0;
        continue;
      }
      if (part === Resources.lineFeed) {
        if (!PrintedText.isBlank(this.line))
          return true;
        this.line = [];
        this.column = 0;
        continue;
      }
      for (const character of this.stripper.strip(part)) {
        this.line[this.column] = character;
        this.column++;
      }
    }
    return !PrintedText.isBlank(this.line) && !PrintedText.isLineEndMark(this.line);
  }

  private static isBlank(line: readonly string[]): boolean {
    return line.join(String.empty).trim().length === 0;
  }

  private static isLineEndMark(line: readonly string[]): boolean {
    return Resources.lineEndMarks.includes(line.join(String.empty).trimEnd());
  }
}
