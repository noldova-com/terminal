/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { StartedShellNotEndedException } from "../../src/exceptions/started-shell-not-ended.exception.ts";

describe("StartedShellNotEndedException", () => {
  it("says what may still run, naming the shell's process when it is known", () => {
    const known: StartedShellNotEndedException = new StartedShellNotEndedException(7, false);
    const unknown: StartedShellNotEndedException = new StartedShellNotEndedException(null, true);

    assert.equal(known.name, "StartedShellNotEndedException");
    assert.equal(known.message, "it was stopped, but process 7, or a process it started, may still be running.");
    assert.equal(unknown.message, "it was stopped, but it, or a process it started, did not end in time and was ended by force.");
  });
});
