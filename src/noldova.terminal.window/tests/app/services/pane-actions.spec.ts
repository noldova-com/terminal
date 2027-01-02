/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it } from "vitest";

import type { IPaneActions } from "../../../src/app/interfaces/i-pane-actions.ts";
import { PaneActions } from "../../../src/app/services/pane-actions.ts";

function createActions(isShown: () => boolean): IPaneActions {
  return { isShown, find: () => undefined, findNext: () => undefined, clear: () => undefined };
}

describe("PaneActions", () => {
  it("gives the pane used last while it shows, and none once it left", () => {
    let isShown: boolean = true;
    const first: IPaneActions = createActions(() => true);
    const second: IPaneActions = createActions(() => isShown);
    const seen: (IPaneActions | null)[] = [PaneActions.last];

    PaneActions.use(first);
    PaneActions.use(second);
    PaneActions.leave(first);
    seen.push(PaneActions.last);
    isShown = false;
    seen.push(PaneActions.last);
    isShown = true;
    PaneActions.leave(second);
    seen.push(PaneActions.last);

    expect(seen).toEqual([null, second, null, null]);
  });
});
