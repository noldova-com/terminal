/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class ReachedKey {
  public readonly key: string;
  public readonly isPrevented: boolean;

  public constructor(key: string, isPrevented: boolean) {
    this.key = key;
    this.isPrevented = isPrevented;
  }

  public static of(event: KeyboardEvent): ReachedKey {
    return new ReachedKey(event.key, event.defaultPrevented);
  }
}
