/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { IPaneActions } from "../interfaces/i-pane-actions.ts";

export class PaneActions {
  private static used: IPaneActions | null = null;

  /** The pane the person used last, or null when there is none or it doesn't show now. */
  public static get last(): IPaneActions | null {
    return PaneActions.used?.isShown() === true ? PaneActions.used : null;
  }

  public static use(pane: IPaneActions): void {
    PaneActions.used = pane;
  }

  public static leave(pane: IPaneActions): void {
    if (PaneActions.used === pane)
      PaneActions.used = null;
  }
}
