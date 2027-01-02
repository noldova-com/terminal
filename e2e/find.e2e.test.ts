/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import type { Locator } from "playwright";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TerminalApp } from "./fixtures/terminal-app.fixture.ts";

const isMac: boolean = process.platform === "darwin";
const WAIT: { readonly timeout: number } = { timeout: 20_000 };
const WORD: string = "needle";

interface IFoundWord {
  /** How far the mark's edges are from the word's, in letters: the mark's own size is rounded up to whole pixels. */
  readonly offBy: number;
  readonly contrast: number;
  readonly background: string;
}

/** Runs in the page: each place that shows the word, with its mark and its colors. */
function measureWords(word: string): readonly IFoundWord[] {
  const read: (color: string) => readonly number[] = t => (/\(([^)]*)\)/u.exec(t)?.[1] ?? "").split(/[\s,/]+/u).map(Number);
  const light: (color: string) => number = t => {
    const [red = 0, green = 0, blue = 0]: readonly number[] = read(t).map(v => v / 255).map(v => v <= 0.040_45 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.212_6 * red + 0.715_2 * green + 0.072_2 * blue;
  };
  const terminal: Element | undefined = [...document.querySelectorAll(".xterm")].filter(t => t.checkVisibility()).at(-1);
  if (terminal === undefined)
    return [];
  const marks: readonly DOMRect[] = [...terminal.querySelectorAll(".xterm-find-result-decoration")].map(t => t.getBoundingClientRect());
  return [...terminal.querySelectorAll(".xterm-rows > div")].flatMap(row => {
    const letters: { readonly node: Text; readonly index: number }[] = [];
    const walker: TreeWalker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    while (walker.nextNode() !== null) {
      const node: Text = walker.currentNode as Text;
      for (let index: number = 0; index < node.data.length; index++)
        letters.push({ node, index });
    }
    const text: string = letters.map(t => t.node.data[t.index]).join("");
    return [...text.matchAll(new RegExp(word, "gu"))].flatMap(found => {
      const first: { readonly node: Text; readonly index: number } | undefined = letters[found.index];
      const last: { readonly node: Text; readonly index: number } | undefined = letters[found.index + word.length - 1];
      if (first === undefined || last === undefined || first.node.parentElement === null)
        return [];
      const range: Range = document.createRange();
      range.setStart(first.node, first.index);
      range.setEnd(last.node, last.index + 1);
      const place: DOMRect = range.getBoundingClientRect();
      const middle: number = place.top + place.height / 2;
      const offsets: readonly number[] = marks.filter(t => t.top < middle && t.bottom > middle).map(t => Math.max(Math.abs(t.left - place.left), Math.abs(t.right - place.right)));
      const style: CSSStyleDeclaration = getComputedStyle(first.node.parentElement);
      const lights: readonly number[] = [light(style.color), light(style.backgroundColor)];
      return [{ offBy: Math.min(...offsets) / (place.width / word.length), contrast: (Math.max(...lights) + 0.05) / (Math.min(...lights) + 0.05), background: style.backgroundColor }];
    });
  });
}

describe("Find in a terminal of the app", () => {
  let app: TerminalApp;

  beforeEach(async () => {
    app = await TerminalApp.createAsync();
    await app.startAsync();
  });

  afterEach(async () => {
    await app.disposeAsync();
  });

  it.each(["light", "dark"] as const)("marks every match in its place, in colors a person can read, in the %s theme", async colorScheme => {
    await app.page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    // The line itself holds the word twice, and so does its output.
    await app.runAsync(`echo ${WORD} ${WORD}`);
    await app.terminal.click();
    await app.page.keyboard.press(isMac ? "Meta+f" : "Control+Shift+F");
    const find: Locator = app.page.getByRole("search");
    const field: Locator = find.getByRole("textbox", { name: "Find in terminal" });
    await field.waitFor(WAIT);
    await expect.poll(async () => await field.evaluate(t => getComputedStyle(t).colorScheme), WAIT).toBe(colorScheme);
    await app.page.keyboard.type(WORD);

    const state: Locator = find.getByRole("status");
    await expect.poll(async () => await state.innerText(), WAIT).toBe("4 of 4");
    await expect.poll(async () => (await app.page.evaluate(measureWords, WORD)).map(t => t.offBy <= 0.25 ? "right" : `off by ${t.offBy} letters`), WAIT)
      .toEqual(["right", "right", "right", "right"]);
    const atLast: readonly IFoundWord[] = await app.page.evaluate(measureWords, WORD);
    for (const word of atLast)
      assert.ok(word.contrast >= 4.5, `The word has a contrast of ${word.contrast.toFixed(2)} on ${word.background}.`);
    assert.notEqual(atLast[3]?.background, atLast[2]?.background);
    assert.equal(atLast[2]?.background, atLast[1]?.background);

    await app.page.keyboard.press("Enter");
    await expect.poll(async () => await state.innerText(), WAIT).toBe("3 of 4");
    await expect.poll(async () => (await app.page.evaluate(measureWords, WORD)).map(t => t.background), WAIT)
      .toEqual([atLast[0]?.background, atLast[1]?.background, atLast[3]?.background, atLast[2]?.background]);
    await app.page.keyboard.press("Shift+Enter");
    await expect.poll(async () => await state.innerText(), WAIT).toBe("4 of 4");

    await field.fill("nothing like it");
    await expect.poll(async () => await state.innerText(), WAIT).toBe("No matches");
    const place: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null = await find.boundingBox();
    const width: number = await app.page.evaluate(() => innerWidth);
    assert.ok(!Object.isNull(place) && place.x >= 0 && place.x + place.width <= width, "Find must be inside the window.");

    await app.page.keyboard.press("Escape");
    await expect.poll(async () => await find.count(), WAIT).toBe(0);
    await expect.poll(async () => await app.page.locator(".xterm-find-result-decoration").count(), WAIT).toBe(0);
  });
});
