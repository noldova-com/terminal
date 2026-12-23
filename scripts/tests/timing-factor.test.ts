/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it } from "vitest";

import { TimingFactorInvalidException } from "../exceptions/timing-factor-invalid.exception.ts";
import { TimingFactor } from "../timing/timing-factor.ts";

describe("TimingFactor", () => {
  it("reads the number of times a bar the environment gives", () => {
    expect(["1", "2", "2.5"].map(t => TimingFactor.parse(t, 1.2))).toEqual([1, 2, 2.5]);
  });

  it("falls back while the environment gives none", () => {
    expect([undefined, ""].map(t => TimingFactor.parse(t, 1.2))).toEqual([1.2, 1.2]);
  });

  it.each(["0", "0.9", "-2", "two", "Infinity"])("refuses %s, naming the variable", value => {
    expect(() => TimingFactor.parse(value, 1.2)).toThrow(TimingFactorInvalidException);
    expect(() => TimingFactor.parse(value, 1.2)).toThrow(`NOLDOVA_TIMING_LIMIT_FACTOR is "${value}"`);
  });
});
