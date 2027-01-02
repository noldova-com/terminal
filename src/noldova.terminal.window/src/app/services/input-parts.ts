/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources as ProtocolResources } from "@noldova/terminal.protocol";

import { Resources } from "../../resources.ts";

export class InputParts {
  /** The parts of an input in their order, each at most as long as one request takes. None ends inside a character of two units, and an empty input has none. */
  public static split(data: string): readonly string[] {
    const parts: string[] = [];
    for (let start: number = 0; start < data.length;) {
      const end: number = start + ProtocolResources.maximumInputLength;
      const part: string = data.slice(start, Resources.splitCharacter.test(data.slice(end - 1, end + 1)) ? end - 1 : end);
      parts.push(part);
      start += part.length;
    }
    return parts;
  }
}
