/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { TerminalChangeFolderParams } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalChangeFolderParamsTests {
  @TestMethod
  public writesAndReadsItsWireFormWithSpacesQuotesAndNonAsciiNames(): void {
    for (const folder of ["/work/my app", "/work/it's \"here\"", "C:\\Papka\\Документы", "/tmp/日本 語"])
      Expect.same({ sessionId: "s1", folder }, TerminalChangeFolderParams.fromJson({ sessionId: "s1", folder }).toJson());
    Assert.areEqual("/tmp", new TerminalChangeFolderParams("s1", "/tmp").folder);
  }

  @TestMethod
  public refusesARelativeFolderOneWithAControlCharacterABlankSessionAndAMissingOrUnknownField(): void {
    for (const folder of ["work", String.empty, "/work/a\nb", "/work/a\tb", "/work/\u009b"])
      Expect.throwsMatching(() => new TerminalChangeFolderParams("s1", folder), { name: "ArgumentException", parameterName: "folder" });
    Expect.throwsMatching(() => new TerminalChangeFolderParams("s1", "/work/a\nb"), {
      message: "The value must not hold a control character, such as a line break, since the terminal types it as one line and enters it. (Parameter 'folder')" });
    Expect.throwsMatching(() => new TerminalChangeFolderParams(" ", "/tmp"), { name: "ArgumentException", parameterName: "sessionId" });
    Expect.throwsMatching(() => TerminalChangeFolderParams.fromJson({ sessionId: "s1" }), { name: "JsonException", path: "$.folder" });
    Expect.throwsMatching(() => TerminalChangeFolderParams.fromJson({ sessionId: "s1", folder: "/tmp", enter: true }), { name: "JsonException", path: "$.enter" });
  }
}
