/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { cdp } from "vitest/browser";

import { EmulatedMediaFixture } from "./emulated-media.fixture.ts";

describe("EmulatedMediaFixture", () => {
  afterEach(() => EmulatedMediaFixture.resetAsync());

  function emulated(): boolean[] {
    return [matchMedia("(prefers-reduced-motion: reduce)").matches, matchMedia("(forced-colors: active)").matches];
  }

  it("keeps what else is emulated when one setting changes", async () => {
    await EmulatedMediaFixture.emulateAsync("prefers-reduced-motion", "reduce");
    await EmulatedMediaFixture.emulateAsync("forced-colors", "active");

    expect(emulated()).toEqual([true, true]);
  });

  it("sends the browser's starting value of every setting on reset, so none falls back to what the machine prefers", async () => {
    await EmulatedMediaFixture.emulateAsync("prefers-reduced-motion", "reduce");
    await EmulatedMediaFixture.emulateAsync("forced-colors", "active");
    const sent: MockInstance = vi.spyOn(cdp(), "send");
    try {
      await EmulatedMediaFixture.resetAsync();

      expect(sent.mock.calls).toEqual([["Emulation.setEmulatedMedia", {
        features: [
          { name: "prefers-reduced-motion", value: "no-preference" },
          { name: "forced-colors", value: "none" },
          { name: "prefers-color-scheme", value: "light" },
          { name: "prefers-contrast", value: "no-preference" },
          { name: "prefers-reduced-transparency", value: "no-preference" }
        ]
      }]]);
      expect(emulated()).toEqual([false, false]);
    }
    finally {
      sent.mockRestore();
    }
  });
});
