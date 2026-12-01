/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { join } from "node:path";

import { describe, it } from "vitest";

import { LeftoverFolders } from "../../src/services/leftover-folders.ts";
import { FakeFileSystemReader } from "../fixtures/fake-file-system-reader.fixture.ts";
import { FakeProcessSignaller } from "../fixtures/fake-process-signaller.fixture.ts";

const TEMP: string = join("/", "tmp");
const PREFIX: string = "noldova-terminal-test-";

class LeftoversFixture {
  public readonly reader: FakeFileSystemReader = new FakeFileSystemReader();
  public readonly signaller: FakeProcessSignaller = new FakeProcessSignaller();
  public readonly leftovers: LeftoverFolders = new LeftoverFolders(this.reader, this.signaller, TEMP, 400);

  public constructor(names: readonly string[]) {
    for (const name of names)
      this.reader.folders.add(join(TEMP, name));
  }
}

describe("LeftoverFolders", () => {
  it("finds the folders with the prefix that processes no longer running left, and not its own, a running one's or a malformed one", async () => {
    const fixture: LeftoversFixture = new LeftoversFixture([`${PREFIX}17-Ab3dE9`, `${PREFIX}4294967295-Ab3dE9`, `${PREFIX}18-xYz012`, `${PREFIX}400-Qq1234`,
      `${PREFIX}0-Ab3dE9`, `${PREFIX}12345678901-Ab3dE9`, `${PREFIX}19-short`, `${PREFIX}Ab3dE9`, "noldova-terminal-other-17-Ab3dE9"]);
    fixture.signaller.running.add(18);

    assert.deepEqual(await fixture.leftovers.findAsync(PREFIX), [join(TEMP, `${PREFIX}17-Ab3dE9`), join(TEMP, `${PREFIX}4294967295-Ab3dE9`)]);
  });

  it("also finds the folders named before folders carried the process, when asked to, and only those of six letters or digits", async () => {
    const fixture: LeftoversFixture = new LeftoversFixture([`${PREFIX}Ab3dE9`, `${PREFIX}Ab3dE`, `${PREFIX}Ab3dE90`, `${PREFIX}Ab-dE9`, `${PREFIX}400-Qq1234`]);

    assert.deepEqual(await fixture.leftovers.findAsync(PREFIX, true), [join(TEMP, `${PREFIX}Ab3dE9`)]);
  });

  it("finds nothing in an empty temporary folder", async () => {
    const fixture: LeftoversFixture = new LeftoversFixture([]);

    assert.deepEqual(await fixture.leftovers.findAsync(PREFIX, true), []);
  });
});
