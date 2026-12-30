/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */


import "@noldova/context.core";

export class PatternToken {
  public readonly pattern: string;
  public readonly dotNet: string;
  public readonly strftime: string;
  public readonly isDate: boolean;
  public readonly isWeekday: boolean;

  public constructor(pattern: string, dotNet: string, strftime: string, isDate: boolean, isWeekday: boolean = false) {
    this.pattern = pattern;
    this.dotNet = dotNet;
    this.strftime = strftime;
    this.isDate = isDate;
    this.isWeekday = isWeekday;
  }
}
