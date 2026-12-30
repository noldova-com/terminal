/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { describe, expect, it, vi } from "vitest";

import { DiskNote } from "../../../src/app/services/disk-note.ts";
import { SpecWait } from "../../fixtures/spec-wait.fixture.ts";
import { TerminalPartContext } from "../../fixtures/terminal-part-context.fixture.ts";

describe("DiskNote", () => {
  it("shows while the disk is almost full, from the window's start on, and hides once there is room", async () => {
    const context: TerminalPartContext = new TerminalPartContext();
    context.handlers.set("terminal.diskRoom", async () => ({ isLow: true }));

    DiskNote.serve(context);
    const isHidden: () => boolean | undefined = () => context.statusBarItems.get("terminal.diskNote")?.state().isHidden;
    const first: boolean | undefined = isHidden();
    await vi.waitFor(() => expect(isHidden()).toBe(false), { timeout: SpecWait.milliseconds });
    context.emit("terminal.diskRoomChanged", { isLow: false });

    expect([first, isHidden()]).toEqual([true, true]);
  });
});
