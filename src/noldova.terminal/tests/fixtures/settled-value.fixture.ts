/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class SettledValue<T> {
  public value: T | null = null;

  public set(value: T): void {
    this.value = value;
  }
}
