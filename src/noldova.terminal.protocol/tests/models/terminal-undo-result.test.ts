/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { TestClass, TestMethod } from "@noldova/context.testing";
import { TerminalUndoResult } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalUndoResultTests {
  @TestMethod
  public writesAndReadsAnUndoAndARefusalWithTheirPaths(): void {
    const refused: object = { entryId: "e1", undone: false, refusal: "Stale", paths: ["/work/a.txt"], cutPaths: 2 };
    const result: TerminalUndoResult = TerminalUndoResult.fromJson(refused);
    const paths: string[] = ["/work/b.txt"];
    const undone: TerminalUndoResult = new TerminalUndoResult("e2", true, null, paths, 0);
    paths.push("/work/c.txt");

    Expect.same(["e1", false, "Stale", ["/work/a.txt"], 2], [result.entryId, result.isUndone, result.refusal, result.paths, result.cutPaths]);
    Expect.same(refused, result.toJson());
    Expect.same({ entryId: "e2", undone: true, refusal: null, paths: ["/work/b.txt"], cutPaths: 0 }, undone.toJson());
  }

  @TestMethod
  public writesAndReadsWhatIsLeftBesideTheFilesWhetherUndoneOrNot(): void {
    const undone: object = { entryId: "e1", undone: true, refusal: null, paths: ["/work/a.txt"], cutPaths: 0, keptPaths: ["/work/kept-a.txt"], unfinishedPaths: ["/work/b.txt"], cutLeftPaths: 3 };
    const refused: object = { entryId: "e1", undone: false, refusal: "Stale", paths: ["/work/a.txt"], cutPaths: 0, keptPaths: ["/work/kept-a.txt"] };
    const result: TerminalUndoResult = TerminalUndoResult.fromJson(undone);

    Expect.same([true, ["/work/kept-a.txt"], ["/work/b.txt"], 3], [result.isUndone, result.keptPaths, result.unfinishedPaths, result.cutLeftPaths]);
    Expect.same([undone, refused], [result.toJson(), TerminalUndoResult.fromJson(refused).toJson()]);
    Expect.throwsMatching(() => new TerminalUndoResult("e1", true, null, [], 0, [" "]), { name: "ArgumentException", parameterName: "keptPaths" });
    Expect.throwsMatching(() => new TerminalUndoResult("e1", true, null, [], 0, [], new Array<string>(1_001).fill("/a")), { name: "ArgumentException", parameterName: "unfinishedPaths" });
    Expect.throwsMatching(() => new TerminalUndoResult("e1", true, null, [], 0, [], [], -1), { name: "ArgumentOutOfRangeException", parameterName: "cutLeftPaths" });
  }

  @TestMethod
  public refusesARefusalWithAnUndoOrNoneWithout(): void {
    Expect.throwsMatching(() => new TerminalUndoResult("e1", true, "Stale", [], 0),
      { name: "ArgumentException", parameterName: "refusal", message: "The value must give a refusal exactly when undone is false. (Parameter 'refusal')" });
    Expect.throwsMatching(() => new TerminalUndoResult("e1", false, null, [], 0), { name: "ArgumentException", parameterName: "refusal" });
    Expect.throwsMatching(() => TerminalUndoResult.fromJson({ entryId: "e1", undone: false, refusal: null, paths: [], cutPaths: 0 }), { name: "JsonException", path: "$.refusal" });
  }

  @TestMethod
  public refusesBlankOrTooLongValuesTooManyPathsAndACountOutOfRange(): void {
    Expect.throwsMatching(() => new TerminalUndoResult(" ", true, null, [], 0), { name: "ArgumentException", parameterName: "entryId" });
    Expect.throwsMatching(() => new TerminalUndoResult("e1", false, " ", [], 0), { name: "ArgumentException", parameterName: "refusal" });
    Expect.throwsMatching(() => new TerminalUndoResult("e1", true, null, ["a".repeat(4_097)], 0), { name: "ArgumentException", parameterName: "paths" });
    Expect.throwsMatching(() => new TerminalUndoResult("e1", true, null, new Array<string>(1_001).fill("/a"), 0),
      { name: "ArgumentException", parameterName: "paths", message: "The value must hold at most 1000 paths. (Parameter 'paths')" });
    Expect.same(1_000, new TerminalUndoResult("e1", true, null, new Array<string>(1_000).fill("/a"), 0).paths.length);
    Expect.throwsMatching(() => new TerminalUndoResult("e1", true, null, [], -1), { name: "ArgumentOutOfRangeException", parameterName: "cutPaths" });
    Expect.throwsMatching(() => TerminalUndoResult.fromJson({ entryId: "e1", undone: true, refusal: null, paths: new Array<string>(1_001).fill("/a"), cutPaths: 0 }),
      { name: "JsonException", path: "$.paths" });
    Expect.throwsMatching(() => TerminalUndoResult.fromJson({ entryId: "e1", undone: true, refusal: null, paths: [], cutPaths: 0, extra: 1 }), { name: "JsonException", path: "$.extra" });
  }
}
