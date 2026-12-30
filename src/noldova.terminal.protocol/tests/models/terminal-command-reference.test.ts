/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { TerminalCommandReference } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalCommandReferenceTests {
  @TestMethod
  public writesAndReadsItsWireForm(): void {
    const json: object = { sessionId: "s1", entryId: "e1" };

    Assert.areEqual("e1", TerminalCommandReference.fromJson(json).entryId);
    Expect.same(json, new TerminalCommandReference("s1", "e1").toJson());
  }

  @TestMethod
  public refusesABlankOrTooLongId(): void {
    Assert.areEqual(200, new TerminalCommandReference("s1", "e".repeat(200)).entryId.length);
    for (const id of ["", " ", "e".repeat(201)]) {
      Expect.throwsMatching(() => new TerminalCommandReference(id, "e1"), { name: "ArgumentException", parameterName: "sessionId" });
      Expect.throwsMatching(() => new TerminalCommandReference("s1", id), { name: "ArgumentException", parameterName: "entryId" });
    }
    Expect.throwsMatching(() => TerminalCommandReference.fromJson({ sessionId: "s1", entryId: "" }), { name: "JsonException", path: "$.entryId" });
    Expect.throwsMatching(() => TerminalCommandReference.fromJson({ sessionId: "s1", entryId: "e1", path: "/" }), { name: "JsonException", path: "$.path" });
  }
}
