/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SelectedRows } from "../../../src/app/models/selected-rows.ts";
import { PaneSelection } from "../../../src/app/services/pane-selection.ts";

describe("PaneSelection", () => {
  let host: HTMLElement;
  let terminal: Terminal;
  let selection: PaneSelection;

  beforeEach(async () => {
    host = document.createElement("div");
    document.body.append(host);
    terminal = new Terminal({ cols: 20, rows: 4 });
    terminal.open(host);
    selection = new PaneSelection(terminal);
    await new Promise<void>(resolve => terminal.write("one\r\ntwo\r\nthree\r\ntwo", resolve));
  });

  afterEach(() => {
    terminal.dispose();
    host.remove();
  });

  it("reads nothing without a selection, and restores nothing then", () => {
    const read: SelectedRows | null = selection.read();
    selection.restore(read, 1);

    expect([read, selection.isThere, selection.text]).toEqual([null, false, String.empty]);
  });

  it("selects the same text again so many rows further, or one row beside when a line is in two pieces now", () => {
    terminal.select(0, 0, 3);
    const read: SelectedRows | null = selection.read();
    const rows: (number | undefined)[] = [];
    for (const shift of [0, 1]) {
      terminal.clearSelection();
      selection.restore(read, shift);
      rows.push(terminal.getSelectionPosition()?.start.y);
    }

    expect([rows, selection.text]).toEqual([[0, 0], "one"]);
  });

  it("keeps the text alone when it is not there any more, until the next click in the pane", () => {
    selection.restore(new SelectedRows(0, 0, 0, 4, "gone"), 0);
    const lost: readonly [boolean, boolean, string] = [terminal.hasSelection(), selection.isThere, selection.text];
    const stop: () => void = selection.follow(host, () => undefined);

    host.dispatchEvent(new MouseEvent("mousedown", { button: 2 }));
    stop();

    expect([lost, selection.isThere]).toEqual([[false, true, "gone"], false]);
  });

  it("tells a drag's end once, also when the button was let go out of the window's sight, and takes no other button for a drag", async () => {
    let ends: number = 0;
    const stop: () => void = selection.follow(host, () => ends++);
    const seen: (readonly [boolean, number])[] = [];
    const send = (target: EventTarget, type: string, init: MouseEventInit): void => {
      target.dispatchEvent(new MouseEvent(type, init));
      seen.push([selection.isDragged, ends]);
    };

    send(host, "mousedown", { button: 2 });
    send(host, "mousedown", { button: 0 });
    send(window, "mousemove", { buttons: 1 });
    send(window, "mousemove", { buttons: 0 });
    send(window, "mouseup", {});
    send(host, "mousedown", { button: 0 });
    const waiting: Promise<void> = selection.whileDraggedAsync();
    stop();
    await waiting;
    send(window, "mouseup", {});

    expect(seen).toEqual([[false, 0], [true, 0], [true, 0], [false, 1], [false, 1], [true, 1], [false, 1]]);
  });
});
