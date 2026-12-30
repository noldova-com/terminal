/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import "@noldova/context.core";

import { afterEach, describe, expect, it, vi } from "vitest";

import { LetterBaseline } from "../../../src/app/services/letter-baseline.ts";
import { CanvasTerminal } from "../../fixtures/canvas-terminal.fixture.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";

describe("LetterBaseline", () => {
  const ends: (() => void)[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const end of ends.splice(0).reverse())
      end();
  });

  const open = (): CanvasTerminal => {
    const opened: CanvasTerminal = new CanvasTerminal();
    ends.push(() => opened.close());
    return opened;
  };

  it("follows the canvas when the page gives it a pixel less, which the addon answers by a drawing that xterm tells nobody of", async () => {
    const opened: CanvasTerminal = open();
    const baseline: LetterBaseline = new LetterBaseline(opened.terminal, opened.addon);
    ends.push(() => baseline.dispose());
    const canvas: HTMLCanvasElement | undefined = opened.canvas;
    const height: number = canvas?.height ?? 0;
    const line: number = opened.line;

    canvas?.style.setProperty("height", `${height - 1}px`);

    await vi.waitFor(() => expect([canvas?.height, opened.line]).toEqual([height - 1, line - 1]), { timeout: SpecWait.milliseconds });
    expect(line).toBeGreaterThan(0);
  });

  it("gives the text over the canvas back its own line when it is disposed", () => {
    const opened: CanvasTerminal = open();
    const baseline: LetterBaseline = new LetterBaseline(opened.terminal, opened.addon);
    const before: boolean = opened.isMarked;

    baseline.dispose();

    expect([before, opened.isMarked]).toEqual([true, false]);
  });

  it("writes nothing for a terminal without an element", () => {
    const opened: CanvasTerminal = open();
    vi.spyOn(opened.terminal, "element", "get").mockReturnValue(undefined);

    const baseline: LetterBaseline = new LetterBaseline(opened.terminal, opened.addon);
    baseline.dispose();

    expect([opened.isMarked, opened.line]).toEqual([false, Number.NaN]);
  });

  it("stands the line at the foot of a letter's box where the browser can't measure the font", () => {
    const opened: CanvasTerminal = open();
    const measured: LetterBaseline = new LetterBaseline(opened.terminal, opened.addon);
    measured.dispose();
    const line: number = opened.line;
    vi.spyOn(OffscreenCanvas.prototype, "getContext").mockReturnValue(null);

    const baseline: LetterBaseline = new LetterBaseline(opened.terminal, opened.addon);
    ends.push(() => baseline.dispose());

    expect(opened.line).toBeGreaterThan(line);
  });
});
