/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { WslShellAdapter } from "../../src/services/wsl-shell-adapter.ts";

describe("WslShellAdapter", () => {
  it("reads a Linux path in the distribution's own file system, and a typed word that isn't a path as it is", () => {
    const adapter: WslShellAdapter = new WslShellAdapter("C:\\wsl.exe", "Ubuntu");

    assert.deepEqual([adapter.toLocalPath("/srv/App"), adapter.toLocalPath("src/a\\b")], ["\\\\wsl.localhost\\Ubuntu\\srv\\App", "src/a\\b"]);
  });

  it("gives no host path for a Linux path whose name holds a backslash, and skips such a PATH entry, rather than naming another folder", () => {
    const adapter: WslShellAdapter = new WslShellAdapter("C:\\wsl.exe", "Ubuntu");

    assert.deepEqual([adapter.toLocalPath("/srv/a\\b"), adapter.readSearchFolders("/usr/bin:/opt/a\\b:tools")],
      [null, ["\\\\wsl.localhost\\Ubuntu\\usr\\bin"]]);
  });
});
