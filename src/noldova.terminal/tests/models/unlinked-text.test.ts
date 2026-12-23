/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { UnlinkedText } from "../../src/models/unlinked-text.ts";

describe("UnlinkedText", () => {
  it("holds a file's text, none for a missing file, and that a link's wasn't read", () => {
    const texts: readonly UnlinkedText[] = [new UnlinkedText("{}"), new UnlinkedText(null), new UnlinkedText(null, true)];

    assert.deepEqual(texts.map(t => [t.text, t.isLink]), [["{}", false], [null, false], [null, true]]);
  });
});
