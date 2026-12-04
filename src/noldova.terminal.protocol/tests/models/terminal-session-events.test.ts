/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TestClass, TestMethod } from "@noldova/context.testing";
import { TerminalCommandStart, TerminalCommandStarted, TerminalScreen } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalSessionEventsTests {
  @TestMethod
  public writesAndReadsACommandStartedEmptyLineIncluded(): void {
    const started: TerminalCommandStarted = TerminalCommandStarted.fromJson({ sessionId: "s1", command: "npm test" });

    Expect.same(["s1", "npm test"], [started.sessionId, started.command]);
    Expect.same({ sessionId: "s1", command: String.empty }, new TerminalCommandStarted("s1", String.empty).toJson());
  }

  @TestMethod
  public refusesACommandStartedWithABlankSessionOrAnOverlongCommand(): void {
    Expect.throwsMatching(() => new TerminalCommandStarted(" ", "ls"), { name: "ArgumentException", parameterName: "sessionId" });
    Expect.throwsMatching(() => TerminalCommandStarted.fromJson({ sessionId: "s1", command: "a".repeat(1_048_577) }), { name: "JsonException", path: "$.command" });
    Expect.throwsMatching(() => TerminalCommandStarted.fromJson({ sessionId: "s1" }), { name: "JsonException", path: "$.command" });
  }

  @TestMethod
  public writesAndReadsACommandStartWithOrWithoutItsCommand(): void {
    const start: TerminalCommandStart = TerminalCommandStart.fromJson({ sessionId: "s1", offset: 42, enteredAt: 1_767_225_600_000, command: null });

    Expect.same(["s1", 42, 1_767_225_600_000, null], [start.sessionId, start.offset, start.enteredAt, start.command]);
    Expect.same({ sessionId: "s1", offset: 0, enteredAt: 7, command: "ls" }, new TerminalCommandStart("s1", 0, 7, "ls").toJson());
  }

  @TestMethod
  public refusesACommandStartWithANegativeOrFractionalOffsetOrTime(): void {
    Expect.throwsMatching(() => new TerminalCommandStart("s1", -1, 0, null), { name: "ArgumentOutOfRangeException", parameterName: "offset" });
    Expect.throwsMatching(() => new TerminalCommandStart("s1", 1.5, 0, null), { name: "ArgumentOutOfRangeException", parameterName: "offset" });
    Expect.throwsMatching(() => new TerminalCommandStart("s1", 0, -5, null), { name: "ArgumentOutOfRangeException", parameterName: "enteredAt" });
    Expect.throwsMatching(() => TerminalCommandStart.fromJson({ sessionId: "s1", offset: 0, enteredAt: 0 }), { name: "JsonException", path: "$.command" });
  }

  @TestMethod
  public writesAndReadsAScreenChangeAsAlternateOnTheWire(): void {
    Expect.same([true, false], [TerminalScreen.fromJson({ sessionId: "s1", alternate: true }).isAlternate, new TerminalScreen("s1", false).isAlternate]);
    Expect.same({ sessionId: "s1", alternate: false }, new TerminalScreen("s1", false).toJson());
    Expect.throwsMatching(() => TerminalScreen.fromJson({ sessionId: "s1", isAlternate: true }), { name: "JsonException" });
    Expect.throwsMatching(() => new TerminalScreen(String.empty, true), { name: "ArgumentException", parameterName: "sessionId" });
  }
}
