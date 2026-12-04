/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { ArgumentException } from "@noldova/context.exceptions";
import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { TerminalWriteParams } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalWriteParamsTests {
  @TestMethod
  public writesAndReadsItsWireFormLineBreaksIncluded(): void {
    const params: TerminalWriteParams = TerminalWriteParams.fromJson({ sessionId: "s1", text: "git add .\ngit commit", enter: true });

    Expect.same(["git add .\ngit commit", true], [params.text, params.isEnter]);
    Expect.same({ sessionId: "s1", text: String.empty, enter: false }, new TerminalWriteParams("s1", String.empty, false).toJson());
  }

  @TestMethod
  public refusesMoreThan1MiBOfText(): void {
    const text: string = "a".repeat(1_048_577);

    Assert.throws(() => new TerminalWriteParams("s1", text, false), ArgumentException);
    Expect.throwsMatching(() => TerminalWriteParams.fromJson({ sessionId: "s1", text, enter: false }), { name: "JsonException", path: "$.text" });
  }

  @TestMethod
  public refusesABlankSessionAMissingEnterAndAnUnknownField(): void {
    for (const id of [String.empty, " "])
      Expect.throwsMatching(() => new TerminalWriteParams(id, "ls", false), { name: "ArgumentException", parameterName: "sessionId" });
    Expect.throwsMatching(() => TerminalWriteParams.fromJson({ sessionId: "s1", text: "ls" }), { name: "JsonException", path: "$.enter" });
    Expect.throwsMatching(() => TerminalWriteParams.fromJson({ sessionId: "s1", text: "ls", enter: "yes" }), { name: "JsonException", path: "$.enter" });
    Expect.throwsMatching(() => TerminalWriteParams.fromJson({ sessionId: "s1", text: "ls", enter: true, data: "ls" }), { name: "JsonException" });
  }
}
