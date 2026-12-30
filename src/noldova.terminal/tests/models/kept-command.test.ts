/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { Resources as ProtocolResources, TerminalCommandRecorded } from "@noldova/terminal.protocol";
import { describe, it } from "vitest";

import { KeptCommand } from "../../src/models/kept-command.ts";

function commandOf(entryId: string, folder: string | null = "/work", changeCount: number = 1): KeptCommand {
  return new KeptCommand(new TerminalCommandRecorded("s1", 8, entryId, true, [], changeCount), folder);
}

describe("KeptCommand", () => {
  it("adds a new command last, puts a command again in its own place, and keeps only the newest the rows allow", () => {
    const many: readonly KeptCommand[] = Array.from({ length: ProtocolResources.maximumCommandRows }, (_, index) => commandOf(`e${index}`));

    const again: readonly KeptCommand[] = KeptCommand.keep([commandOf("e1"), commandOf("e2")], commandOf("e1", "/work", 5));
    const added: readonly KeptCommand[] = KeptCommand.keep(many, commandOf("new"));

    assert.deepEqual(again.map(t => [t.recorded.entryId, t.recorded.changeCount]), [["e1", 5], ["e2", 1]]);
    assert.deepEqual([added.length, added[0]?.recorded.entryId, added.at(-1)?.recorded.entryId], [ProtocolResources.maximumCommandRows, "e1", "new"]);
  });

  it("reads back the commands it wrote, with or without a folder", () => {
    const commands: readonly KeptCommand[] = [commandOf("e1"), commandOf("e2", null)];

    assert.deepEqual(KeptCommand.fromText(KeptCommand.toText(commands)), commands);
  });

  it("reads no commands from no text, text that isn't JSON or a list, or entries without a readable record and a folder", () => {
    for (const text of [null, "not json", "{}", "[1]", "[{\"recorded\":{}}]", "[{\"folder\":\"/work\"}]", "[{\"recorded\":{},\"folder\":null}]"])
      assert.deepEqual(KeptCommand.fromText(text), [], String(text));
    assert.deepEqual(KeptCommand.fromText(`[{"recorded":${JSON.stringify(commandOf("e1").recorded.toJson())},"folder":3}]`), []);
  });
});
