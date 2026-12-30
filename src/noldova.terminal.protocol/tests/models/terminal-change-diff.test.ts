/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { TerminalChangeDiff } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalChangeDiffTests {
  @TestMethod
  public writesAndReadsItsWireForm(): void {
    const json: object = { before: "", after: "two", isBinary: false, isTooLarge: false };
    const diff: TerminalChangeDiff = TerminalChangeDiff.fromJson(json);

    Expect.same(["", "two", false, false], [diff.before, diff.after, diff.isBinary, diff.isTooLarge]);
    Expect.same(json, diff.toJson());
    Expect.same({ before: null, after: null, isBinary: true, isTooLarge: true }, new TerminalChangeDiff(null, null, true, true).toJson());
  }

  @TestMethod
  public takesTextsUpToTheLimitAndRefusesLongerOnes(): void {
    const longest: string = "t".repeat(1_048_576);

    Assert.areEqual(1_048_576, new TerminalChangeDiff(longest, longest, false, false).after?.length);
    Expect.throwsMatching(() => new TerminalChangeDiff(`${longest}t`, null, false, false), { name: "ArgumentException", parameterName: "before" });
    Expect.throwsMatching(() => new TerminalChangeDiff(null, `${longest}t`, false, false), { name: "ArgumentException", parameterName: "after" });
    Expect.throwsMatching(() => TerminalChangeDiff.fromJson({ before: null, after: `${longest}t`, isBinary: false, isTooLarge: false }),
      { name: "JsonException", path: "$.after" });
  }

  @TestMethod
  public refusesATextForABinaryOrTooLargeFile(): void {
    Expect.throwsMatching(() => new TerminalChangeDiff("a", null, true, false),
      { name: "ArgumentException", parameterName: "before", message: "The value must give no before or after text when isBinary or isTooLarge is true. (Parameter 'before')" });
    Expect.throwsMatching(() => new TerminalChangeDiff(null, "", false, true), { name: "ArgumentException", parameterName: "after" });
    Expect.throwsMatching(() => TerminalChangeDiff.fromJson({ before: null, after: "a", isBinary: true, isTooLarge: false }), { name: "JsonException", path: "$.after" });
  }

  @TestMethod
  public refusesAMissingUnknownOrWronglyTypedField(): void {
    Expect.throwsMatching(() => TerminalChangeDiff.fromJson({ after: null, isBinary: false, isTooLarge: false }), { name: "JsonException", path: "$.before" });
    Expect.throwsMatching(() => TerminalChangeDiff.fromJson({ before: 1, after: null, isBinary: false, isTooLarge: false }), { name: "JsonException", path: "$.before" });
    Expect.throwsMatching(() => TerminalChangeDiff.fromJson({ before: null, after: null, isBinary: false }), { name: "JsonException", path: "$.isTooLarge" });
    Expect.throwsMatching(() => TerminalChangeDiff.fromJson({ before: null, after: null, isBinary: false, isTooLarge: false, path: "/a" }), { name: "JsonException", path: "$.path" });
  }
}
