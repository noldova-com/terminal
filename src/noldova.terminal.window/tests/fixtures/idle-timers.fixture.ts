/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { vi } from "vitest";

export class IdleTimers {
  public static useFake(): void {
    vi.useFakeTimers({ toNotFake: ["requestIdleCallback", "cancelIdleCallback"] });
  }
}
