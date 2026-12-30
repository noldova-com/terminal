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
import { ProtocolReader, TerminalCommandPlace, TerminalInputPart } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalCommandPlaceTests {
  @TestMethod
  public writesAndReadsARunningAndAnEndedCommand(): void {
    for (const wire of [{ commandId: 3, row: 0, hasEnded: false, exitCode: null }, { commandId: 4, row: 12, hasEnded: true, exitCode: 1 }]) {
      const place: TerminalCommandPlace = TerminalCommandPlace.fromReader(ProtocolReader.fromValue(wire));

      Expect.same([wire.commandId, wire.row, wire.hasEnded, wire.exitCode], [place.commandId, place.row, place.hasEnded, place.exitCode]);
      Expect.same(wire, new TerminalCommandPlace(wire.commandId, wire.row, wire.hasEnded, wire.exitCode).toJson());
    }
  }

  @TestMethod
  public leavesAnEmptyListOutOfAMessageAndReadsAMissingOneAsEmpty(): void {
    const wire: Record<string, unknown> = { places: [{ commandId: 3, row: 0, hasEnded: true, exitCode: 0 }] };

    Expect.same({}, TerminalCommandPlace.listToJson([]));
    Expect.same([], TerminalCommandPlace.listFrom(ProtocolReader.fromValue({})));
    Expect.same(wire, TerminalCommandPlace.listToJson(TerminalCommandPlace.listFrom(ProtocolReader.fromValue(wire))));
  }

  @TestMethod
  public refusesNumbersOutOfRangeAndAnUnknownField(): void {
    const wire: Record<string, unknown> = { commandId: 3, row: 0, hasEnded: true, exitCode: 0 };

    Expect.throwsMatching(() => new TerminalCommandPlace(-1, 0, false, null), { name: "ArgumentOutOfRangeException", parameterName: "commandId" });
    Expect.throwsMatching(() => new TerminalCommandPlace(0, -1, false, null), { name: "ArgumentOutOfRangeException", parameterName: "row" });
    Expect.throwsMatching(() => new TerminalCommandPlace(0, 0, true, 0.5), { name: "ArgumentOutOfRangeException", parameterName: "exitCode" });
    Expect.throwsMatching(() => TerminalCommandPlace.fromReader(ProtocolReader.fromValue({ ...wire, row: -1 })), { name: "JsonException", path: "$.row" });
    Expect.throwsMatching(() => TerminalCommandPlace.fromReader(ProtocolReader.fromValue({ ...wire, other: "ls" })), { name: "JsonException", path: "$.other" });
  }

  @TestMethod
  public writesAndReadsWhereTheTypedTextStands(): void {
    const json = { commandId: 8, row: 3, hasEnded: true, exitCode: 0, parts: [{ line: 0, column: 2 }, { line: 1, column: 4 }], rightPrompt: 30, text: "git status" };

    const place: TerminalCommandPlace = TerminalCommandPlace.fromReader(ProtocolReader.fromValue(json));

    Expect.same([new TerminalInputPart(0, 2), new TerminalInputPart(1, 4)], place.parts);
    Expect.same(json, place.toJson());
  }

  @TestMethod
  public leavesOutWhatIsntKnown(): void {
    const json = { commandId: 8, row: 3, hasEnded: false, exitCode: null };

    const place: TerminalCommandPlace = TerminalCommandPlace.fromReader(ProtocolReader.fromValue(json));

    Expect.same([[], null, null], [place.parts, place.rightPrompt, place.text]);
    Expect.same(json, place.toJson());
  }

  @TestMethod
  public refusesALineOrAColumnOutOfRange(): void {
    Assert.throws(() => new TerminalInputPart(-1, 0), ArgumentException);
    Assert.throws(() => new TerminalInputPart(0, 1_001), ArgumentException);
    Assert.throws(() => new TerminalCommandPlace(0, 0, true, 0, [], -1), ArgumentException);
    Assert.throws(() => new TerminalCommandPlace(0, 0, true, 0, [], null, "a".repeat(4_097)), ArgumentException);
    Expect.throwsMatching(() => TerminalInputPart.fromReader(ProtocolReader.fromValue({ line: 0 })), { name: "JsonException", path: "$.column" });
  }
}
