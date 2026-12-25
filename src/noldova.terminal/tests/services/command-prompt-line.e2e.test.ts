/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, it } from "vitest";

import { RealCommandPrompt } from "../fixtures/real-command-prompt.fixture.ts";
import { SupervisedTerminals } from "../fixtures/supervised-terminals.fixture.ts";

describe.skipIf(process.platform !== "win32")("a real Command Prompt", () => {
  let folder: string = String.empty;
  let terminals: SupervisedTerminals;
  let prompt: RealCommandPrompt | undefined;

  beforeEach(async () => {
    folder = await realpath(await mkdtemp(path.join(tmpdir(), "terminal-command-prompt-")));
    terminals = await SupervisedTerminals.createAsync();
  });

  afterEach(async () => {
    await prompt?.endAsync();
    prompt = undefined;
    await terminals.endAsync();
    await rm(folder, { recursive: true, force: true });
  });

  it("finds its line after a change of folder and in a nested Command Prompt, and records each line entered there", async () => {
    const inner: string = path.join(folder, "my & 日本 100%");
    await mkdir(inner);
    prompt = await RealCommandPrompt.openAsync(terminals, folder);

    await prompt.runAsync(`cd "${path.basename(inner)}"`, `${inner}>`);
    await prompt.runAsync("cmd /k", `${inner}>`);
    await prompt.runAsync("cd ..", `${folder}>`);
    await prompt.runAsync("ver", `${folder}>`);

    await prompt.waitForLinesAsync([`cd "${path.basename(inner)}"`, "cmd /k", "cd ..", "ver"]);
    assert.deepEqual([prompt.columns[0], prompt.columns[2], prompt.columns[3]], [folder.length + 1, prompt.columns[1], folder.length + 1]);
  });

  it("knows no line with a prompt of the person's own, or for a prompt a running program printed", async () => {
    await writeFile(path.join(folder, "ask.cjs"), "process.stdout.write(process.cwd() + \">\"); process.stdin.once(\"data\", () => process.exit());");
    prompt = await RealCommandPrompt.openAsync(terminals, folder);
    await prompt.runAsync("ver", `${folder}>`);
    await prompt.runAsync(`"${process.execPath}" ask.cjs`, `${folder}>`);
    const known: number = prompt.columns.length;
    await prompt.runAsync("secret", `${folder}>`);
    await prompt.runAsync("prompt $$ ", "$ ");
    await prompt.runAsync("ver", "$ ");

    assert.equal(known, 2);
    assert.equal(prompt.lines.includes("secret"), false);
    assert.deepEqual([prompt.lines.at(0), prompt.lines.at(-1), prompt.columns.length], ["ver", "prompt $$", 3]);
  });

  it("takes a batch file's question that reads as the prompt for one, since Command Prompt itself asks it, and any other question for none", async () => {
    await writeFile(path.join(folder, "ask.cmd"), "@set /p \"answer=%CD%>\"\r\n@set /p \"other=Name: \"\r\n");
    prompt = await RealCommandPrompt.openAsync(terminals, folder);

    await prompt.runAsync("ask", `${folder}>`);
    await prompt.runAsync("first", "Name: ");
    await prompt.runAsync("second", `${folder}>`);
    await prompt.runAsync("ver", `${folder}>`);

    await prompt.waitForLinesAsync(["ask", "first", "ver"]);
  });

  it("lists the folder's files for Tab, never following a link to a drive that isn't this computer's, and leaves Tab alone while a program runs", async () => {
    await writeFile(path.join(folder, "a & b.txt"), "a");
    await writeFile(path.join(folder, "a 100%.txt"), "a");
    await mkdir(path.join(folder, "a sub"));
    await symlink(path.join(folder, "a sub"), path.join(folder, "a near"), "junction");
    await symlink("B:\\gone", path.join(folder, "a gone"), "junction");
    prompt = await RealCommandPrompt.openAsync(terminals, folder);

    const listed: readonly string[] | null = await prompt.completeAsync("type a");
    const programs: readonly string[] | null = await prompt.completeAsync("whoam");
    await prompt.runAsync(`"${process.execPath}" -e "console.log(6*7); process.stdin.once('data', () => process.exit())"`, "42");

    assert.deepEqual([listed, programs, await prompt.completeAsync("type a")],
      [["\"a & b.txt\"", "\"a gone", "\"a near\\", "\"a sub\\"], ["whoami"], null]);
    await prompt.runAsync("x", `${folder}>`);
  });

  it("lists a link to a share by its name, and nothing inside it, without waiting for its server", async context => {
    try {
      await symlink("\\\\192.0.2.1\\share", path.join(folder, "far"), "dir");
    }
    catch (error: unknown) {
      if (error instanceof Error && "code" in error && error.code === "EPERM")
        context.skip("Windows lets this account make no symbolic link.");
      throw error;
    }
    prompt = await RealCommandPrompt.openAsync(terminals, folder);

    assert.deepEqual([await prompt.completeAsync("type f"), await prompt.completeAsync("type far\\")], [["far"], []]);
  });
});
