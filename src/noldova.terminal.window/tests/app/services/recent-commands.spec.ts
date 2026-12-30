/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { computed, type Signal } from "@angular/core";
import { MenuRowContribution } from "@noldova/desktop.window";
import { TerminalCommandRecorded } from "@noldova/terminal.protocol";
import { afterEach, describe, expect, it } from "vitest";

import { RecentCommands } from "../../../src/app/services/recent-commands.ts";
import { Resources } from "../../../src/resources.ts";

describe("RecentCommands", () => {
  const removers: (() => void)[] = [];
  const opened: [string, boolean][] = [];
  const add = (recorded: TerminalCommandRecorded): void =>
    void removers.push(RecentCommands.add(recorded, (t, focusesUndo) => void opened.push([t.entryId, focusesUndo])));

  afterEach(() => {
    for (const remove of removers.splice(0))
      remove();
    opened.splice(0);
  });

  it("tells a menu built from its rows that they changed, when a command is added or removed", () => {
    const count: Signal<number> = computed(() => RecentCommands.rows().length);
    const before: number = count();
    add(new TerminalCommandRecorded("s1", 1, "e1", true, [], 1, false, "make"));
    const added: number = count();
    removers.pop()?.();

    expect([before, added, count()]).toEqual([0, 1, 0]);
  });

  it("lists the commands newest first, each with what became of its files, as rows that open its changes", () => {
    add(new TerminalCommandRecorded("s1", 1, "e1", true, [], 24, false, "make"));
    add(new TerminalCommandRecorded("s1", 2, "e2", false, [], 1, true, "rm a.txt"));
    add(new TerminalCommandRecorded("s2", 3, "e3", false, ["UsedNetwork"], 3, false, "npm install"));
    add(new TerminalCommandRecorded("s2", 4, "e4", true, [], 2));

    expect(RecentCommands.rows()).toEqual([
      new MenuRowContribution("terminal.showRecentChanges", { entryId: "e4" }, "2 files changed"),
      new MenuRowContribution("terminal.showRecentChanges", { entryId: "e3" }, "npm install — Can't be undone"),
      new MenuRowContribution("terminal.showRecentChanges", { entryId: "e2" }, "rm a.txt — Undone"),
      new MenuRowContribution("terminal.showRecentChanges", { entryId: "e1" }, "make — 24 files changed")
    ]);
  });

  it("shows no undo state for a command that changed no files, and says so for one without its text, but keeps it for one whose list may be incomplete", () => {
    add(new TerminalCommandRecorded("s1", 1, "e1", false, [], 0, false, "ls"));
    add(new TerminalCommandRecorded("s1", 2, "e2", false, [], 0, false));
    add(new TerminalCommandRecorded("s1", 3, "e3", false, [Resources.eventsLostReason], 0, false, "git pull"));
    add(new TerminalCommandRecorded("s1", 4, "e4", false, ["UsedNetwork"], 0, false, "curl x"));
    add(new TerminalCommandRecorded("s1", 5, "e5", true, [], 0, false, "pwd"));

    expect(RecentCommands.rows().map(t => t.label)).toEqual(["pwd", "curl x", "git pull — Can't be undone", "No files changed", "ls"]);
  });

  it("keeps a command's place when it is sent again in a newer state, and keeps only the newest ten", () => {
    for (let index = 1; index <= 11; index++)
      add(new TerminalCommandRecorded("s1", index, `e${index}`, true, [], 1, false, `c${index}`));
    add(new TerminalCommandRecorded("s1", 5, "e5", false, [], 1, true, "c5"));

    expect(RecentCommands.rows().map(t => t.label)).toEqual(["c11 — 1 file changed", "c10 — 1 file changed", "c9 — 1 file changed",
      "c8 — 1 file changed", "c7 — 1 file changed", "c6 — 1 file changed", "c5 — Undone", "c4 — 1 file changed",
      "c3 — 1 file changed", "c2 — 1 file changed"]);
  });

  it("opens a listed command's changes in its pane, in the newest state, and nothing for one it doesn't list or arguments without an entry", () => {
    add(new TerminalCommandRecorded("s1", 1, "e1", true, [], 2, false, "make"));

    expect([RecentCommands.has({ entryId: "e1" }), RecentCommands.open({ entryId: "e1" })]).toEqual([true, true]);
    expect([{ entryId: "e9" }, { entryId: 1 }, {}, ["e1"], "e1", null].map(t => [RecentCommands.has(t), RecentCommands.open(t)]))
      .toEqual([[false, false], [false, false], [false, false], [false, false], [false, false], [false, false]]);
    expect(opened).toEqual([["e1", false]]);
  });

  it("undoes the newest command by opening its changes with Undo focused, and nothing once it is undone or when it can't be undone", () => {
    expect([RecentCommands.canUndo(), RecentCommands.undo()]).toEqual([false, false]);
    add(new TerminalCommandRecorded("s1", 1, "e1", true, [], 2, false, "make"));

    expect([RecentCommands.canUndo(), RecentCommands.undo()]).toEqual([true, true]);
    add(new TerminalCommandRecorded("s1", 1, "e1", false, [], 2, true, "make"));
    expect([RecentCommands.canUndo(), RecentCommands.undo()]).toEqual([false, false]);
    add(new TerminalCommandRecorded("s1", 2, "e2", true, [], 1, false, "ls"));
    add(new TerminalCommandRecorded("s1", 3, "e3", false, ["UsedNetwork"], 1, false, "npm install"));
    expect([RecentCommands.canUndo(), RecentCommands.undo()]).toEqual([false, false]);
    expect(opened).toEqual([["e1", true]]);
  });

  it("drops a pane's commands when the pane goes, but not one another pane has listed since", () => {
    const first: () => void = RecentCommands.add(new TerminalCommandRecorded("s1", 1, "e1", true, [], 2, false, "make"), () => undefined);
    const shared: () => void = RecentCommands.add(new TerminalCommandRecorded("s1", 2, "e2", true, [], 1, false, "ls"), () => undefined);
    add(new TerminalCommandRecorded("s1", 2, "e2", true, [], 1, false, "ls"));

    first();
    shared();

    expect(RecentCommands.rows().map(t => t.commandArguments)).toEqual([{ entryId: "e2" }]);
  });
});
