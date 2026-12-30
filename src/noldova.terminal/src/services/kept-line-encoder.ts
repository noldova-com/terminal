/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources as ProtocolResources, type TerminalLine, TerminalTextStyle } from "@noldova/terminal.protocol";

import { Resources } from "../resources.ts";

/** Writes a kept line the way a program would print it, with its colors and nothing else that a terminal obeys. */
export class KeptLineEncoder {
  private static readonly styles: readonly (readonly [number, number])[] = [
    [TerminalTextStyle.Bold, 1], [TerminalTextStyle.Dim, 2], [TerminalTextStyle.Italic, 3], [TerminalTextStyle.Underline, 4], [TerminalTextStyle.Blink, 5],
    [TerminalTextStyle.Inverse, 7], [TerminalTextStyle.Invisible, 8], [TerminalTextStyle.Strikethrough, 9], [TerminalTextStyle.Overline, 53]
  ];

  public static encode(line: TerminalLine): string {
    const content: string = line.text.replace(Resources.controlCharacters, Resources.controlReplacement);
    let text: string = String.empty;
    let offset: number = 0;
    for (const run of line.runs) {
      const codes: readonly number[] = [0, ...KeptLineEncoder.styles.filter(([style]) => (run.style & style) !== 0).map(([, code]) => code),
        ...KeptLineEncoder.color(run.foreground, 38), ...KeptLineEncoder.color(run.background, 48)];
      text += `\u001b[${codes.join(";")}m${content.slice(offset, offset + run.length)}`;
      offset += run.length;
    }
    return text + Resources.styleReset;
  }

  private static color(color: number, selector: number): readonly number[] {
    if (color < 0)
      return [];
    if (color < ProtocolResources.paletteSize)
      return [selector, 5, color];
    const rgb: number = color - ProtocolResources.rgbColor;
    return [selector, 2, (rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff];
  }
}
