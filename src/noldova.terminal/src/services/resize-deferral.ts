/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";
import type { TerminalSize } from "@noldova/terminal.protocol";

import { Resources } from "../resources.ts";

export class ResizeDeferral {
  private readonly apply: (size: TerminalSize) => void;
  private isEchoDue: boolean = false;
  private pending: TerminalSize | null = null;
  private limit: NodeJS.Timeout | undefined = undefined;

  public constructor(apply: (size: TerminalSize) => void) {
    this.apply = apply;
  }

  public typed(): void {
    this.isEchoDue = true;
  }

  public receive(): void {
    this.isEchoDue = false;
    this.release();
  }

  public resize(size: TerminalSize, canDefer: boolean): void {
    if (!canDefer || !this.isEchoDue && Object.isNull(this.pending)) {
      this.stop();
      this.apply(size);
      return;
    }
    this.pending = size;
    this.limit ??= setTimeout(() => {
      this.isEchoDue = false;
      this.release();
    }, Resources.resizeEchoMilliseconds);
  }

  public stop(): void {
    clearTimeout(this.limit);
    this.limit = undefined;
    this.pending = null;
    this.isEchoDue = false;
  }

  private release(): void {
    clearTimeout(this.limit);
    this.limit = undefined;
    const size: TerminalSize | null = this.pending;
    this.pending = null;
    if (!Object.isNull(size))
      this.apply(size);
  }
}
