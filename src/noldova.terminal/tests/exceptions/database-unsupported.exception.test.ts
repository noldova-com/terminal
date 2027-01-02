/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { DatabaseUnsupportedException } from "../../src/exceptions/database-unsupported.exception.ts";
import { TerminalException } from "../../src/exceptions/terminal.exception.ts";

describe("DatabaseUnsupportedException", () => {
  it("says that the version of the tables can't be used, as a TerminalException with that version", () => {
    const error: DatabaseUnsupportedException = new DatabaseUnsupportedException(7);

    assert.ok(error instanceof TerminalException);
    assert.equal(error.message, "This version of Noldova Terminal can't use version 7 of the database's tables.");
    assert.equal(error.version, 7);
  });
});
