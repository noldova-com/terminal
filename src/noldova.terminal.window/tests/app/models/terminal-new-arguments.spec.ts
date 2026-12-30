/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { ArgumentException } from "@noldova/context.exceptions";
import { JsonException, type JsonValue } from "@noldova/context.json";
import { describe, expect, it } from "vitest";

import { TerminalNewArguments } from "../../../src/app/models/terminal-new-arguments.ts";

class ArgumentsRead {
  public static afterOf(value: JsonValue): string | null {
    return TerminalNewArguments.fromJson(value).after;
  }
}

describe("TerminalNewArguments", () => {
  it("holds each argument it is given, and no group, owner or new owner by default", () => {
    expect(new TerminalNewArguments("/work", "bash", "g1", "example.chat/42"))
      .toMatchObject({ folder: "/work", shellId: "bash", tabGroup: "g1", owner: "example.chat/42", takesNewOwner: false });
    expect(new TerminalNewArguments("C:\\work", null, null, null, true))
      .toMatchObject({ folder: "C:\\work", shellId: null, tabGroup: null, owner: null, takesNewOwner: true });
    expect(new TerminalNewArguments(null, null)).toMatchObject({ folder: null, shellId: null, tabGroup: null, owner: null, takesNewOwner: false });
  });

  it("gives a terminal with no folder, shell, group or owner that takes a new owner, for the toggle", () => {
    expect(TerminalNewArguments.forNewOwner()).toMatchObject({ folder: null, shellId: null, tabGroup: null, owner: null, takesNewOwner: true });
  });

  it("reads the command's arguments, and none from null or an empty object", () => {
    expect(TerminalNewArguments.fromJson({ folder: "/work", shellId: "zsh", tabGroup: "g2", owner: "example.chat/1" }))
      .toMatchObject({ folder: "/work", shellId: "zsh", tabGroup: "g2", owner: "example.chat/1", takesNewOwner: false });
    expect(TerminalNewArguments.fromJson({ folder: null, takesNewOwner: true }))
      .toMatchObject({ folder: null, shellId: null, tabGroup: null, owner: null, takesNewOwner: true });
    expect(TerminalNewArguments.fromJson(null)).toMatchObject({ folder: null, shellId: null, tabGroup: null, owner: null, takesNewOwner: false });
    expect(TerminalNewArguments.fromJson({})).toMatchObject({ folder: null, shellId: null, tabGroup: null, owner: null, takesNewOwner: false });
  });

  it("opens after the terminal document whose tab row asked, and ignores another document's or a view's tab row", () => {
    expect([
      ArgumentsRead.afterOf({ tabGroup: "g1", takesNewOwner: true, document: "terminal.document", instance: "s1" }),
      ArgumentsRead.afterOf({ tabGroup: "g1", document: "notes.note", instance: "n".repeat(500) }),
      ArgumentsRead.afterOf({ tabGroup: "g1" }),
      ArgumentsRead.afterOf({ document: null, instance: null }),
      new TerminalNewArguments(null, null, null, null, false, "s2").after,
      new TerminalNewArguments(null, null).after
    ]).toEqual(["s1", null, null, null, "s2", null]);
    expect(() => new TerminalNewArguments(null, null, null, null, false, " ")).toThrow(ArgumentException);
  });

  it("is plain only with no folder, shell, group, owner or new owner", () => {
    expect([new TerminalNewArguments(null, null), new TerminalNewArguments("/work", null), new TerminalNewArguments(null, "bash"),
      new TerminalNewArguments(null, null, "g1"), new TerminalNewArguments(null, null, null, "example.chat/42"), TerminalNewArguments.forNewOwner()]
      .map(t => t.isPlain))
      .toEqual([true, false, false, false, false, false]);
  });

  it("refuses a folder that isn't absolute, a blank shell, group or owner, and an owner with a new owner", () => {
    const refusals: readonly (() => TerminalNewArguments)[] = [
      () => new TerminalNewArguments("work", null),
      () => new TerminalNewArguments(" ", null),
      () => new TerminalNewArguments(null, " "),
      () => new TerminalNewArguments(null, null, String.empty),
      () => new TerminalNewArguments(null, null, null, " "),
      () => new TerminalNewArguments(null, null, null, "o".repeat(257)),
      () => new TerminalNewArguments(null, null, null, "example.chat/1", true)
    ];

    expect(refusals.map(t => {
      try {
        t();
        return null;
      } catch (error) {
        return error instanceof ArgumentException ? [error.parameterName, error.message] : error;
      }
    }))
      .toEqual([
        ["folder", "The value must be an absolute path. (Parameter 'folder')"],
        ["folder", "The value must not be blank. (Parameter 'folder')"],
        ["shellId", "The value must not be blank. (Parameter 'shellId')"],
        ["tabGroup", "The value must not be blank. (Parameter 'tabGroup')"],
        ["owner", "The value must not be blank. (Parameter 'owner')"],
        ["owner", "The value must have at most 256 characters. (Parameter 'owner')"],
        ["takesNewOwner", "The value can't come with an owner. (Parameter 'takesNewOwner')"]
      ]);
  });

  it("names the field it cannot read, and an unknown one", () => {
    const paths: readonly unknown[] = [{ cwd: "/work" }, { folder: 3 }, { shellId: "s".repeat(201) }, { takesNewOwner: "yes" }, "/work"].map(t => {
      try {
        TerminalNewArguments.fromJson(t);
        return null;
      } catch (error) {
        return error instanceof JsonException ? error.path : error;
      }
    });

    expect(paths).toEqual(["$.cwd", "$.folder", "$.shellId", "$.takesNewOwner", "$"]);
  });
});
