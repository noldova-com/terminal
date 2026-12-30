/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { LineRun } from "./line-run.ts";

export class LineRunGroup {
  public readonly head: LineRun;
  private readonly items: LineRun[];
  private lastRun: LineRun;

  public constructor(head: LineRun) {
    this.head = head;
    this.items = [head];
    this.lastRun = head;
  }

  public get runs(): readonly LineRun[] {
    return this.items;
  }

  public get last(): LineRun {
    return this.lastRun;
  }

  public add(run: LineRun): void {
    this.items.push(run);
    this.lastRun = run;
  }
}
