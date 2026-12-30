/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { JsonValue } from "@noldova/context.json";
import { type IWindowPartContext, type StatusBarItem, StatusBarItemContribution, StatusBarItemState, StatusBarSide } from "@noldova/desktop.window";

/** Says in the status bar that undo and old output are paused while the disk is almost full. */
export class DiskNote {
  private static readonly text: string = "Undo history paused: the disk is almost full";
  private static readonly tooltip: string = "Undo and old output keep nothing new until there is more free space. What they kept before stays.";

  public static serve(context: IWindowPartContext): void {
    const item: StatusBarItem = context.registerStatusBarItem(new StatusBarItemContribution("terminal.diskNote", StatusBarSide.Left, DiskNote.stateOf(false)));
    const show: (value: JsonValue) => void = t => item.update(DiskNote.stateOf((t as { readonly isLow?: unknown } | null)?.isLow === true));
    context.onEvent("terminal.diskRoomChanged", show);
    context.requestAsync("terminal.diskRoom", null).then(show, (error: unknown) => context.log(`The room on the disk couldn't be read: ${error}`));
  }

  private static stateOf(isLow: boolean): StatusBarItemState {
    return new StatusBarItemState(DiskNote.text, { icon: "hard_drive", tooltip: DiskNote.tooltip, isHidden: !isLow });
  }
}
