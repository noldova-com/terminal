/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { ProtocolReader, TerminalCompletionItem, TerminalCompletionKind } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalCompletionItemTests {
  @TestMethod
  public writesAndReadsItsWireFormForEachKind(): void {
    for (const kind of Object.values(TerminalCompletionKind)) {
      const json: object = { text: "My\\ Notes", label: "My Notes", kind };
      const item: TerminalCompletionItem = TerminalCompletionItem.fromReader(ProtocolReader.fromValue(json));

      Expect.same(["My\\ Notes", "My Notes", kind], [item.text, item.label, item.kind]);
      Expect.same(json, item.toJson());
    }
  }

  @TestMethod
  public holdsATextAndALabelUpTo4096Characters(): void {
    const item: TerminalCompletionItem = new TerminalCompletionItem("t".repeat(4_096), "l".repeat(4_096), TerminalCompletionKind.Folder);

    Expect.same([4_096, 4_096, "Folder"], [item.text.length, item.label.length, item.kind]);
  }

  @TestMethod
  public refusesABlankOrTooLongTextOrLabel(): void {
    Expect.throwsMatching(() => new TerminalCompletionItem(" ", "ls", TerminalCompletionKind.File), { name: "ArgumentException", parameterName: "text", message: "The value must not be blank. (Parameter 'text')" });
    Expect.throwsMatching(() => new TerminalCompletionItem("ls", String.empty, TerminalCompletionKind.File), { name: "ArgumentException", parameterName: "label", message: "The value must not be blank. (Parameter 'label')" });
    Expect.throwsMatching(() => new TerminalCompletionItem("t".repeat(4_097), "ls", TerminalCompletionKind.File), { name: "ArgumentException", parameterName: "text", message: "The value must have at most 4096 characters. (Parameter 'text')" });
    Expect.throwsMatching(() => new TerminalCompletionItem("ls", "l".repeat(4_097), TerminalCompletionKind.File), { name: "ArgumentException", parameterName: "label", message: "The value must have at most 4096 characters. (Parameter 'label')" });
  }

  @TestMethod
  public refusesATextWithAC0DELOrC1ControlCharacterWhichTheTerminalWouldTypeAsAKeyButTakesOneInALabel(): void {
    for (const text of ["run\u0001x", "a\u001b", "a\u0000", "a\u007f", "a\u0085", "a\u009f", "a\n"])
      Expect.throwsMatching(() => new TerminalCompletionItem(text, "run", TerminalCompletionKind.Script), {
        name: "ArgumentException", parameterName: "text",
        message: "The value must not hold a control character, such as a line break, since the terminal types it as one line and enters it. (Parameter 'text')"
      });
    Assert.areEqual("run\u0015", new TerminalCompletionItem("run", "run\u0015", TerminalCompletionKind.Script).label);
  }

  @TestMethod
  public namesTheFieldItCannotReadAndAnUnknownOne(): void {
    Expect.throwsMatching(() => TerminalCompletionItemTests.read({ text: " ", label: "ls", kind: "File" }), { name: "JsonException", path: "$.text" });
    Expect.throwsMatching(() => TerminalCompletionItemTests.read({ text: "ls", label: "l".repeat(4_097), kind: "File" }), { name: "JsonException", path: "$.label" });
    Expect.throwsMatching(() => TerminalCompletionItemTests.read({ text: "ls", label: "ls" }), { name: "JsonException", path: "$.kind" });
    Expect.throwsMatching(() => TerminalCompletionItemTests.read({ text: "ls", label: "ls", kind: "file" }), { name: "JsonException", path: "$.kind" });
    Expect.throwsMatching(() => TerminalCompletionItemTests.read({ text: "ls", label: "ls", kind: "File", detail: String.empty }), { name: "JsonException", path: "$.detail" });
  }

  @TestMethod
  public writesAndReadsADescriptionUpTo500CharactersAndLeavesOutNone(): void {
    const described: TerminalCompletionItem = TerminalCompletionItem.fromReader(ProtocolReader.fromValue({ text: "ci", label: "ci", kind: "Command", description: "d"
      .repeat(500) }));
    Expect.same([500, "d".repeat(500)], [described.description?.length, described.toJson()["description"]]);
    Expect.same([null, null], [TerminalCompletionItemTests.read({ text: "ci", label: "ci", kind: "Command" }).description, TerminalCompletionItemTests.read({ text: "ci", label: "ci", kind: "Command", description: null }).description]);
    Expect.same({ text: "ci", label: "ci", kind: "Command" }, new TerminalCompletionItem("ci", "ci", TerminalCompletionKind.Command).toJson());
  }

  @TestMethod
  public refusesABlankOrTooLongDescription(): void {
    Expect.throwsMatching(() => new TerminalCompletionItem("ci", "ci", TerminalCompletionKind.Command, " "), { name: "ArgumentException", parameterName: "description" });
    Expect.throwsMatching(() => new TerminalCompletionItem("ci", "ci", TerminalCompletionKind.Command, "d".repeat(501)), { name: "ArgumentException", parameterName: "description" });
    Expect.throwsMatching(() => TerminalCompletionItemTests.read({ text: "ci", label: "ci", kind: "Command", description: String.empty }), { name: "JsonException", path: "$.description" });
    Expect.throwsMatching(() => TerminalCompletionItemTests.read({ text: "ci", label: "ci", kind: "Command", description: 1 }), { name: "JsonException", path: "$.description" });
  }

  private static read(value: object): TerminalCompletionItem {
    return TerminalCompletionItem.fromReader(ProtocolReader.fromValue(value));
  }
}
