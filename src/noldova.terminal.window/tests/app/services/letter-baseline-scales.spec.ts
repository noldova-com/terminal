/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import "@noldova/context.core";

import { EnvironmentInjector } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { TerminalInputEdge, TerminalInputMark } from "@noldova/terminal.protocol";
import { AppearanceService, ClipboardWriter, FontChoice, Typography } from "@noldova/ui.components.angular";
import { AppearanceFixture, ClipboardWriterFixture, KitStylesheetFixture } from "@noldova/ui.components.angular/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp } from "vitest/browser";

import { TerminalPanelComponent } from "../../../src/app/components/terminal-panel/terminal-panel.component.ts";
import { EmbeddedTerminal } from "../../../src/app/services/embedded-terminal.ts";
import { TerminalPart } from "../../../src/app/services/terminal-part.ts";
import { Resources } from "../../../src/resources.ts";
import { DrawnLetter } from "../../../tests/fixtures/drawn-letter.fixture.ts";
import { DrawnWait } from "../../../tests/fixtures/drawn-wait.fixture.ts";
import { FakeRuntime } from "../../../tests/fixtures/fake-runtime.fixture.ts";
import { PaneHost } from "../../../tests/fixtures/pane-host.fixture.ts";

const SESSION: string = "mine";
const TYPED: string = "gHp";
const PROMPT: string = "$ ";
// Enough to put the prompt at the terminal's foot, where a canvas the browser squeezes is a whole pixel off.
const ABOVE: string = "line\r\n".repeat(80);
const FONTS: readonly FontChoice[] = [FontChoice.Noldova, FontChoice.System];
const SIZES: readonly number[] = [9, 12, 13, 14, 17, 20];
const STRENGTHS: readonly string[] = ["auto", "antialiased"];

