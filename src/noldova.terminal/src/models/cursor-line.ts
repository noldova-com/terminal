/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

export class CursorLine {
  public readonly text: string;
  public readonly beforeCursor: string;
  public readonly title: string;

  public constructor(text: string, beforeCursor: string, title: string) {
    this.text = text;
    this.beforeCursor = beforeCursor;
    this.title = title;
  }

  public isExactly(prompt: string): boolean {
    return this.beforeCursor === prompt && this.text.trimEnd() === prompt;
  }

  public startsWith(prompt: string): boolean {
    return this.beforeCursor.startsWith(prompt);
  }
}
