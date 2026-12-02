/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class ProgramCall {
  public readonly file: string;
  public readonly args: readonly string[];

  public constructor(file: string, args: readonly string[]) {
    this.file = file;
    this.args = args;
  }
}
