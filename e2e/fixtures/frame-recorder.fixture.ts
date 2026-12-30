/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { Page } from "playwright";

/** One tab's page as it was about to be painted. */
export interface IDrawnPage {
  readonly key: string;
  /** "webgl", "dom", or null while the page has no terminal. */
  readonly renderer: string | null;
  /** Where the letters of the top rows end and begin, in the screen's pixels, null when nothing is drawn. */
  readonly right: number | null;
  readonly top: number | null;
}

/** What the window was about to paint in one frame. */
export interface IDrawnFrame {
  readonly milliseconds: number;
  readonly selected: readonly string[];
  /** The pages on the screen, the one in front last. */
  readonly pages: readonly IDrawnPage[];
}

interface IRecording {
  readonly frames: IDrawnFrame[];
  isStopped: boolean;
}

declare global {
  var terminalFrames: IRecording | undefined;
}

/** Runs in the page. An arrow function, since a method's text alone is no script for a page that loads. */
const keepCanvases = (): void => {
  const open: typeof HTMLCanvasElement.prototype.getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, options?: object): RenderingContext | null {
    return Reflect.apply(open, this, [kind, kind === "webgl2" ? { ...options, preserveDrawingBuffer: true } : options]) as RenderingContext | null;
  } as typeof open;
};

/** Records every frame of the window between two moments, after all of a frame's drawing and before it's painted. */
export class FrameRecorder {
  /** Keeps what a canvas shows, so that a frame in which it isn't drawn anew can be read too. Goes before a terminal is drawn. */
  public static async prepareAsync(page: Page): Promise<void> {
    await page.addInitScript(keepCanvases);
    await page.reload();
  }

  /** The same for a window that has drawn no terminal yet, so its page can stay. */
  public static async prepareEmptyAsync(page: Page): Promise<void> {
    await page.waitForURL(/^desktop-window:/u);
    await page.evaluate(keepCanvases);
  }

  public static async startAsync(page: Page): Promise<void> {
    await page.evaluate(() => {
      const recording: IRecording = { frames: [], isStopped: false };
      globalThis.terminalFrames = recording;
      const started: number = performance.now();
      const probe: HTMLElement = document.createElement("div");
      probe.style.cssText = "position:fixed;inset:0 auto auto 0;block-size:1px;visibility:hidden;contain:strict";
      document.body.append(probe);
      const copy: HTMLCanvasElement = document.createElement("canvas");
      const pen: CanvasRenderingContext2D | null = copy.getContext("2d", { willReadFrequently: true });
      const readLetters = (canvas: HTMLCanvasElement): { right: number | null; top: number | null } => {
        copy.width = canvas.width;
        copy.height = canvas.height;
        if (copy.width === 0 || copy.height === 0 || pen === null)
          return { right: null, top: null };
        pen.drawImage(canvas, 0, 0);
        const { data } = pen.getImageData(0, 0, copy.width, Math.min(copy.height, Math.round(60 * devicePixelRatio)));
        const ground: readonly number[] = [...data.slice(-4)];
        let right: number | null = null, top: number | null = null;
        for (let index: number = 0; index < data.length; index += 4) {
          if (ground.reduce((sum, t, channel) => sum + Math.abs((data[index + channel] ?? 0) - t), 0) < 120)
            continue;
          right = Math.max(right ?? 0, index / 4 % copy.width);
          top ??= Math.floor(index / 4 / copy.width);
        }
        return { right, top };
      };
      const readPage = (page: Element): IDrawnPage => {
        const key: string = page.getAttribute("data-tab-content") ?? "";
        const screen: Element | null = page.querySelector(".xterm-screen");
        const canvas: HTMLCanvasElement | null = page.querySelector<HTMLCanvasElement>(".xterm-screen canvas:not(.xterm-link-layer)");
        if (screen === null)
          return { key, renderer: null, right: null, top: null };
        if (canvas !== null)
          return { key, renderer: "webgl", ...readLetters(canvas) };
        const place: DOMRect = screen.getBoundingClientRect();
        const letters: readonly DOMRect[] = [...page.querySelectorAll(".xterm-rows span")].filter(t => t.textContent.trim().length > 0)
          .map(t => t.getBoundingClientRect()).filter(t => t.top - place.top < 60);
        return { key, renderer: "dom", right: letters.length === 0 ? null : Math.round((Math.max(...letters.map(t => t.right)) - place.left) * devicePixelRatio),
          top: letters.length === 0 ? null : Math.round((Math.min(...letters.map(t => t.top)) - place.top) * devicePixelRatio) };
      };
      const read = (): void => {
        const isSeen = (t: Element): boolean => t.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && t.getBoundingClientRect().width > 0;
        recording.frames.push({
          milliseconds: Math.round(performance.now() - started),
          selected: [...document.querySelectorAll("[data-tab-key^='document/'][aria-selected=true], [data-tab-key^='document/']:has([aria-selected=true])")].map(t => t.getAttribute("data-tab-key") ?? ""),
          pages: [...document.querySelectorAll("[data-tab-content^='document/']")].filter(isSeen).map(t => readPage(t))
        });
      };
      // An observer of sizes runs after every drawing a frame asked for, and before the frame is painted.
      new ResizeObserver(() => read()).observe(probe);
      let isWide: boolean = false;
      const follow = (): void => {
        if (recording.isStopped) {
          probe.remove();
          return;
        }
        isWide = !isWide;
        probe.style.inlineSize = isWide ? "2px" : "1px";
        requestAnimationFrame(() => follow());
      };
      requestAnimationFrame(() => follow());
    });
  }

  public static async stopAsync(page: Page): Promise<readonly IDrawnFrame[]> {
    return await page.evaluate(() => {
      const recording: IRecording | undefined = globalThis.terminalFrames;
      if (recording === undefined)
        return [];
      recording.isStopped = true;
      return recording.frames;
    });
  }
}
