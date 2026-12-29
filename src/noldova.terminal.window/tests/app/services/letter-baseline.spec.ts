/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import "@noldova/context.core";

import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LetterBaseline } from "../../../src/app/services/letter-baseline.ts";
import { Resources } from "../../../src/resources.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";

describe("LetterBaseline", () => {
  const ends: (() => void)[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const end of ends.splice(0).reverse())
      end();
  });

  const open = (): { readonly terminal: Terminal; readonly addon: WebglAddon; readonly host: HTMLElement } => {
    const host: HTMLElement = document.createElement("div");
    host.style.inlineSize = "40rem";
    host.style.blockSize = "20rem";
    document.body.append(host);
    const terminal: Terminal = new Terminal({ fontSize: 13 });
    const addon: WebglAddon = new WebglAddon();
    terminal.open(host);
    terminal.loadAddon(addon);
    ends.push(() => host.remove(), () => terminal.dispose());
    return { terminal, addon, host };
  };
  const lineOf = (host: HTMLElement): number => Number.parseFloat(host.querySelector<HTMLElement>(".xterm")?.style.getPropertyValue(Resources.letterBaselineProperty) ?? "");
  const isMarked = (host: HTMLElement): boolean => !Object.isNull(host.querySelector(`.${Resources.canvasLettersClass}`));

  it("follows the canvas when the page gives it a pixel less, which the addon answers by a drawing that xterm tells nobody of", async () => {
    const { terminal, addon, host } = open();
    const baseline: LetterBaseline = new LetterBaseline(terminal, addon);
    ends.push(() => baseline.dispose());
    const canvas: HTMLCanvasElement | undefined = [...host.querySelectorAll<HTMLCanvasElement>(".xterm-screen > canvas")].at(-1);
    const height: number = canvas?.height ?? 0;
    const line: number = lineOf(host);

    canvas?.style.setProperty("height", `${height - 1}px`);

    await vi.waitFor(() => expect([canvas?.height, lineOf(host)]).toEqual([height - 1, line - 1]), { timeout: SpecWait.milliseconds });
    expect(line).toBeGreaterThan(0);
  });

  it("gives the text over the canvas back its own line when it is disposed", () => {
    const { terminal, addon, host } = open();
    const baseline: LetterBaseline = new LetterBaseline(terminal, addon);
    const before: boolean = isMarked(host);

    baseline.dispose();

    expect([before, isMarked(host)]).toEqual([true, false]);
  });

  it("writes nothing for a terminal without an element", () => {
    const { terminal, addon, host } = open();
    vi.spyOn(terminal, "element", "get").mockReturnValue(undefined);

    const baseline: LetterBaseline = new LetterBaseline(terminal, addon);
    baseline.dispose();

    expect([isMarked(host), lineOf(host)]).toEqual([false, Number.NaN]);
  });

  it("stands the line at the foot of a letter's box where the browser can't measure the font", () => {
    const { terminal, addon, host } = open();
    const measured: LetterBaseline = new LetterBaseline(terminal, addon);
    measured.dispose();
    const line: number = lineOf(host);
    vi.spyOn(OffscreenCanvas.prototype, "getContext").mockReturnValue(null);

    const baseline: LetterBaseline = new LetterBaseline(terminal, addon);
    ends.push(() => baseline.dispose());

    expect(lineOf(host)).toBeGreaterThan(line);
  });
});
