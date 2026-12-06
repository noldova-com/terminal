/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Resources } from "../../resources.ts";
import type { ToolCallContext } from "./tool-call-context.ts";

export class AnswerDeadline {
  private readonly controller: AbortController;
  private readonly callSignal: AbortSignal;
  private readonly timer: NodeJS.Timeout;
  private readonly onCallEnd: () => void;

  public constructor(context: ToolCallContext) {
    const controller: AbortController = new AbortController();
    this.controller = controller;
    this.callSignal = context.signal;
    this.onCallEnd = (): void => controller.abort();
    this.timer = setTimeout(this.onCallEnd, Math.max(0, context.deadline - Date.now() - Resources.answerMarginMilliseconds));
    this.callSignal.addEventListener(Resources.abortEvent, this.onCallEnd, { once: true });
    if (this.callSignal.aborted)
      this.onCallEnd();
  }

  public get signal(): AbortSignal {
    return this.controller.signal;
  }

  public end(): void {
    clearTimeout(this.timer);
    this.callSignal.removeEventListener(Resources.abortEvent, this.onCallEnd);
  }
}
