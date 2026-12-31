/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";

import "@noldova/context.core";
import { ProcessIdentity } from "@noldova/context.processes";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AppStartCheck } from "../services/app-start-check.ts";
import { ProcessRunner } from "../services/process-runner.ts";

class SampleApp {
  private readonly folder: string;
  private written: string = String.empty;

  private constructor(folder: string) {
    this.folder = folder;
  }

  public static async createAsync(): Promise<SampleApp> {
    const app: SampleApp = new SampleApp(await mkdtemp(path.join(tmpdir(), "app-start-check-")));
    const tool: string = path.join(app.folder, "node_modules", "@noldova", "desktop.build", "services");
    await mkdir(tool, { recursive: true });
    await writeFile(path.join(app.folder, "package.json"), JSON.stringify({ type: "module" }));
    // The check runs the tool by its name, which ends in .js, so that one only loads the fixture.
    await writeFile(path.join(app.folder, "node_modules", "@noldova", "desktop.build", "package.json"), JSON.stringify({ type: "module" }));
    await copyFile(path.join(import.meta.dirname, "fixtures", "sample-app-tool.ts"), path.join(app.folder, "tool.ts"));
    await writeFile(path.join(tool, "build-command-line.js"), "import \"../../../../tool.ts\";\n");
    return app;
  }

  public async checkAsync(mode: string): Promise<number> {
    await writeFile(path.join(this.folder, "mode.txt"), mode);
    const output: Writable = new Writable({
      write: (chunk: Buffer, _encoding, done) => {
        this.written += chunk.toString();
        done();
      }
    });
    return new AppStartCheck(this.folder, path.join(import.meta.dirname, "fixtures", "sample-app.ts"), new ProcessRunner(), process.env, output).runAsync();
  }

  public get output(): string {
    return this.written;
  }

  /** Whether the app still runs, and whether its data folder is still there. */
  public async readLeftAsync(): Promise<readonly boolean[]> {
    const processId: number = Number(await readFile(path.join(this.folder, "app.txt"), "utf8"));
    return [!Object.isUndefined(await ProcessIdentity.readAsync(processId)), existsSync(await readFile(path.join(this.folder, "data.txt"), "utf8"))];
  }

  public async disposeAsync(): Promise<void> {
    await rm(this.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

describe("AppStartCheck", () => {
  let app: SampleApp;

  beforeEach(async () => {
    app = await SampleApp.createAsync();
  });

  afterEach(async () => {
    await app.disposeAsync();
  });

  it("passes for an app that starts, opens a tab and quits, and leaves nothing of it", async () => {
    expect(await app.checkAsync("quits")).toBe(0);

    expect(app.output).toContain("its window shows \"Sample\", and 1 terminal opened a tab");
    expect(await app.readLeftAsync()).toEqual([false, false]);
  });

  it.each([
    ["refuses", "refuses to quit and goes on", "Quitting the app ended with exit code 4: It has work."],
    ["fails", "ends with a failure after it was quit", "The app ended with exit code 5 after it was quit."],
    ["exits", "exits by itself before it opened a tab", "The app exited by itself"]
  ])("fails for an app that %s: it %s, and leaves nothing of it", async (mode, _what, message) => {
    await expect(app.checkAsync(mode)).rejects.toThrow(message);

    expect(app.output).toBe(String.empty);
    expect(await app.readLeftAsync()).toEqual([false, false]);
  });
});
