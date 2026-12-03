/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class KeyBinding {
  public readonly key: KeyboardEventInit;
  public readonly command: string;

  public constructor(key: KeyboardEventInit, command: string) {
    this.key = key;
    this.command = command;
  }
}
