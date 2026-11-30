/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export interface ITerminalMirrorListener {
  onReply(data: string): void;

  onParsed(offset: number): void;

  onTitleChanged(title: string): void;

  onScreenChanged(isAlternate: boolean): void;
}
