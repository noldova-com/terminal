/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */
import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { ProtocolReader, TerminalCommandDescription, TerminalCommandDescriptions } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalCommandDescriptionsTests {
  @TestMethod
  public writesAndReadsItsWireForm(): void {
    const json: object = { items: [{ name: "ls", description: "list directory contents" }, { name: "git", description: "the stupid content tracker" }] };
    const descriptions: TerminalCommandDescriptions = TerminalCommandDescriptions.fromJson(json);

    Expect.same([["ls", "list directory contents"], ["git", "the stupid content tracker"]], descriptions.items.map(t => [t.name, t.description]));
    Expect.same(json, descriptions.toJson());
  }

  @TestMethod
  public takesNoItemsAnd64Items(): void {
    const item: TerminalCommandDescription = new TerminalCommandDescription("ls", "list directory contents");

    Expect.same([], new TerminalCommandDescriptions([]).items);
    Assert.areEqual(64, new TerminalCommandDescriptions(Array.from({ length: 64 }, () => item)).items.length);
  }

  @TestMethod
  public refusesA65thItemABlankNameAndABlankOrTooLongDescription(): void {
    const item: TerminalCommandDescription = new TerminalCommandDescription("ls", "list directory contents");

    Expect.throwsMatching(() => new TerminalCommandDescriptions(Array.from({ length: 65 }, () => item)), { name: "ArgumentException", parameterName: "items" });
    Expect.throwsMatching(() => new TerminalCommandDescription(" ", "list"), { name: "ArgumentException", parameterName: "name" });
    Expect.throwsMatching(() => new TerminalCommandDescription("ls", " "), { name: "ArgumentException", parameterName: "description" });
    Expect.throwsMatching(() => new TerminalCommandDescription("ls", "a".repeat(501)), { name: "ArgumentException", parameterName: "description" });
  }

  @TestMethod
  public namesTheFieldItCannotRead(): void {
    const item: object = { name: "ls", description: "list directory contents" };

    Expect.throwsMatching(() => TerminalCommandDescriptions.fromJson({ items: "ls" }), { name: "JsonException", path: "$.items" });
    Expect.throwsMatching(() => TerminalCommandDescriptions.fromJson({ items: Array.from({ length: 65 }, () => item) }), { name: "JsonException", path: "$.items" });
    Expect.throwsMatching(() => TerminalCommandDescriptions.fromJson({ items: [{ name: "ls" }] }), { name: "JsonException", path: "$.items.0.description" });
    Expect.throwsMatching(() => TerminalCommandDescriptions.fromJson({ items: [{ ...item, kind: "Command" }] }), { name: "JsonException" });
    Expect.throwsMatching(() => TerminalCommandDescriptions.fromJson({ items: [], more: true }), { name: "JsonException" });
  }

  @TestMethod
  public readsAnItemThroughAReader(): void {
    Expect.same(["ls", "list"], [TerminalCommandDescription.fromReader(ProtocolReader.fromValue({ name: "ls", description: "list" })).name,
      TerminalCommandDescription.fromReader(ProtocolReader.fromValue({ name: "ls", description: "list" })).description]);
  }

  @TestMethod
  public keepsItsOwnCopyOfTheItems(): void {
    const items: TerminalCommandDescription[] = [new TerminalCommandDescription("ls", "list")];
    const descriptions: TerminalCommandDescriptions = new TerminalCommandDescriptions(items);
    items.push(new TerminalCommandDescription("git", "track"));

    Expect.same(1, descriptions.items.length);
  }
}
