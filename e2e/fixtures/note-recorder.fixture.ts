/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { Page } from "playwright";

interface INoteRecording {
  frames: number;
  readonly notes: Set<string>;
  readonly changes: MutationObserver;
  isStopped: boolean;
}

declare global {
  var terminalNotes: INoteRecording | undefined;
}

/** Reads every frame of the window, and every change between two of them, for what is said about sharing, wherever it shows. */
export class NoteRecorder {
  public static async startAsync(page: Page): Promise<void> {
    await page.evaluate(() => {
      const read = (): void => {
        for (const element of document.querySelectorAll("[role=status], [role=alert], [aria-label*='may not have reached every terminal']")) {
          const text: string = element.getAttribute("aria-label") ?? element.textContent.trim();
          if (element.checkVisibility({ visibilityProperty: true }) && /shared|secret|every terminal/iu.test(text))
            recording.notes.add(text);
        }
      };
      const recording: INoteRecording = { frames: 0, notes: new Set<string>(), changes: new MutationObserver(() => read()), isStopped: false };
      globalThis.terminalNotes = recording;
      recording.changes.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "hidden", "aria-label"] });
      const follow = (): void => {
        if (recording.isStopped)
          return;
        recording.frames++;
        read();
        requestAnimationFrame(() => follow());
      };
      requestAnimationFrame(() => follow());
    });
  }

  public static async stopAsync(page: Page): Promise<{ readonly frames: number; readonly notes: readonly string[] }> {
    return await page.evaluate(() => {
      const recording: INoteRecording | undefined = globalThis.terminalNotes;
      if (recording === undefined)
        return { frames: 0, notes: [] };
      recording.isStopped = true;
      recording.changes.disconnect();
      return { frames: recording.frames, notes: [...recording.notes] };
    });
  }
}
