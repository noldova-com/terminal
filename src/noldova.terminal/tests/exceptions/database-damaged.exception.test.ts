/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { DatabaseDamagedException } from "../../src/exceptions/database-damaged.exception.ts";
import { TerminalException } from "../../src/exceptions/terminal.exception.ts";

describe("DatabaseDamagedException", () => {
  it("says what is damaged, as a TerminalException with its cause", () => {
    const cause: Error = new Error("file is not a database");

    const error: DatabaseDamagedException = new DatabaseDamagedException("file is not a database", cause);

    assert.ok(error instanceof TerminalException);
    assert.equal(error.message, "The database is damaged: file is not a database");
    assert.equal(error.cause, cause);
  });
});
