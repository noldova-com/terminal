/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { type Signal, signal } from "@angular/core";

export class LaunchedTab {
  public static readonly none: LaunchedTab = new LaunchedTab(null, () => undefined, signal<boolean>(false));

  public readonly showAsync: ((isFocused: boolean, revealDock: boolean) => Promise<void>) | null;
  public readonly hideDock: () => void;
  public readonly isShown: Signal<boolean>;

  public constructor(showAsync: ((isFocused: boolean, revealDock: boolean) => Promise<void>) | null, hideDock: () => void, isShown: Signal<boolean>) {
    this.showAsync = showAsync;
    this.hideDock = hideDock;
    this.isShown = isShown;
  }
}
