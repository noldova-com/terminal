/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ToolWord } from "./tool-word.ts";

export class ToolCommand {
  public readonly name: string;
  public readonly words: readonly ToolWord[];

  public constructor(name: string, words: readonly ToolWord[]) {
    this.name = name;
    this.words = words;
  }
}
