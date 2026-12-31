/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { RegistryValue } from "./registry-value.ts";

/** One key's variables as reg.exe exported them. */
export class RegistryScope {
  public readonly values: ReadonlyMap<string, RegistryValue>;
  public readonly byteCount: number;
  /** Whether the export ends as reg.exe ends one, with an empty line; one cut short between two values reads without an error. */
  public readonly isWhole: boolean;

  public constructor(values: ReadonlyMap<string, RegistryValue>, byteCount: number, isWhole: boolean) {
    this.values = values;
    this.byteCount = byteCount;
    this.isWhole = isWhole;
  }
}
