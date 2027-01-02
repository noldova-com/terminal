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
import { TerminalInputParams } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalInputParamsTests {
  @TestMethod
  public writesAndReadsItsWireFormControlCharactersIncluded(): void {
    const params: TerminalInputParams = TerminalInputParams.fromJson({ sessionId: "s1", data: "ls\r\u0003" });

    Assert.areEqual("ls\r\u0003", params.data);
    Expect.same({ sessionId: "s1", data: String.empty }, new TerminalInputParams("s1", String.empty).toJson());
  }

  @TestMethod
  public saysThatItsTextGoesOnOnlyWhenItDoes(): void {
    Expect.same({ sessionId: "s1", data: "a", hasMore: true }, new TerminalInputParams("s1", "a", true).toJson());
    Expect.same([true, false, false], [{ hasMore: true }, { hasMore: false }, {}].map(t => TerminalInputParams.fromJson({ sessionId: "s1", data: "a", ...t }).hasMore));
    Expect.throwsMatching(() => TerminalInputParams.fromJson({ sessionId: "s1", data: "a", hasMore: 1 }), { name: "JsonException", path: "$.hasMore" });
  }

  @TestMethod
  public refusesMoreThan1MiBOfInput(): void {
    const data: string = "a".repeat(1_048_577);

    Assert.throws(() => new TerminalInputParams("s1", data), ArgumentException);
    Expect.throwsMatching(() => TerminalInputParams.fromJson({ sessionId: "s1", data }), { name: "JsonException", path: "$.data" });
  }

  @TestMethod
  public refusesABlankSession(): void {
    for (const id of [String.empty, " "])
      Expect.throwsMatching(() => new TerminalInputParams(id, "ls"), { name: "ArgumentException", parameterName: "sessionId" });
  }
}
