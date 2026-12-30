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

import type { IFolderProtector } from "@noldova/desktop.runtime";
import { beforeEach, describe, it } from "vitest";

import type { IFolderAccess } from "../../src/interfaces/i-folder-access.ts";
import { Resources } from "../../src/resources.ts";
import { PrivateFolder } from "../../src/services/private-folder.ts";
import { FakeFileSystemReader } from "../fixtures/fake-file-system-reader.fixture.ts";
import { FakeModuleLog } from "../fixtures/fake-runtime-part-context.fixture.ts";

describe("PrivateFolder.closeToOthersAsync", () => {
  const folder: string = path.join("data", "terminal");
  let steps: string[];
  let reader: FakeFileSystemReader;
  let log: FakeModuleLog;
  let access: IFolderAccess;
  let protector: IFolderProtector;

  beforeEach(() => {
    steps = [];
    reader = new FakeFileSystemReader();
    log = new FakeModuleLog();
    access = { restrictAsync: async t => void steps.push(`access list of ${t}`) };
    protector = { protectAsync: async t => void steps.push(`rights of ${t}`) };
  });

  it("takes away an access list first, then other users' rights", async () => {
    await PrivateFolder.closeToOthersAsync(folder, protector, access, reader, "darwin", log);

    assert.deepEqual([steps, log.messages], [[`access list of ${folder}`, `rights of ${folder}`], []]);
  });

  it("closes a folder on a system without access lists", async () => {
    await PrivateFolder.closeToOthersAsync(folder, protector, null, reader, "linux", log);

    assert.deepEqual([steps, log.messages], [[`rights of ${folder}`], []]);
  });

  it("changes no rights on Windows", async () => {
    await PrivateFolder.closeToOthersAsync(folder, protector, access, reader, "win32", log);

    assert.deepEqual([steps, log.messages], [[], []]);
  });

  it.each([[0o700, null], [0o755, "755"], [0o500, "500"], [0o300, "300"]])("counts only the whole set of the person's own rights as private: %o", async (rights, kept) => {
    reader.rights = rights;

    await PrivateFolder.closeToOthersAsync(folder, protector, null, reader, "linux", log);

    assert.deepEqual(log.messages, Object.isNull(kept) ? [] : [`The folder terminal could not be closed to other users: its rights stayed ${kept}`]);
    assert.equal(Resources.explainFolderRights(rights), Object.isNull(kept) ? null : `its rights stayed ${kept}`);
  });

  it("logs once a folder on a disk that ignores who owns a file, though its rights read as private, and goes on", async () => {
    protector = { protectAsync: () => Promise.reject(new Error("the volume /Volumes/Shared is mounted with ownership ignored")) };

    await PrivateFolder.closeToOthersAsync(folder, protector, access, reader, "darwin", log);

    assert.deepEqual(log.messages, ["The folder terminal could not be closed to other users: the volume /Volumes/Shared is mounted with ownership ignored"]);
  });

  it("still takes away the rights when an access list can't be, logs why, and goes on", async () => {
    access = { restrictAsync: () => Promise.reject(new Error("No list.")) };

    await PrivateFolder.closeToOthersAsync(folder, protector, access, reader, "darwin", log);

    assert.deepEqual([steps, log.messages], [[`rights of ${folder}`], ["The folder terminal could not be closed to other users: No list."]]);
  });
});
