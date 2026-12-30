/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Assert, TestClass, TestMethod } from "@noldova/context.testing";
import { TerminalChangedPath, TerminalCommandChanges, TerminalPathChange, TerminalPathGroup } from "@noldova/terminal.protocol";

import { Expect } from "../support/expect.ts";

@TestClass
export class TerminalCommandChangesTests {
  @TestMethod
  public writesAndReadsItsWireForm(): void {
    const json: object = { entryId: "e1", folder: "/w", changes: [{ path: "/a", change: "Created" }, { path: "/b", change: "Deleted" }], cutChanges: 7,
      tooLarge: { count: 1, path: "/a" }, unreadable: { count: 0, path: null }, links: { count: 4, path: "/w/l" } };
    const changes: TerminalCommandChanges = TerminalCommandChanges.fromJson(json);

    Expect.same(["e1", "/w", 2, "/b", TerminalPathChange.Deleted, 7, "/a", 0, 4],
      [changes.entryId, changes.folder, changes.changes.length, changes.changes[1]?.path, changes.changes[1]?.change, changes.cutChanges,
        changes.tooLarge.path, changes.unreadable.count, changes.links.count]);
    Expect.same(json, changes.toJson());
    const plain: TerminalCommandChanges = new TerminalCommandChanges("e1", "/w", [], 0);
    Expect.same([TerminalPathGroup.none, TerminalPathGroup.none, TerminalPathGroup.none], [plain.tooLarge, plain.unreadable, plain.links]);
  }

  @TestMethod
  public canHoldNoChangesAndUpTo1000AndKeepsItsOwnCopyOfThem(): void {
    const changed: TerminalChangedPath = new TerminalChangedPath("/a", TerminalPathChange.Modified);
    const list: TerminalChangedPath[] = [changed];
    const changes: TerminalCommandChanges = new TerminalCommandChanges("e1", "/w", list, 0);
    list.push(changed);

    Assert.areEqual(1, changes.changes.length);
    Assert.areEqual(0, new TerminalCommandChanges("e1", "/w", [], Number.MAX_SAFE_INTEGER).changes.length);
    Assert.areEqual(1000, new TerminalCommandChanges("e1", "/w", new Array<TerminalChangedPath>(1000).fill(changed), 0).changes.length);
  }

  @TestMethod
  public refusesABlankIdARelativeFolderMoreThan1000ChangesAndCutChangesOutOfRange(): void {
    const changed: TerminalChangedPath = new TerminalChangedPath("/a", TerminalPathChange.Modified);

    Expect.throwsMatching(() => new TerminalCommandChanges(" ", "/w", [], 0), { name: "ArgumentException", parameterName: "entryId" });
    Expect.throwsMatching(() => new TerminalCommandChanges("e1", "w", [], 0), { name: "ArgumentException", parameterName: "folder" });
    Expect.throwsMatching(() => new TerminalCommandChanges("e1", "/w", new Array<TerminalChangedPath>(1001).fill(changed), 0),
      { name: "ArgumentException", parameterName: "changes", message: "The value must hold at most 1000 changes. (Parameter 'changes')" });
    for (const cutChanges of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1])
      Expect.throwsMatching(() => new TerminalCommandChanges("e1", "/w", [], cutChanges), { name: "ArgumentOutOfRangeException", parameterName: "cutChanges" });
  }

  @TestMethod
  public refusesAMissingOrUnknownFieldAndNamesTheNestedFieldItCannotRead(): void {
    Expect.throwsMatching(() => TerminalCommandChanges.fromJson({ entryId: "e1", folder: "/w", changes: [] }), { name: "JsonException", path: "$.cutChanges" });
    Expect.throwsMatching(() => TerminalCommandChanges.fromJson({ entryId: "", folder: "/w", changes: [], cutChanges: 0 }), { name: "JsonException", path: "$.entryId" });
    Expect.throwsMatching(() => TerminalCommandChanges.fromJson({ entryId: "e1", changes: [], cutChanges: 0 }), { name: "JsonException", path: "$.folder" });
    Expect.throwsMatching(() => TerminalCommandChanges.fromJson({ entryId: "e1", folder: "/w", changes: [], cutChanges: 0, lines: [] }), { name: "JsonException", path: "$.lines" });
    Expect.throwsMatching(() => TerminalCommandChanges.fromJson({ entryId: "e1", folder: "/w", changes: [{ path: "a", change: "Created" }], cutChanges: 0 }),
      { name: "JsonException", path: "$.changes.0.path" });
    Expect.throwsMatching(() => TerminalCommandChanges.fromJson({ entryId: "e1", folder: "/w", changes: [], cutChanges: 0 }), { name: "JsonException", path: "$.tooLarge" });
    Expect.throwsMatching(() => TerminalCommandChanges.fromJson({ entryId: "e1", folder: "/w", changes: [], cutChanges: 0, tooLarge: { count: 0, path: null },
      unreadable: { count: 0, path: null }, links: { count: 1, path: null } }), { name: "JsonException", path: "$.links.path" });
  }

  @TestMethod
  public countsTheChangesItReadsBeforeItReadsAny(): void {
    Expect.throwsMatching(() => TerminalCommandChanges.fromJson({ entryId: "e1", folder: "/w", changes: new Array<object>(1001).fill({ path: 5 }), cutChanges: 0 }),
      { name: "JsonException", path: "$.changes", message: "$.changes: Expected at most 1000 items." });
  }
}
