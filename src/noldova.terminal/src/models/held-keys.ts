/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

/** Keys that wait until the process has its answer about the cursor's place. */
export class HeldKeys {
  public readonly data: string;
  public readonly failed: ((error: unknown) => void) | null;

  public constructor(data: string, failed: ((error: unknown) => void) | null) {
    this.data = data;
    this.failed = failed;
  }
}
