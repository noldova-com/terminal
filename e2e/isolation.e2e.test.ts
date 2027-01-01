/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { ProcessIdentity } from "@noldova/context.processes";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { ICommandRunner } from "../src/noldova.terminal/src/interfaces/i-command-runner.ts";
import { KeptVariables } from "./fixtures/kept-variables.fixture.ts";
import { OwnHome } from "./fixtures/own-home.fixture.ts";
import { PowerShellCheck } from "./fixtures/power-shell-check.fixture.ts";
import { Probe } from "./fixtures/probe.fixture.ts";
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
    const hasFish: boolean = Probe.run("whether fish is there", "fish", ["--version"]).status === 0;
    const personal: Record<string, string> = { ...person.environment };
    await TerminalApp.useAsync(async app => {
      // The person can have a name for fish's history, and an empty one for none.
      for (const [word, session] of [["typed-in-a-test", "work"], ["typed-in-a-test-again", String.empty]] as const) {
        personal["fish_history"] = session;
        await app.startAsync();
        await app.runAsync(`echo ${word}`);
        if (hasFish) {
          // Fish takes the variables the app gave its terminal, whichever shell started it, and has written its history once it ends.
          // The terminal's old text comes back, so the last line has a word of its own to wait for.
          for (const line of ["fish", `echo ${word}-fish`, `exit # ${word}`])
            await app.runAsync(line);
          await expect.poll(async () => await readFile(app.home.fishHistory, "utf8").catch(() => String.empty), { timeout: 40_000 }).toContain(`${word}-fish`);
        }
        await app.quitAsync([]);
      }
    }, personal);

    expect(existsSync(mark)).toBe(false);
    expect(await Promise.all(person.histories.map(async t => await readFile(t, "utf8")))).toEqual(person.histories.map(() => "kept\n"));
  });

  it.runIf(process.platform === "win32")("starts only where each PowerShell the app would find, on the search path or not, keeps to the test's home and says so", async () => {
    const home: OwnHome = await OwnHome.createAsync(path.join(folder, "home"));
    const installed: string = path.join(folder, "programs", "PowerShell", "7", "pwsh.exe");
    await mkdir(path.dirname(installed), { recursive: true });
    // A program that is there but doesn't answer as PowerShell does.
    await copyFile(process.execPath, installed);
    const environment: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([t]) => !["PATH", "PROGRAMFILES"].includes(t.toUpperCase())));

    const found: readonly string[] = await PowerShellCheck.requireAsync(home, environment);

    expect(found.map(t => path.basename(t).toLowerCase())).toEqual(["powershell.exe"]);
    await expect(PowerShellCheck.requireAsync(home, { ...environment, ProgramFiles: path.join(folder, "programs") }))
      .rejects.toThrow(`since ${installed} doesn't say where`);
  });

  it.runIf(process.platform === "win32").each(["machine", "user"])("doesn't start where Windows keeps a folder of the person for the %s, which each shell would get", async scope => {
    const home: OwnHome = await OwnHome.createAsync(path.join(folder, "home"));
    const kept: string = path.join(folder, "kept");
    const keep = (name: string): ICommandRunner => new KeptVariables(scope === "machine" ? { [name]: kept } : {}, scope === "user" ? { [name]: kept } : {});

    for (const name of ["UserProfile", "AppData", "LocalAppData"])
      await expect(PowerShellCheck.requireAsync(home, process.env, keep(name))).rejects.toThrow(`leads each shell out of the test's home: ${kept}`);
    expect(await PowerShellCheck.requireAsync(home, process.env, keep("SomethingElse"))).not.toHaveLength(0);
  });

  it.runIf(process.platform === "win32")("closes its folder to others before it exports a variable there, and exports none when it can't", async () => {
    const home: OwnHome = await OwnHome.createAsync(path.join(folder, "home"));
    const kept: KeptVariables = new KeptVariables({}, {});
    const open: KeptVariables = new KeptVariables({}, {}, true);

    await PowerShellCheck.requireAsync(home, process.env, kept);
    await expect(PowerShellCheck.requireAsync(home, process.env, open)).rejects.toThrow("the variables Windows keeps weren't read");

    expect([kept.calls, open.calls]).toEqual([["icacls.exe", "reg.exe export", "reg.exe export"], ["icacls.exe"]]);
    // Windows calls whoever owns the folder by this name.
    expect(kept.readers).toEqual([["S-1-3-4"], ["S-1-3-4"]]);
    expect((await readdir(path.join(home.folder, "AppData", "Local", "Temp"))).filter(t => t.startsWith("noldova-terminal-environment-"))).toHaveLength(1);
  });

  it.runIf(process.platform === "win32")("takes a person without variables of their own as one with none, and doesn't start when the computer's can't be read", async () => {
    const home: OwnHome = await OwnHome.createAsync(path.join(folder, "home"));
    const gone: KeptVariables = new KeptVariables({}, "no program");

    expect(await PowerShellCheck.requireAsync(home, process.env, new KeptVariables({}, null))).not.toHaveLength(0);
    await expect(PowerShellCheck.requireAsync(home, process.env, new KeptVariables(null, {}))).rejects.toThrow("the variables Windows keeps weren't read");
    await expect(PowerShellCheck.requireAsync(home, process.env, gone)).rejects.toThrow("the variables Windows keeps weren't read");
    // A program that didn't run says nothing of the key, so nothing asks whether it is there.
    expect(gone.calls).toEqual(["icacls.exe", "reg.exe export", "reg.exe export"]);
  });

  it("stops a program that stays open when it is asked something, and says which", async () => {
    let message: string = String.empty;
    try {
      Probe.run("nothing", process.execPath, ["--eval", "setInterval(() => undefined, 1_000)"], {}, 500);
    }
    catch (error) {
      message = String(error);
    }

    const processId: string | undefined = /^Error: The tests asked nothing, and (?<program>.+) was still open after 0\.5 seconds, so its process (?<id>\d+) was stopped\.$/u
      .exec(message)?.groups?.["id"];
    expect(processId, message).toBeDefined();
    expect(await findRunningAsync([Number(processId)])).toEqual([]);
  });

  it("leaves no process and no folder of an app that hangs", async () => {
    let processes: readonly number[] = [];
    const app: TerminalApp = await TerminalApp.useAsync(async t => {
      await t.startAsync();
      processes = await t.readProcessIdsAsync();
      t.hang();

      await expect(t.disposeAsync(3_000)).rejects.toThrow("The app didn't end after it was quit.");
      await expectNothingLeftAsync(t, processes);
    });

    expect(processes).toHaveLength(2);
    await expectNothingLeftAsync(app, processes);
  });

  it("leaves no process and no folder of an app whose window it never saw", async () => {
    let processes: readonly number[] = [];
    const app: TerminalApp = await TerminalApp.useAsync(async t => {
      await t.launchAsync();
      processes = await t.readProcessIdsAsync();
    });

    expect(processes.length).toBeGreaterThan(0);
    await expectNothingLeftAsync(app, processes);
  });

  it("leaves no process and no folder when a step of the test fails right after the app was launched", async () => {
    let processes: readonly number[] = [];
    const launched: TerminalApp[] = [];

    await expect(TerminalApp.useAsync(async t => {
      launched.push(t);
      await t.launchAsync();
      processes = await t.readProcessIdsAsync();
      throw new Error("No prompt came.");
    })).rejects.toThrow("No prompt came.");

    expect(processes.length).toBeGreaterThan(0);
    expect(launched).toHaveLength(1);
    for (const app of launched)
      await expectNothingLeftAsync(app, processes);
  });

  async function expectNothingLeftAsync(app: TerminalApp, processes: readonly number[]): Promise<void> {
    expect(await findRunningAsync(processes)).toEqual([]);
    expect(existsSync(app.baseFolder)).toBe(false);
  }

  async function findRunningAsync(processes: readonly number[]): Promise<readonly number[]> {
    const running: readonly (ProcessIdentity | undefined)[] = await Promise.all(processes.map(async t => await ProcessIdentity.readAsync(t)));
    return running.filter(t => !Object.isUndefined(t)).map(t => t.processId);
  }
});
