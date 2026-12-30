/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Terminal, type IDecoration, type IMarker } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { IXtermCore } from "../../../src/app/interfaces/i-xterm-core.ts";
import { DecorationList } from "../../../src/app/services/decoration-list.ts";
import { DrawnWait } from "../../fixtures/drawn-wait.fixture.ts";

type Service = { forEachDecorationAtCell(x: number, line: number, layer: undefined, found: (decoration: IDecoration) => void): void; readonly decorations: IterableIterator<IDecoration> };

describe("DecorationList", () => {
  let host: HTMLElement;
  let terminal: Terminal;

  const service = (): Service => (terminal as unknown as { readonly _core: { readonly _decorationService: Service } })._core._decorationService;
  const isFound = (decoration: IDecoration): boolean => {
    let isThere: boolean = false;
    service().forEachDecorationAtCell(0, decoration.marker.line, undefined, t => isThere ||= t === decoration);
    return isThere;
  };

  beforeEach(async () => {
    host = document.body.appendChild(document.createElement("div"));
    terminal = new Terminal({ cols: 20, rows: 30, allowProposedApi: true });
    terminal.open(host);
    await new Promise<void>(resolve => terminal.write("\r\n".repeat(29), resolve));
  });

  afterEach(() => {
    terminal.dispose();
    host.remove();
  });

  it("finds every decoration that is left once others went with their markers, in any order", () => {
    DecorationList.mend(terminal);
    const decorate = (line: number): IDecoration | undefined => terminal.registerDecoration({ marker: terminal.registerMarker(line - 29), x: 0, width: 1 });
    const decorations: readonly (IDecoration | undefined)[] = Array.from({ length: 30 }, (_, line) => decorate(line));
    const markers: readonly (IMarker | undefined)[] = decorations.map(t => t?.marker);

    for (const [line, marker] of markers.entries())
      if (line % 3 !== 0)
        marker?.dispose();
    decorations[9]?.dispose();
    decorations[9]?.dispose();
    const left: readonly IDecoration[] = decorations.filter((t, line): t is IDecoration => !Object.isUndefined(t) && line % 3 === 0 && line !== 9);

    expect([...service().decorations]).toEqual(left);
    expect(left.map(t => isFound(t))).toEqual(left.map(() => true));
  });

  it("takes a decoration out of the list once the terminal is idle, and finds it no more", async () => {
    DecorationList.mend(terminal);
    const list: IXtermCore["_decorationService"]["_decorations"] = (terminal as unknown as { readonly _core: IXtermCore })._core._decorationService._decorations;
    const markers: readonly IMarker[] = [0, 1, 2].map(line => terminal.registerMarker(line - 29));
    const [first, second, gone]: readonly (IDecoration | undefined)[] = markers.map(marker => terminal.registerDecoration({ marker, x: 0, width: 1 }));

    expect([...service().decorations]).toEqual([first, second, gone]);
    markers[2]?.dispose();

    await vi.waitFor(() => expect(list._array).toEqual([first, second]), { timeout: DrawnWait.milliseconds });
    expect(list.delete(gone)).toBe(false);
  });
});
