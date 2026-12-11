/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { PassThrough } from "node:stream";

import { describe, expect, it, vi } from "vitest";

import { RuntimeWarnings } from "./runtime-warnings.fixture.ts";

describe("RuntimeWarnings", () => {
  it("keeps what a sink is written since the last clear, prints it under a heading, and prints nothing when it holds none", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sink: PassThrough = RuntimeWarnings.createSink();
    let printedEmpty: number;
    let printed: unknown[][];

    try {
      sink.write("before\n");
      await new Promise(resolve => setImmediate(resolve));
      RuntimeWarnings.clear();
      RuntimeWarnings.print();
      printedEmpty = log.mock.calls.length;
      sink.write("The program ended without a code.\n");
      await new Promise(resolve => setImmediate(resolve));
      RuntimeWarnings.print();
      printed = [...log.mock.calls];
    } finally {
      log.mockRestore();
      RuntimeWarnings.clear();
    }

    expect([printedEmpty, printed]).toEqual([0, [["The runtime's warnings during this test:\nThe program ended without a code.\n"]]]);
  });
});
