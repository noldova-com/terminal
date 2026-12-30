/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { WatchListener } from "node:fs";

export class OpenWatches {
  public readonly listeners: Map<string, WatchListener<string>> = new Map<string, WatchListener<string>>();
  public readonly open: Set<string> = new Set<string>();

  public clear(): void {
    this.listeners.clear();
    this.open.clear();
  }
}
