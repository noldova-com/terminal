/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ShellState } from "../enums/shell-state.ts";
import type { ClearPlace } from "./clear-place.ts";

/** One shell a terminal had, with everything that is kept of it. Nothing of it stands with the terminal, which can have a new shell while this one still runs. */
export interface ShellRecord {
  readonly id: string;
  readonly terminalId: string;
  /** The terminal host that has it; null until one said so. */
  readonly hostId: string | null;
  /** Its name in the terminal host. */
  readonly key: string;
  readonly nonce: string | null;
  /** The mark of the last clear in it, see ClearMark. */
  readonly cleared: string | null;
  /** Where its text stands among those of its terminal. Before the place up to which that was cleared, nobody gets to see it. */
  readonly place: ClearPlace;
  readonly state: ShellState;
  /** The person closed it: nothing of it is shown any more, and it goes once its end is sure. That says nothing of whether its start or its end is sure. */
  readonly isClosed: boolean;
  /** Its text comes from another machine, or goes on with one that does. */
  readonly isRemote: boolean;
}
