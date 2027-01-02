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
  it("keeps terminals in the bottom dock until an app asks for documents", () => {
    expect(TerminalStart.opensAsDocuments).toBe(false);
  });

  it("shows terminals as documents until each request is taken back, once", () => {
    const first: () => void = TerminalStart.openAsDocuments();
    const second: () => void = TerminalStart.openAsDocuments();

    first();
    first();
    const afterFirst: boolean = TerminalStart.opensAsDocuments;
    second();

    expect([afterFirst, TerminalStart.opensAsDocuments]).toEqual([true, false]);
  });

  it("has no feature until an app names it, and keeps one while any call that names it stands", () => {
    const listFeatures: () => readonly TerminalFeature[] = () => Object.values(TerminalFeature).filter(t => TerminalStart.has(t));
    const before: readonly TerminalFeature[] = listFeatures();
    const first: () => void = TerminalStart.offer(TerminalFeature.Find, TerminalFeature.Find);
    const second: () => void = TerminalStart.offer(TerminalFeature.Find);

    first();
    first();
    const afterFirst: readonly TerminalFeature[] = listFeatures();
    second();

    expect([before, afterFirst, listFeatures()]).toEqual([[], ["Find"], []]);
  });
});
