/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IWindowPartContext } from "@noldova/desktop.window";
import type { ClipboardWriter } from "@noldova/ui.components.angular";

import { Resources } from "../../resources.ts";

export class CommandOutput {
  /** Copies everything a command printed, also what the window hasn't loaded, and gives what to say about it. */
  public static async copyAsync(context: IWindowPartContext, clipboard: ClipboardWriter, sessionId: string, commandId: number): Promise<string> {
    let text: string = String.empty;
    let isCut: boolean = false;
    for (let start: number | null = 0; !Object.isNull(start);) {
      const part: { readonly text: string; readonly next: number | null; readonly isCut: boolean } =
        await context.requestAsync(Resources.commandOutputMethod, { sessionId, commandId, start }) as unknown as typeof part;
      text += part.text;
      isCut ||= part.isCut;
      start = part.next;
    }
    if (isCut && text.startsWith("\n"))
      text = text.slice(1);
    if (text === String.empty)
      return Resources.nothingToCopy;
    return await clipboard.writeTextAsync(text) ? Resources.formatOutputCopied(text.split("\n").length, isCut) : Resources.copyFailed;
  }
}
