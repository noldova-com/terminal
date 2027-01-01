/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { SystemPath } from "../../src/services/system-path.ts";

describe("SystemPath", () => {
  it("finds the system folder in any case and with a separator at its end, but not a folder in it", () => {
    assert.equal(SystemPath.folderOf("C:\\Windows"), "C:\\Windows\\System32");
    assert.equal(SystemPath.hasSystemFolder("C:\\Tools;c:\\windows\\system32\\", "C:\\Windows"), true);
    assert.equal(SystemPath.hasSystemFolder("C:\\Tools;C:\\Windows\\System32\\OpenSSH", "C:\\Windows"), false);
  });

  it("counts a PATH's folders without its empty parts, and none where there is no PATH", () => {
    assert.deepEqual([SystemPath.count("C:\\Tools;;D:\\Tools;"), SystemPath.count(""), SystemPath.count(null)], [2, 0, 0]);
  });
});
