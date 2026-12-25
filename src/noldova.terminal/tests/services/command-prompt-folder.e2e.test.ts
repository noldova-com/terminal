/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { TerminalRunOutcome } from "@noldova/terminal.protocol";
import { afterEach, beforeEach, describe, it } from "vitest";

import { RealCommandPrompt } from "../fixtures/real-command-prompt.fixture.ts";
import { SupervisedTerminals } from "../fixtures/supervised-terminals.fixture.ts";

describe.skipIf(process.platform !== "win32")("a real Command Prompt's folder", () => {
  let folder: string = String.empty;
  let other: string = String.empty;
  let terminals: SupervisedTerminals;
  let prompt: RealCommandPrompt | undefined;

  beforeEach(async () => {
    folder = await realpath(await mkdtemp(path.join(tmpdir(), "terminal-command-folder-")));
    other = path.join(folder, "other");
    await mkdir(other);
    terminals = await SupervisedTerminals.createAsync();
  });

  afterEach(async () => {
    await prompt?.endAsync();
    prompt = undefined;
    await terminals.endAsync();
    await rm(folder, { recursive: true, force: true });
  });

  it("is told after each command that changes it, in a nested Command Prompt and with a prompt of the person's own too", async () => {
    prompt = await RealCommandPrompt.openAsync(terminals, folder);
    await prompt.waitForFolderAsync(folder);
    await prompt.enterAsync("cd other", `${other}>`);
    await prompt.waitForFolderAsync(other);
    await prompt.enterAsync("pushd ..", `${folder}>`);
    await prompt.waitForFolderAsync(folder);
    await prompt.enterAsync("popd", `${other}>`);
    await prompt.waitForFolderAsync(other);
    await prompt.enterAsync("cmd /k", `${other}>`);
    await prompt.enterAsync("cd ..", `${folder}>`);
    await prompt.waitForFolderAsync(folder);
    await prompt.enterAsync("prompt $$ ", "$ ");
    await prompt.enterAsync("cd other", "$ ");
    await prompt.waitForFolderAsync(other);

    assert.deepEqual(prompt.reported, [folder, other, folder, other, folder, other]);
  });

  it("changes to folders with names Command Prompt could read otherwise, from its first prompt on, past an empty Enter and a macro named cd", async () => {
    const names: readonly string[] = ["a^b", "a^^b", "a & b", "a (b)", "a=b,c;d", "it's", "übung"];
    for (const name of names)
      await mkdir(path.join(folder, name));
    prompt = await RealCommandPrompt.openAsync(terminals, folder);
    await prompt.waitForFolderAsync(folder);

    const reached: (string | null)[] = [await prompt.moveAsync(other)];
    await prompt.enterAsync("", `${other}>`);
    for (const name of names)
      reached.push(await prompt.moveAsync(path.join(folder, name)));
    await prompt.enterAsync("doskey cd=echo macro $*", ">");
    await prompt.waitForPromptAsync();
    reached.push(await prompt.moveAsync(`${folder.replaceAll("\\", "/")}/gone/../other/`));

    assert.deepEqual(reached, [other, ...names.map(t => path.join(folder, t)), other]);
  });

  it("changes folder after the first line, whose title is the first Command Prompt sends", async () => {
    prompt = await RealCommandPrompt.openAsync(terminals, folder);
    await prompt.waitForFolderAsync(folder);
    await prompt.enterAsync("ver", `${folder}>`);
    await prompt.waitForPromptAsync();

    assert.equal(await prompt.moveAsync(other), other);
  });

  it("types nothing while a batch file or a program asks, whatever the question looks like, and changes folder after the next line", async () => {
    await writeFile(path.join(folder, "ask.cmd"), "@set /p \"first=Name: \"\r\n@cmd /c exit\r\n@set /p \"second=%CD%>\"\r\n");
    await writeFile(path.join(folder, "own.cmd"), "@title mine\r\n@set /p \"first=%CD%>\"\r\n");
    prompt = await RealCommandPrompt.openAsync(terminals, folder);
    await prompt.waitForFolderAsync(folder);
    const refused: (string | null)[] = [];

    await prompt.enterAsync("ask", "Name: ");
    refused.push(await prompt.moveAsync(other));
    await prompt.enterAsync("one", `${folder}>`);
    refused.push(await prompt.moveAsync(other));
    await prompt.enterAsync("two", `${folder}>`);
    refused.push(await prompt.moveAsync(other));
    await prompt.enterAsync("title x", `${folder}>`);
    await prompt.enterAsync("ask", "Name: ");
    await prompt.enterAsync("one", `${folder}>`);
    refused.push(await prompt.moveAsync(other));
    await prompt.enterAsync("two", `${folder}>`);
    await prompt.enterAsync("pause", ". . .");
    refused.push(await prompt.moveAsync(other));
    await prompt.enterAsync("", `${folder}>`);
    await prompt.enterAsync("ver", `${folder}>`);
    await prompt.waitForPromptAsync();
    const reached: string | null = await prompt.moveAsync(other);
    await prompt.enterAsync("..\\own", `${other}>`);
    refused.push(await prompt.moveAsync(folder));

    assert.deepEqual([refused, reached], [refused.map(() => TerminalRunOutcome.Busy), other]);
  });

  it("types nothing in a nested Command Prompt, after text of the person's own, or for a folder it can't name safely", async () => {
    await mkdir(path.join(folder, "a%b"));
    await mkdir(path.join(folder, "a!b"));
    const opened: RealCommandPrompt = await RealCommandPrompt.openAsync(terminals, folder);
    prompt = opened;
    await prompt.waitForFolderAsync(folder);

    const unsafe: readonly (string | null)[] = await Promise.all(["a%b", "a!b", "gone", "other.", "nul"].map(t => opened.moveAsync(path.join(folder, t))));
    await prompt.enterAsync("cmd", `${folder}>`);
    const nested: string | null = await prompt.moveAsync(other);
    await prompt.enterAsync("exit", `${folder}>`);
    await prompt.enterAsync("ver", `${folder}>`);
    await prompt.waitForPromptAsync();
    prompt.press("x");
    const typed: string | null = await prompt.moveAsync(other);
    prompt.press("\b");
    const erased: string | null = await prompt.moveAsync(other);

    assert.deepEqual([unsafe, nested, typed, erased, prompt.reported],
      [[null, null, null, null, null], TerminalRunOutcome.Busy, TerminalRunOutcome.Input, TerminalRunOutcome.Input, [folder]]);
  });
});
