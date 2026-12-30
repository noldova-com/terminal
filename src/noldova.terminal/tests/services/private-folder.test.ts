/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import path from "node:path";

import { beforeEach, describe, it } from "vitest";

import type { IFolderAccess } from "../../src/interfaces/i-folder-access.ts";
import { PrivateFolder } from "../../src/services/private-folder.ts";
import { FakeFileSystemWriter } from "../fixtures/fake-file-system-writer.fixture.ts";
import { FakeModuleLog } from "../fixtures/fake-runtime-part-context.fixture.ts";

describe("PrivateFolder.closeToOthersAsync", () => {
  const folder: string = path.join("data", "terminal");
  let writer: FakeFileSystemWriter;
  let restricted: string[];
  let log: FakeModuleLog;
  let access: IFolderAccess;

  beforeEach(() => {
    writer = new FakeFileSystemWriter();
    restricted = [];
    log = new FakeModuleLog();
    access = {
      restrictAsync: t => {
        restricted.push(t);
        return Promise.resolve();
      }
    };
  });

  it("takes away other users' rights, those of an access list too", async () => {
    await PrivateFolder.closeToOthersAsync(folder, writer, access, "darwin", log);

    assert.deepEqual([writer.closed, restricted, log.messages], [[folder], [folder], []]);
  });

  it("closes a folder on a system without access lists", async () => {
    await PrivateFolder.closeToOthersAsync(folder, writer, null, "linux", log);

    assert.deepEqual([writer.closed, log.messages], [[folder], []]);
  });

  it("changes no rights on Windows", async () => {
    await PrivateFolder.closeToOthersAsync(folder, writer, access, "win32", log);

    assert.deepEqual([writer.closed, restricted, log.messages], [[], [], []]);
  });

  it("logs a folder whose disk doesn't keep the change", async () => {
    writer.keepsModes = false;

    await PrivateFolder.closeToOthersAsync(folder, writer, access, "linux", log);

    assert.deepEqual(log.messages, ["The folder terminal could not be closed to other users: The disk does not keep the change."]);
  });

  it("logs a folder it can't close, and goes on", async () => {
    writer.failure = new Error("Not permitted.");

    await PrivateFolder.closeToOthersAsync(folder, writer, access, "linux", log);

    assert.deepEqual(log.messages, ["The folder terminal could not be closed to other users: Not permitted."]);
  });

  it("logs an access list it can't take away, and goes on", async () => {
    await PrivateFolder.closeToOthersAsync(folder, writer, { restrictAsync: () => Promise.reject(new Error("No list.")) }, "darwin", log);

    assert.deepEqual(log.messages, ["The folder terminal could not be closed to other users: No list."]);
  });
});
