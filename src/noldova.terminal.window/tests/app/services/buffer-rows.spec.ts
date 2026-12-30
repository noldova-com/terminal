/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";

import { BufferRows } from "../../../src/app/services/buffer-rows.ts";

describe("BufferRows", () => {
  it("gives a row's line, and none past the last row once a wider terminal needs fewer rows", async () => {
    const terminal: Terminal = new Terminal({ cols: 20, rows: 5 });
    await new Promise<void>(resolve => terminal.write(`${"a".repeat(200)}\r\n$ `, resolve));

    terminal.resize(80, 5);

    expect(BufferRows.lineAt(terminal.buffer.active, 0)?.translateToString(true)).toBe("a".repeat(80));
    expect(BufferRows.lineAt(terminal.buffer.active, terminal.buffer.active.length)).toBeUndefined();
    terminal.dispose();
  });
});
