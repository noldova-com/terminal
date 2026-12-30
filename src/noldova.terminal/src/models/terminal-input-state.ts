/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { InputState } from "../enums/input-state.ts";

export class TerminalInputState {
  public readonly state: InputState;
  /** Whether it shows another computer over ssh, whose password prompts can't be seen from here. */
  public readonly isRemote: boolean;

  public constructor(state: InputState, isRemote: boolean = false) {
    this.state = state;
    this.isRemote = isRemote;
  }
}
