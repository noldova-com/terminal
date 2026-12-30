/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { type IDisposable, type IMarker, Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DecoratedRows } from "../../../src/app/services/decorated-rows.ts";

describe("DecoratedRows", () => {
  let host: HTMLElement;
  let terminal: Terminal;

  const drawnAsync = (change: () => void): Promise<string> => new Promise<string>(resolve => {
    const drawn: IDisposable = terminal.onRender(({ start, end }) => {
      drawn.dispose();
      resolve(`${start}-${end}`);
    });
    change();
  });
  const decorate = (rowsAbove: number): number => {
    const marker: IMarker = terminal.registerMarker(-rowsAbove);
    terminal.registerDecoration({ marker, width: 2, foregroundColor: "#ff0000" });
    return marker.line;
  };

  beforeEach(async () => {
    host = document.createElement("div");
    document.body.append(host);
    terminal = new Terminal({ cols: 20, rows: 5, allowProposedApi: true });
    await drawnAsync(() => terminal.open(host));
    await drawnAsync(() => terminal.write("1\r\n2\r\n3\r\n4\r\n5\r\n6\r\n7\r\n8"));
  });

  afterEach(() => {
    terminal.dispose();
    host.remove();
  });

  it("draws the changed row alone, where a decoration of its own draws them all", async () => {
    expect(await drawnAsync(() => DecoratedRows.change(terminal, () => [decorate(1)]))).toBe("3-3");
    expect(await drawnAsync(() => decorate(2))).toBe("0-4");
  });

  it("leaves out rows that aren't on the screen, above it and below", async () => {
    expect(await drawnAsync(() => DecoratedRows.change(terminal, () => [-1, decorate(6), decorate(3), 8]))).toBe("1-1");
  });

  it("lets every row be drawn again after a change that failed", async () => {
    expect(() => DecoratedRows.change(terminal, () => {
      throw new Error("No change.");
    })).toThrow("No change.");
    expect(await drawnAsync(() => decorate(1))).toBe("0-4");
  });
});
