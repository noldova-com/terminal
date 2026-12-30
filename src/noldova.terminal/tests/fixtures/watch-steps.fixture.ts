/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { FSWatcher, WatchListener } from "node:fs";

export class Watch {
  public readonly listener: WatchListener<string>;
  public readonly watcher: FSWatcher;
  public isOpen: boolean = true;

  public constructor(listener: WatchListener<string>, watcher: FSWatcher) {
    this.listener = listener;
    this.watcher = watcher;
  }
}

export class WatchSteps {
  public readonly watches: Map<string, Watch> = new Map<string, Watch>();
  public failing: string | null = null;
  public unlisted: string | null = null;
  public isDelivering: boolean = true;
  public isWriteFailing: boolean = false;
  public isEchoingSentinels: boolean = false;
  public beforeOpen: ((file: string) => Promise<void>) | null = null;
  public unnamedEvents: number = 0;
  public readonly calls: string[] = [];

  /** Keeps the open watches: the one on the marks' folder stays open for as long as the process runs. */
  public reset(): void {
    for (const [folder, watch] of this.watches)
      if (!watch.isOpen)
        this.watches.delete(folder);
    this.failing = null;
    this.unlisted = null;
    this.isDelivering = true;
    this.isWriteFailing = false;
    this.isEchoingSentinels = false;
    this.beforeOpen = null;
    this.unnamedEvents = 0;
    this.calls.length = 0;
  }
}
