/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import "@noldova/context.core";

import { Resources } from "../../resources.ts";
import type { IPaneActions } from "../interfaces/i-pane-actions.ts";

export class PaneActions {
  private static used: IPaneActions | null = null;
  private static readonly panes: Set<IPaneActions> = new Set<IPaneActions>();
  private static isMenuHere: boolean = false;

  public static get last(): IPaneActions | null {
    return PaneActions.used;
  }

  /** The pane a menu was opened in last, by the pointer or a key, or null after one opened elsewhere. */
  public static get ofMenu(): IPaneActions | null {
    return PaneActions.isMenuHere ? PaneActions.used : null;
  }

  /** Follows where the next menu opens. The menu itself takes the focus, so it can't tell. */
  public static followMenus(): () => void {
    const follow: (event: Event) => void = t => {
      PaneActions.isMenuHere = t.target instanceof Element && !Object.isNull(t.target.closest(Resources.paneSelector));
    };
    document.addEventListener(Resources.contextMenuEvent, follow, { capture: true });
    document.addEventListener(Resources.keyDownEvent, follow, { capture: true });
    return () => {
      document.removeEventListener(Resources.contextMenuEvent, follow, { capture: true });
      document.removeEventListener(Resources.keyDownEvent, follow, { capture: true });
    };
  }

  public static add(pane: IPaneActions): void {
    PaneActions.panes.add(pane);
  }

  public static of(sessionId: string): IPaneActions | null {
    return [...PaneActions.panes].find(t => t.sessionId() === sessionId) ?? null;
  }

  public static use(pane: IPaneActions): void {
    PaneActions.used = pane;
  }

  public static leave(pane: IPaneActions): void {
    PaneActions.panes.delete(pane);
    if (PaneActions.used === pane)
      PaneActions.used = null;
  }
}
