/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class RightPromptSpan {
  public readonly start: number;
  public end: number | null = null;

  public constructor(start: number) {
    this.start = start;
  }
}
