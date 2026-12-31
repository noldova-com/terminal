/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import { TemporaryFolder } from "../services/temporary-folder.ts";

describe("TemporaryFolder", () => {
  it("removes a folder whose database an app that just quit still holds open for a moment", async () => {
    const folders: TemporaryFolder = new TemporaryFolder();
    const folder: string = await folders.createAsync(process.platform, "terminal-folder-test-");
    const database: DatabaseSync = new DatabaseSync(path.join(folder, "held.sqlite"));
    database.exec("pragma journal_mode = wal; create table held (id integer); insert into held values (1);");
    const released: Promise<void> = new Promise<void>(resolve => {
      setTimeout(() => {
        database.close();
        resolve();
      }, 300);
    });

    await folders.removeAsync(folder);
    await released;

    expect(existsSync(folder)).toBe(false);
  });
});
