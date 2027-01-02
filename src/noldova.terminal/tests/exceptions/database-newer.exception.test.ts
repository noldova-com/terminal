/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { DatabaseNewerException } from "../../src/exceptions/database-newer.exception.ts";
import { TerminalException } from "../../src/exceptions/terminal.exception.ts";

describe("DatabaseNewerException", () => {
  it("says that a later version wrote the database, as a TerminalException with the version of its tables", () => {
    const error: DatabaseNewerException = new DatabaseNewerException(7);

    assert.ok(error instanceof TerminalException);
    assert.equal(error.message, "A later version of Noldova Terminal wrote the database, with version 7 of its tables.");
    assert.equal(error.version, 7);
  });
});