describe("LetterBaseline on the screen", () => {
  const ends: (() => void)[] = [];

  beforeEach(async () => {
    // The tests' browser gives each page a scale of 1; 0 is the screen's own.
    await cdp().send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 0, mobile: false });
    await KitStylesheetFixture.ensureAsync();
  });

  afterEach(async () => {
    for (const end of ends.splice(0).reverse())
      end();
    AppearanceFixture.reset();
    await cdp().send("Emulation.clearDeviceMetricsOverride");
  });

  const openPanelAsync = async (runtime: FakeRuntime): Promise<HTMLElement> => {
    const shown: PaneHost<TerminalPanelComponent> = new PaneHost(TerminalPanelComponent, true, {}, runtime);
    ends.push(() => shown.fixture.destroy());
    runtime.addSession(SESSION, "bash", "/work", null, false, true);
    await shown.attachedAsync();
    return shown.element;
  };

  const openInChatAsync = async (runtime: FakeRuntime): Promise<HTMLElement> => {
    ends.push(TerminalPart.serve(runtime.context));
    TestBed.configureTestingModule({ providers: [{ provide: ClipboardWriter, useValue: new ClipboardWriterFixture() }] });
    const embedded: EmbeddedTerminal = EmbeddedTerminal.open(SESSION, TestBed.inject(EnvironmentInjector), 5);
    const chat: HTMLElement = document.createElement("div");
    chat.style.inlineSize = "40rem";
    // A message above it seldom ends on a whole pixel.
    chat.style.paddingBlockStart = "10.3px";
    chat.append(embedded.element);
    document.body.append(chat);
    ends.push(() => chat.remove(), () => embedded.dispose());
    await vi.waitFor(() => expect(PaneHost.lastSize(runtime)).toMatch(/x5$/), { timeout: DrawnWait.milliseconds });
    return embedded.element;
  };

  const pictureAsync = async (screen: HTMLElement): Promise<ImageData> => {
    const { data } = await cdp().send("Page.captureScreenshot", { format: "png" });
    const bitmap: ImageBitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const frame: DOMRect = window.frameElement?.getBoundingClientRect() ?? new DOMRect();
    const box: DOMRect = screen.getBoundingClientRect();
    const canvas: OffscreenCanvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context: OffscreenCanvasRenderingContext2D | null = canvas.getContext("2d");
    if (Object.isNull(context))
      throw new Error("The browser gave no 2d context to read the picture.");
    context.drawImage(bitmap, 0, 0);
    const at = (value: number): number => Math.round(value * devicePixelRatio);
    return context.getImageData(at(frame.left + box.left), at(frame.top + box.top), at(box.width), at(box.height));
  };

  /** How many of the screen's pixels the two letters after the cursor stand lower than the same letters typed before it. */
  const shiftsAsync = async (element: HTMLElement, over: HTMLElement): Promise<readonly number[]> => {
    const screen: HTMLElement = PaneHost.find(element, ".xterm-screen", HTMLElement);
    const picture: ImageData = await pictureAsync(screen);
    const area: DOMRect = screen.getBoundingClientRect();
    const box: DOMRect = over.getBoundingClientRect();
    // The letters over the terminal begin where the typed ones end, and the page sets the composed ones at the font's own width, which isn't a cell's.
    const cell: number = (box.left - area.left) / (PROMPT + TYPED).length;
    const inPixels = (value: number): number => Math.round(value * devicePixelRatio);
    const letterAt = (left: number): DrawnLetter =>
      new DrawnLetter(picture, inPixels(left), inPixels(box.top - area.top), inPixels(cell), inPixels(box.height));
    return [1, 2].map(t => letterAt((PROMPT.length + t) * cell).shiftTo(letterAt(box.left - area.left + t * box.width / TYPED.length)));
  };

  const settledAsync = async (element: HTMLElement, over: HTMLElement): Promise<readonly number[]> => {
    let shifts: readonly number[] = [];
    await vi.waitFor(async () => {
      const before: readonly number[] = shifts;
      shifts = await shiftsAsync(element, over);
      expect(shifts).toEqual(before);
      expect(shifts, "a letter isn't drawn yet").not.toContain(-DrawnLetter.mostShift);
    }, { timeout: DrawnWait.milliseconds, interval: 1 });
    return shifts;
  };

  const composedAsync = async (element: HTMLElement, rest: HTMLElement): Promise<readonly number[]> => {
    const textarea: HTMLTextAreaElement = PaneHost.find(element, "textarea", HTMLTextAreaElement);
    const compose = (type: string, data: string): void => {
      textarea.value = data;
      textarea.dispatchEvent(new CompositionEvent(type, { data, bubbles: true }));
    };
    rest.style.visibility = "hidden";
    compose("compositionstart", "");
    compose("compositionupdate", TYPED);
    const shifts: readonly number[] = await settledAsync(element, PaneHost.find(element, ".composition-view", HTMLElement));
    compose("compositionend", "");
    rest.style.visibility = "";
    return shifts;
  };

  it.each([["the panel", openPanelAsync], ["a chat", openInChatAsync]] as const)(
    "stands the rest of a command, and text an input method composes, on the line of the typed letters in %s, to the screen's pixel", async (_, openAsync) => {
      const runtime: FakeRuntime = new FakeRuntime();
      runtime.commands = [TYPED + TYPED];
      const element: HTMLElement = await openAsync(runtime);
      const lead: string = ABOVE + PROMPT;
      runtime.output(SESSION, 0, lead, [new TerminalInputMark(lead.length, TerminalInputEdge.Start)]);
      runtime.output(SESSION, lead.length, TYPED);
      const restOf = (): HTMLElement => PaneHost.find(element, `.${Resources.suggestionClass}`, HTMLElement);
      await vi.waitFor(() => expect(restOf().textContent).toBe(TYPED), { timeout: DrawnWait.milliseconds });

      const shifts: Record<string, readonly number[]> = {};
      const level: Record<string, readonly number[]> = {};
      for (const [index, font] of FONTS.entries()) {
        element.style.setProperty("-webkit-font-smoothing", STRENGTHS[index] ?? "");
        TestBed.inject(AppearanceService).setTypography(new Typography(13, 13, 13, FontChoice.Noldova, font));
        for (const size of SIZES) {
          runtime.context.changeSetting(Resources.fontSizeSetting, size);
          TestBed.tick();
          await vi.waitFor(() => expect(restOf().style.fontSize).toBe(`${size}px`), { timeout: DrawnWait.milliseconds });
          const name: string = `${font} ${size} at ${devicePixelRatio}`;
          shifts[name] = [...await settledAsync(element, restOf()), ...await composedAsync(element, restOf())];
          level[name] = [0, 0, 0, 0];
        }
      }

      expect(shifts).toEqual(level);
    });
});
