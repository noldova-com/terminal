/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Resources } from "../resources.ts";

export class KnownDescription {
  public readonly description: Promise<string | null>;
  public failedAt: number | null = null;

  public constructor(description: Promise<string | null>) {
    this.description = description;
  }

  public isFresh(now: number): boolean {
    return Object.isNull(this.failedAt) || now - this.failedAt < Resources.describeRetryMilliseconds;
  }
}
