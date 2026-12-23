/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TimingFactorInvalidException } from "../exceptions/timing-factor-invalid.exception.ts";

export class TimingFactor {
  public static parse(value: string | undefined, fallback: number): number {
    if (Object.isUndefined(value) || value === "")
      return fallback;
    const factor: number = Number(value);
    if (!Number.isFinite(factor) || factor < 1)
      throw new TimingFactorInvalidException(value);
    return factor;
  }
}
