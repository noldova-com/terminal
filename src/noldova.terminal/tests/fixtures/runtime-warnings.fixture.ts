/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { PassThrough } from "node:stream";

export class RuntimeWarnings {
  private static readonly lines: string[] = [];

  public static get text(): string {
    return RuntimeWarnings.lines.join("");
  }

  public static createSink(): PassThrough {
    const sink: PassThrough = new PassThrough();
    sink.setEncoding("utf8");
    sink.on("data", (t: string) => RuntimeWarnings.lines.push(t));
    return sink;
  }

  public static clear(): void {
    RuntimeWarnings.lines.length = 0;
  }

  public static print(): void {
    if (RuntimeWarnings.lines.length > 0)
      console.log(`The runtime's warnings during this test:\n${RuntimeWarnings.text}`);
  }
}
