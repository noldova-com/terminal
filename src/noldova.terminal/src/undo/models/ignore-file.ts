/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IgnorePattern } from "./ignore-pattern.ts";

export class IgnoreFile {
  public readonly prefix: string;
  private readonly patterns: readonly IgnorePattern[];

  public constructor(prefix: string, patterns: readonly IgnorePattern[]) {
    this.prefix = prefix;
    this.patterns = patterns;
  }

  public decide(relativePath: string, isFolder: boolean, isIgnored: boolean): boolean {
    let decided: boolean = isIgnored;
    for (const pattern of this.patterns)
      if (pattern.matches(relativePath, isFolder))
        decided = !pattern.isNegated;
    return decided;
  }
}
