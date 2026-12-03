/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ReachedKey } from "./reached-key.fixture.ts";

export class KeyRecorder implements EventListenerObject {
  public readonly reached: ReachedKey[] = [];

  public handleEvent(event: Event): void {
    if (event instanceof KeyboardEvent)
      this.reached.push(ReachedKey.of(event));
  }
}
