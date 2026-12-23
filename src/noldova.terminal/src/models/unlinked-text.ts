/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class UnlinkedText {
  public readonly text: string | null;
  public readonly isLink: boolean;

  public constructor(text: string | null, isLink: boolean = false) {
    this.text = text;
    this.isLink = isLink;
  }
}
