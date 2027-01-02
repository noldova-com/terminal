/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { DrawnPromptWatch } from "./drawn-prompt-watch.ts";

/** Reads what is drawn on the terminal's two screens. The alternate one starts empty each time a program switches to it. */
export class DrawnPrompts {
  private readonly normal: DrawnPromptWatch = new DrawnPromptWatch(false);
  private readonly alternate: DrawnPromptWatch = new DrawnPromptWatch(true);
  /** The screen the terminal shows. */
  public current: DrawnPromptWatch = this.normal;

  public get isAsking(): boolean {
    return this.normal.isAsking || this.alternate.isAsking;
  }

  public show(isAlternate: boolean): void {
    this.alternate.reset();
    this.current = isAlternate ? this.alternate : this.normal;
  }

  public reset(): void {
    this.normal.reset();
    this.alternate.reset();
  }
}
