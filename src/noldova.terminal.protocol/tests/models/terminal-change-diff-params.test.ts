/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { TerminalChangeDiffParams } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalChangeDiffParamsTests {
  @TestMethod
  public writesAndReadsItsWireForm(): void {
    const json: object = { sessionId: "s1", entryId: "e1", path: "D:/work/a.txt" };

    Assert.areEqual("D:/work/a.txt", TerminalChangeDiffParams.fromJson(json).path);
    Expect.same(json, new TerminalChangeDiffParams("s1", "e1", "D:/work/a.txt").toJson());
  }

  @TestMethod
  public refusesABlankIdAndARelativeBlankOrTooLongPath(): void {
    Expect.throwsMatching(() => new TerminalChangeDiffParams(" ", "e1", "/a"), { name: "ArgumentException", parameterName: "sessionId" });
    Expect.throwsMatching(() => new TerminalChangeDiffParams("s1", "", "/a"), { name: "ArgumentException", parameterName: "entryId" });
    for (const path of ["", " ", "a.txt", `/${"p".repeat(4_096)}`])
      Expect.throwsMatching(() => new TerminalChangeDiffParams("s1", "e1", path), { name: "ArgumentException", parameterName: "path" });
    Expect.throwsMatching(() => TerminalChangeDiffParams.fromJson({ sessionId: "s1", entryId: "e1", path: "a.txt" }), { name: "JsonException", path: "$.path" });
    Expect.throwsMatching(() => TerminalChangeDiffParams.fromJson({ sessionId: "s1", entryId: "e1" }), { name: "JsonException", path: "$.path" });
    Expect.throwsMatching(() => TerminalChangeDiffParams.fromJson({ sessionId: "s1", entryId: "e1", path: "/a", change: "Created" }), { name: "JsonException", path: "$.change" });
  }
}
