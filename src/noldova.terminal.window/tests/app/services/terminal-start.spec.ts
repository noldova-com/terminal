/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it } from "vitest";

import { TerminalFeature } from "../../../src/app/enums/terminal-feature.ts";
import { TerminalStart } from "../../../src/app/services/terminal-start.ts";

describe("TerminalStart", () => {
  it("shows terminals in the dock until an app asks", () => {
    expect(TerminalStart.opensAsDocuments).toBe(false);
  });

  it("shows them as documents while any request stands, and a request taken back twice takes back only itself", () => {
    const first: () => void = TerminalStart.openAsDocuments();
    const second: () => void = TerminalStart.openAsDocuments();

    first();
    first();
    const afterFirst: boolean = TerminalStart.opensAsDocuments;
    second();

    expect([afterFirst, TerminalStart.opensAsDocuments]).toEqual([true, false]);
  });

  it("has no feature until an app names it, and keeps one while any call that names it stands", () => {
    const has: () => readonly TerminalFeature[] = () => Object.values(TerminalFeature).filter(t => TerminalStart.has(t));
    const none: readonly TerminalFeature[] = has();
    const first: () => void = TerminalStart.offer(TerminalFeature.Find, TerminalFeature.Undo);
    const second: () => void = TerminalStart.offer(TerminalFeature.Find);

    const both: readonly TerminalFeature[] = has();
    first();
    first();
    const afterFirst: readonly TerminalFeature[] = has();
    second();

    expect([none, both, afterFirst, has()]).toEqual([[], ["Find", "Undo"], ["Find"], []]);
  });
});
