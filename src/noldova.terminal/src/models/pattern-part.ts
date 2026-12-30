/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */


import "@noldova/context.core";

import type { PatternToken } from "./pattern-token.ts";

export class PatternPart {
  public readonly token: PatternToken | null;
  public readonly text: string;

  public constructor(token: PatternToken | null, text: string) {
    this.token = token;
    this.text = text;
  }
}
