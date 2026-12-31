/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it } from "vitest";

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
});
