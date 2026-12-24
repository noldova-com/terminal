/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { describe, expect, it } from "vitest";

import { CommandPromptTokens } from "../../../src/app/services/command-prompt-tokens.ts";

class TokenText {
  public static of(text: string): readonly string[] {
    return CommandPromptTokens.read(text).map(t => `${t.kind}:${text.slice(t.start, t.end)}`);
  }
}

describe("CommandPromptTokens", () => {
  it("colors the command's name, its options, quoted strings, paths and variables, and leaves a plain argument", () => {
    expect(TokenText.of("copy /y \"my file\" .\\src D:\\out %USERPROFILE%\\a --all b"))
      .toEqual(["Command:copy", "Option:/y", "String:\"my file\"", "Path:.\\src", "Path:D:\\out", "Variable:%USERPROFILE%", "Path:\\a", "Option:--all"]);
    expect(TokenText.of("echo \"in %PATH:~0,3% it\" %1 100%"))
      .toEqual(["Command:echo", "String:\"in ", "Variable:%PATH:~0,3%", "String: it\"", "Variable:%1"]);
  });

  it("starts a command after each pipe, list and bracket, and colors redirections with their stream numbers", () => {
    expect(TokenText.of("dir | find \"a\" && (cls & ver) >out.txt 2>&1")).toEqual(["Command:dir", "Operator:|", "Command:find", "String:\"a\"", "Operator:&&",
      "Operator:(", "Command:cls", "Operator:&", "Command:ver", "Operator:)", "Operator:>", "Operator:2>&1"]);
    expect(TokenText.of(">C:\\out dir")).toEqual(["Operator:>", "Path:C:\\out", "Command:dir"]);
  });

  it("reads the words of if and for, whose list runs no command, and the command after do and else", () => {
    expect(TokenText.of("if not exist a (md a) else rd a")).toEqual(["Keyword:if", "Keyword:not", "Keyword:exist", "Operator:(", "Command:md", "Operator:)", "Keyword:else", "Command:rd"]);
    expect(TokenText.of("for %i in (a b) do echo %i"))
      .toEqual(["Keyword:for", "Variable:%i", "Keyword:in", "Operator:(", "Operator:)", "Keyword:do", "Command:echo", "Variable:%i"]);
  });

  it("colors a remark to the line's end, reads an escaped character as part of its word, and an open quote as a string", () => {
    expect(TokenText.of("cls & rem a | b")).toEqual(["Command:cls", "Operator:&", "Comment:rem a | b"]);
    expect(TokenText.of(":: note")).toEqual(["Comment::: note"]);
    expect(TokenText.of("echo a^&b \"open & x")).toEqual(["Command:echo", "String:\"open & x"]);
    expect(TokenText.of("remove^")).toEqual(["Command:remove^"]);
    expect(TokenText.of("  ")).toEqual([]);
  });
});
