/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";

import "@noldova/context.core";

import { AppResources } from "../app.resources.ts";
import { AppException } from "../exceptions/app.exception.ts";
import { AppStatus } from "../models/app-status.ts";
import type { ProcessResult } from "../models/process-result.ts";
import type { StartedProgram } from "../models/started-program.ts";
import { Resources } from "../resources.ts";
import { AppProcesses } from "./app-processes.ts";
import type { ProcessRunner } from "./process-runner.ts";
import { TemporaryFolder } from "./temporary-folder.ts";

export class AppStartCheck {
  private readonly folder: string;
  private readonly npm: string;
  private readonly runner: ProcessRunner;
  private readonly environment: NodeJS.ProcessEnv;
  private readonly output: Writable;
  private readonly folders: TemporaryFolder = new TemporaryFolder();

  public constructor(folder: string, npm: string, runner: ProcessRunner, environment: NodeJS.ProcessEnv, output: Writable) {
    this.folder = folder;
    this.npm = npm;
    this.runner = runner;
    this.environment = environment;
    this.output = output;
  }

  public async runAsync(): Promise<number> {
    const data: string = await this.folders.createAsync(process.platform, AppResources.startDataPrefix);
    const device: string = await this.folders.createAsync(process.platform, AppResources.startDevicePrefix);
    const app: StartedProgram = this.runner.start(process.execPath,
      [this.npm, ...AppResources.appStartArguments, AppResources.formatDataArgument(data), AppResources.formatDeviceArgument(device)], this.folder, this.environment);
    try {
      const status: AppStatus = await this.waitForStartAsync(app, data, device);
      const tabs: number = await this.waitForTabsAsync(app, data);
      await this.quitAsync(app, data, device);
      this.output.write(`${AppResources.formatStarted(status.windowTitle ?? AppResources.untitled, tabs)}${Resources.lineFeed}`);
      return 0;
    }
    finally {
      try {
        await AppProcesses.endAsync(app.processId, AppStartCheck.usedFolder(data));
      }
      finally {
        for (const folder of [data, AppResources.formatElevatedFolder(data), device])
          await this.folders.removeAsync(folder);
      }
    }
  }

  private async waitForStartAsync(app: StartedProgram, data: string, device: string): Promise<AppStatus> {
    const deadline: number = Date.now() + AppResources.startLimit;
    let last: AppStatus | null = null;
    while (Date.now() < deadline && !app.hasEnded) {
      const answer: ProcessResult = await this.runToolAsync([...AppResources.statusArguments, ...AppResources.foldersArguments(AppStartCheck.usedFolder(data), device)]);
      last = AppStatus.read(answer.output, AppResources.moduleId);
      if (last?.hasFailed === true)
        throw new AppException(AppResources.formatModuleNotActive(last.moduleState ?? String.empty));
      if (last?.isStarted === true)
        return last;
      await delay(AppResources.pollMilliseconds);
    }
    throw new AppException(app.hasEnded ? AppResources.appExited : AppResources.formatNotStarted(last?.moduleState ?? null, last?.isPainted ?? false));
  }

  private async waitForTabsAsync(app: StartedProgram, data: string): Promise<number> {
    const file: string = path.join(AppStartCheck.usedFolder(data), ...AppResources.terminalDatabase);
    const deadline: number = Date.now() + AppResources.tabLimit;
    while (Date.now() < deadline && !app.hasEnded) {
      const tabs: number = existsSync(file) ? AppStartCheck.countTabs(file) : 0;
      if (tabs > 0)
        return tabs;
      await delay(AppResources.pollMilliseconds);
    }
    throw new AppException(app.hasEnded ? AppResources.appExitedEarly : AppResources.noTab);
  }

  /** Quits the app as a person does. One that refuses, doesn't end or ends with a failure fails the check. */
  private async quitAsync(app: StartedProgram, data: string, device: string): Promise<void> {
    if (app.hasEnded)
      throw new AppException(AppResources.appExitedEarly);
    const result: ProcessResult = await this.runToolAsync([...AppResources.quitArguments, ...AppResources.foldersArguments(AppStartCheck.usedFolder(data), device)]);
    if (result.exitCode !== 0)
      throw new AppException(AppResources.formatQuitFailed(result.exitCode, result.output.trim()));
    const exitCode: number | null = await app.waitAsync(AppResources.endLimit);
    if (exitCode !== 0)
      throw new AppException(Object.isNull(exitCode) ? AppResources.notEnded : AppResources.formatEndedWith(exitCode));
  }

  private runToolAsync(toolArguments: readonly string[]): Promise<ProcessResult> {
    return this.runner.captureAsync(process.execPath, [path.join(this.folder, ...AppResources.buildTool), ...toolArguments], this.folder, AppResources.toolLimit,
      this.environment);
  }

  /** The folder the app keeps its data in: as administrator on Windows it has one of its own beside the person's. */
  private static usedFolder(data: string): string {
    const elevated: string = AppResources.formatElevatedFolder(data);
    return existsSync(elevated) ? elevated : data;
  }

  private static countTabs(file: string): number {
    const database: DatabaseSync = new DatabaseSync(file, { readOnly: true });
    try {
      const count: unknown = database.prepare(AppResources.tabCountQuery).get()?.[AppResources.tabCountColumn];
      return Object.isNumber(count) ? count : 0;
    }
    catch {
      return 0;
    }
    finally {
      database.close();
    }
  }
}
