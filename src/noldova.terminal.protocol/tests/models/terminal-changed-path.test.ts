/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { ProtocolReader, TerminalChangedPath, TerminalPathChange } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalChangedPathTests {
  @TestMethod
  public writesAndReadsItsWireFormForEachChange(): void {
    Expect.same(["Created", "Modified", "Deleted"], Object.values(TerminalPathChange));
    for (const change of Object.values(TerminalPathChange)) {
      const json: object = { path: "/home/ada/a.txt", change };

      Assert.areEqual(change, TerminalChangedPath.fromJson(json).change);
      Expect.same(json, new TerminalChangedPath("/home/ada/a.txt", change).toJson());
    }
  }

  @TestMethod
  public takesAWindowsPathAndReadsFromAReaderWithItsPath(): void {
    Assert.areEqual("C:/work/a.txt", new TerminalChangedPath("C:/work/a.txt", TerminalPathChange.Modified).path);
    Expect.throwsMatching(() => TerminalChangedPath.fromReader(ProtocolReader.fromValue({ path: "a.txt", change: "Created" }, "$.changes.0")),
      { name: "JsonException", path: "$.changes.0.path" });
  }

  @TestMethod
  public refusesARelativeBlankOrTooLongPathAndAnUnknownChange(): void {
    Assert.areEqual(4_096, new TerminalChangedPath(`/${"p".repeat(4_095)}`, TerminalPathChange.Created).path.length);
    for (const path of ["", " ", "a.txt", `/${"p".repeat(4_096)}`])
      Expect.throwsMatching(() => new TerminalChangedPath(path, TerminalPathChange.Created), { name: "ArgumentException", parameterName: "path" });
    Expect.throwsMatching(() => new TerminalChangedPath("/a", "Moved" as TerminalPathChange), { name: "ArgumentException", parameterName: "change" });
    Expect.throwsMatching(() => TerminalChangedPath.fromJson({ path: "/a", change: "Moved" }), { name: "JsonException", path: "$.change" });
    Expect.throwsMatching(() => TerminalChangedPath.fromJson({ path: "/a", change: "Created", size: 1 }), { name: "JsonException", path: "$.size" });
  }
}
