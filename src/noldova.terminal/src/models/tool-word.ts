/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class ToolWord {
  public readonly name: string;
  public readonly description: string;

  public constructor(name: string, description: string) {
    this.name = name;
    this.description = description;
  }
}
