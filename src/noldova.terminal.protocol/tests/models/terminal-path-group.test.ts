/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */


import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { ProtocolReader, TerminalPathGroup } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalPathGroupTests {
  @TestMethod
  public writesAndReadsItsWireFormAndHasAnEmptyGroup(): void {
    const group: TerminalPathGroup = TerminalPathGroup.fromReader(ProtocolReader.fromValue({ count: 3, path: "/w/big.bin" }));

    Expect.same([3, "/w/big.bin"], [group.count, group.path]);
    Expect.same({ count: 3, path: "/w/big.bin" }, group.toJson());
    Expect.same({ count: 0, path: null }, TerminalPathGroup.none.toJson());
    Assert.areEqual(Number.MAX_SAFE_INTEGER, new TerminalPathGroup(Number.MAX_SAFE_INTEGER, "/a").count);
  }

  @TestMethod
  public refusesACountOutOfRangeARelativePathAndAPathThatDoesNotMatchTheCount(): void {
    for (const count of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1])
      Expect.throwsMatching(() => new TerminalPathGroup(count, "/a"), { name: "ArgumentOutOfRangeException", parameterName: "count" });
    Expect.throwsMatching(() => new TerminalPathGroup(1, "a"), { name: "ArgumentException", parameterName: "path" });
    Expect.throwsMatching(() => new TerminalPathGroup(2, null),
      { name: "ArgumentException", parameterName: "path", message: "The value must name a path exactly when its count isn't 0. (Parameter 'path')" });
    Expect.throwsMatching(() => new TerminalPathGroup(0, "/a"), { name: "ArgumentException", parameterName: "path" });
  }

  @TestMethod
  public refusesAMissingOrUnknownFieldAndAPathThatDoesNotMatchTheCountAtItsPath(): void {
    Expect.throwsMatching(() => TerminalPathGroup.fromReader(ProtocolReader.fromValue({ count: 1 })), { name: "JsonException", path: "$.path" });
    Expect.throwsMatching(() => TerminalPathGroup.fromReader(ProtocolReader.fromValue({ count: 1, path: "/a", first: "/a" })),
      { name: "JsonException", path: "$.first" });
    Expect.throwsMatching(() => TerminalPathGroup.fromReader(ProtocolReader.fromValue({ count: 1, path: null })), { name: "JsonException", path: "$.path" });
  }
}
