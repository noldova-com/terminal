/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { describe, expect, it } from "vitest";

import { TerminalStart } from "../../../src/app/services/terminal-start.ts";
import { TerminalTabs } from "../../../src/app/services/terminal-tabs.ts";
import { TerminalPartContext } from "../../fixtures/terminal-part-context.fixture.ts";
import { UpdatedView } from "../../fixtures/updated-view.fixture.ts";

describe("TerminalTabs", () => {
  it("opens, retitles and closes a terminal's tab in the bottom dock, in its tab group", () => {
    const context: TerminalPartContext = new TerminalPartContext();

    TerminalTabs.open(context, "s1", "Bash", "attach_money", "g1");
    TerminalTabs.open(context, "s2", "Zsh", "percent", null);
    TerminalTabs.update(context, "s1", "Server");
    TerminalTabs.update(context, "s1", "Bash", "attach_money");
    TerminalTabs.close(context, "s1");

    expect(TerminalTabs.kind).toBe("terminal.session");
    expect(context.opened.map(t => [t.name, t.instance, t.title, t.options])).toEqual([
      ["terminal.session", "s1", "Bash", { icon: "attach_money", tabGroup: "g1" }],
      ["terminal.session", "s2", "Zsh", { icon: "percent" }]
    ]);
    expect(context.updates).toEqual([new UpdatedView("s1", { title: "Server" }), new UpdatedView("s1", { title: "Bash", icon: "attach_money" })]);
    expect([context.closed, context.documentUpdates, context.forgotten]).toEqual([["s1"], [], []]);
  });

  it("opens, retitles and forgets a terminal's document while the app shows terminals as documents, where no tab group applies", () => {
    const takeBack: () => void = TerminalStart.openAsDocuments();
    const context: TerminalPartContext = new TerminalPartContext();
    try {
      TerminalTabs.open(context, "s1", "Bash", "attach_money", "g1");
      TerminalTabs.open(context, "s2", "Bash", "attach_money", null, "s1");
      TerminalTabs.update(context, "s1", "Server");
      TerminalTabs.update(context, "s1", "Bash", "attach_money");
      TerminalTabs.close(context, "s1");

      expect(TerminalTabs.kind).toBe("terminal.document");
    }
    finally {
      takeBack();
    }

    expect(context.opened.map(t => [t.name, t.instance, t.title, t.options])).toEqual([
      ["terminal.document", "s1", "Bash", { imageGlyph: "attach_money" }],
      ["terminal.document", "s2", "Bash", { imageGlyph: "attach_money", after: "s1" }]
    ]);
    expect(context.documentUpdates).toEqual([new UpdatedView("s1", { title: "Server" }), new UpdatedView("s1", { title: "Bash", imageGlyph: "attach_money" })]);
    expect([context.forgotten, context.updates, context.closed]).toEqual([["s1"], [], []]);
  });
});
