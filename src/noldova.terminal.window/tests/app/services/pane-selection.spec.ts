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
    const rows: (number | undefined)[] = [];
    for (const shift of [0, 1]) {
      const read: SelectedRows | null = selection.read();
      terminal.clearSelection();
      selection.restore(read, shift);
      rows.push(terminal.getSelectionPosition()?.start.y);
    }

    expect([rows, selection.text]).toEqual([[0, 0], "one"]);
  });

  it("keeps the text alone when it is not there any more, until the next click in the pane", () => {
    terminal.select(0, 2, 5);
    selection.restore(selection.read(), 4);
    const lost: readonly [boolean, boolean, string] = [terminal.hasSelection(), selection.isThere, selection.text];
    const stop: () => void = selection.follow(host, () => undefined);

    host.dispatchEvent(new MouseEvent("mousedown", { button: 2 }));
    stop();

    expect([lost, selection.isThere]).toEqual([[false, true, "three"], false]);
  });

  const writeAsync = (text: string): Promise<void> => new Promise<void>(resolve => terminal.write(text, resolve));
  const readSelected = (): readonly [string, number | undefined, number | undefined] =>
    [terminal.getSelection().replaceAll("\r\n", "\n"), terminal.getSelectionPosition()?.start.y, terminal.getSelectionPosition()?.end.x];

  const ends: readonly (readonly [string, string, string, number, number, readonly [string, number, number]])[] = [
    ["has printed blanks at the ends of its lines, which the stored lines don't have", "one  \r\ntwo   \r\nthree", "one\r\ntwo\r\nthree", 0, 26, ["one\ntwo", 0, 3]],
    ["starts inside a line and goes on over an empty one", "one\r\n\r\nthree", "one\r\n\r\nthree", 1, 41, ["ne\n\nth", 0, 2]],
    ["ends with an empty line", "one\r\n\r\n\r\nthree", "one\r\n\r\n\r\nthree", 0, 60, ["one\n", 0, 20]],
    ["ends with a wide character", "one\r\nab\u4f60", "one\r\nab\u4f60", 0, 24, ["one\nab\u4f60", 0, 4]],
    ["goes over a line that takes two rows", `${"x".repeat(25)}\r\nend`, `${"x".repeat(25)}\r\nend`, 15, 27, [`${"x".repeat(10)}\nen`, 0, 2]]
  ];
  it.each(ends)("selects the same text again when it %s", async (_name, before, now, column, length, expected) => {
    terminal.reset();
    await writeAsync(before);
    terminal.select(column, 0, length);
    const read: SelectedRows | null = selection.read();
    terminal.reset();
    await writeAsync(now);

    selection.restore(read, 0);

    expect(readSelected()).toEqual(expected);
  });

  it("selects the same lines again when a drag ended at the start of the next one, whose line break xterm can't select again", () => {
    const screen: DOMRect = host.querySelector(".xterm-screen")?.getBoundingClientRect() ?? new DOMRect();
    const send = (target: EventTarget | null, type: string, row: number, buttons: number): boolean | undefined => target?.dispatchEvent(new MouseEvent(type,
      { bubbles: true, detail: 1, button: 0, buttons, clientX: screen.left + 1, clientY: screen.top + (row + 0.5) * screen.height / terminal.rows }));
    send(host.querySelector(".xterm-screen"), "mousedown", 0, 1);
    send(document, "mousemove", 2, 1);
    send(document, "mouseup", 2, 0);
    const before: string = selection.text.replaceAll("\r\n", "\n");

    selection.restore(selection.read(), 0);

    expect([before, readSelected()]).toEqual(["one\ntwo\n", ["one\ntwo", 0, 3]]);
  });

  const others: readonly (readonly [string, string])[] = [
    ["another line", "one\r\nten\r\nthree"], ["another last line", "one\r\ntwo\r\nthorn"], ["a longer line", "one\r\ntwos\r\nthree"], ["fewer lines", "one\r\ntwo"]
  ];
  it.each(others)("keeps the text alone when the terminal shows %s now", async (_name, now) => {
    terminal.select(0, 0, 45);
    const { text } = selection;
    const read: SelectedRows | null = selection.read();
    terminal.reset();
    await writeAsync(now);

    selection.restore(read, 0);

    expect([terminal.hasSelection(), selection.isThere, selection.text]).toEqual([false, true, text]);
  });

  it("keeps blanks alone, which no longer show", () => {
    terminal.select(10, 0, 5);
    const read: SelectedRows | null = selection.read();

    selection.restore(read, 0);

    expect([terminal.hasSelection(), selection.isThere]).toEqual([false, true]);
  });

  it("selects the same text again in a line that wraps elsewhere once the terminal has another width", async () => {
    terminal.reset();
    await writeAsync(`first\r\n${"abcdefghijklmnopqrstuvwxyz".repeat(2)}\r\nlast`);
    terminal.select(4, 2, 50);
    const { text } = selection;
    const seen: (readonly [string, boolean])[] = [];
    for (const columns of [14, 30, 20]) {
      selection.resize(columns, 4);
      seen.push([selection.text, terminal.hasSelection()]);
    }
    terminal.clearSelection();
    selection.resize(25, 4);

    expect(text.replaceAll("\r\n", "\n")).toBe("yzabcdefghijklmnopqrstuvwxyz\nlast");
    expect(seen).toEqual([[text, true], [text, true], [text, true]]);
    expect([terminal.cols, selection.isThere]).toEqual([25, false]);
  });

  it("gives its text while the terminal is drawn, and doesn't select it again once it was let go of", () => {
    terminal.select(0, 0, 3);
    const read: SelectedRows | null = selection.read();
    terminal.clearSelection();
    const during: readonly [boolean, string] = [selection.isThere, selection.text];
    selection.forget();

    selection.restore(read, 0);

    expect([during, terminal.hasSelection(), selection.isThere]).toEqual([[true, "one"], false, false]);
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
