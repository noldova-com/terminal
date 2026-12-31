/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { ProcessIdentity } from "@noldova/context.processes";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { OwnHome } from "./fixtures/own-home.fixture.ts";
import { TerminalApp } from "./fixtures/terminal-app.fixture.ts";

describe("A test of the app", () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(path.join(tmpdir(), "person-"));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  });

  it("runs no profile of the person who runs it, and leaves the person's history as it is, over a restart too", async () => {
    const person: OwnHome = await OwnHome.createAsync(path.join(folder, "home"));
    const mark: string = path.join(folder, "profile-ran");
    for (const [files, text] of [[person.profiles, `echo ran > "${mark}"\n`], [person.histories, "kept\n"]] as const)
      for (const file of files) {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, text);
      }
    const app: TerminalApp = await TerminalApp.createAsync(person.environment);
    try {
      await app.startAsync();
      await app.runAsync("echo typed-in-a-test");
      await app.quitAsync([]);
      await app.startAsync();
      await app.runAsync("echo typed-in-a-test-again");
    }
    finally {
      await app.disposeAsync();
    }

    expect(existsSync(mark)).toBe(false);
    expect(await Promise.all(person.histories.map(async t => await readFile(t, "utf8")))).toEqual(person.histories.map(() => "kept\n"));
  });

  it("leaves no process and no folder of an app that hangs", async () => {
    const app: TerminalApp = await TerminalApp.createAsync();
    await app.startAsync();
    const processes: readonly number[] = await app.readProcessIdsAsync();
    app.hang();

    await expect(app.disposeAsync(3_000)).rejects.toThrow("The app didn't end after it was quit.");

    expect(processes).toHaveLength(2);
    expect(await findRunningAsync(processes)).toEqual([]);
    expect(existsSync(app.baseFolder)).toBe(false);
  });

  it("leaves no process and no folder of an app whose window it never saw", async () => {
    const app: TerminalApp = await TerminalApp.createAsync();
    await app.launchAsync();
    const processes: readonly number[] = await app.readProcessIdsAsync();

    await app.disposeAsync();

    expect(processes.length).toBeGreaterThan(0);
    expect(await findRunningAsync(processes)).toEqual([]);
    expect(existsSync(app.baseFolder)).toBe(false);
  });

  async function findRunningAsync(processes: readonly number[]): Promise<readonly number[]> {
    const running: readonly (ProcessIdentity | undefined)[] = await Promise.all(processes.map(async t => await ProcessIdentity.readAsync(t)));
    return running.filter(t => !Object.isUndefined(t)).map(t => t.processId);
  }
});
