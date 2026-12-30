/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, it } from "vitest";

import type { IFolderAccess } from "../../src/interfaces/i-folder-access.ts";
import { PrivateFolder } from "../../src/services/private-folder.ts";

describe("PrivateFolder.closeToOthersAsync", () => {
  let folder: string;
  let restricted: string[];
  let messages: string[];
  let access: IFolderAccess;

  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), "noldova-terminal-private-"));
    restricted = [];
    messages = [];
    access = {
      restrictAsync: t => {
        restricted.push(t);
        return Promise.resolve();
      }
    };
  });

  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it("takes away the rights other users have through an access list too", async () => {
    await PrivateFolder.closeToOthersAsync(folder, access, "darwin", t => messages.push(t));

    assert.deepEqual([restricted, messages], [[folder], []]);
  });

  it("leaves the rights of a folder on Windows as the user's profile gives them", async () => {
    await PrivateFolder.closeToOthersAsync(folder, access, "win32", t => messages.push(t));

    assert.deepEqual([restricted, messages], [[], []]);
  });

  it("logs a folder it can't close, and goes on", async () => {
    await PrivateFolder.closeToOthersAsync(path.join(folder, "missing"), access, "linux", t => messages.push(t));

    assert.equal(messages.length, 1);
    assert.match(messages[0] ?? "", /^The folder missing could not be closed to other users: /u);
  });
});
