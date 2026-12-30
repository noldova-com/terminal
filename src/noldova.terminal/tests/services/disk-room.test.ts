/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";
import { describe, it } from "vitest";

import { DiskRoom } from "../../src/services/disk-room.ts";

describe("DiskRoom", () => {
  it("tells once when under 2 GB or 2% is free, and once when there is clearly room again", async () => {
    let free: number | null = 3e9;
    let total: number = 50e9;
    const room: DiskRoom = new DiskRoom("/", () => Object.isNull(free) ? Promise.reject(new Error("unreadable")) : Promise.resolve({ free, total }));
    const told: boolean[] = [];
    room.onChanged(t => told.push(t));

    for (const now of [3e9, 1.9e9, 1.8e9, null, 2.1e9, 2.3e9]) {
      free = now;
      await room.checkAsync();
    }
    total = 500e9;
    free = 9e9;
    await room.checkAsync();

    assert.deepEqual([told, room.isLow], [[true, false, true], true]);
  });

  it("reads a real disk", async () => {
    const room: DiskRoom = new DiskRoom(process.cwd());
    await room.startAsync();
    room.stop();

    assert.equal(typeof room.isLow, "boolean");
  });
});
