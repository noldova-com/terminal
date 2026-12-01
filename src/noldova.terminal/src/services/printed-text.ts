/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Resources } from "../resources.ts";
import { EscapeStripper } from "./escape-stripper.ts";

export class PrintedText {
  private readonly stripper: EscapeStripper = new EscapeStripper();

  public isVisible(data: string): boolean {
    let line: string[] = [];
    let column: number = 0;
    for (const part of data.split(Resources.printedTextBreaks)) {
      if (part === Resources.carriageReturn) {
        column = 0;
        continue;
      }
      if (part === Resources.lineFeed) {
        if (!PrintedText.isBlank(line))
          return true;
        line = [];
        column = 0;
        continue;
      }
      for (const character of this.stripper.strip(part)) {
        line[column] = character;
        column++;
      }
    }
    return !PrintedText.isBlank(line);
  }

  private static isBlank(line: readonly string[]): boolean {
    return line.join("").trim().length === 0;
  }
}
