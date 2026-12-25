/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import path from "node:path";

import { CommandExitedException } from "../exceptions/command-exited.exception.ts";
import type { ICommandRunner } from "../interfaces/i-command-runner.ts";
import type { IDriveReader } from "../interfaces/i-drive-reader.ts";
import type { IFileSystemReader } from "../interfaces/i-file-system-reader.ts";
import { Resources } from "../resources.ts";
import { LocalFileReader } from "./local-file-reader.ts";

export class CommandPromptFolders {
  private readonly fileSystem: IFileSystemReader;
  private readonly local: LocalFileReader;
  private readonly runner: ICommandRunner;
  private readonly systemRoot: string | undefined;

  public constructor(fileSystem: IFileSystemReader, drives: IDriveReader, runner: ICommandRunner, systemRoot: string | undefined) {
    this.fileSystem = fileSystem;
    this.local = new LocalFileReader(fileSystem, drives);
    this.runner = runner;
    this.systemRoot = systemRoot;
  }

  public readLocalOrNullAsync(folder: string): Promise<string | null> {
    return this.local.readRealPathOrNullAsync(folder);
  }

  public async findOrNullAsync(asked: string): Promise<string | null> {
    const folder: string = CommandPromptFolders.trimEnd(path.win32.normalize(asked));
    if (Resources.commandPromptExpanded.test(folder))
      return null;
    const real: string | null = await this.local.readRealPathOrNullAsync(folder);
    return !Object.isNull(real) && await this.fileSystem.isFolderAsync(real) ? folder : null;
  }

  public async hasAutoRunAsync(): Promise<boolean> {
    const systemRoot: string | undefined = this.systemRoot;
    if (Object.isUndefined(systemRoot) || systemRoot.length === 0)
      return true;
    const reg: string = path.win32.join(systemRoot, ...Resources.regPath);
    try {
      const answers: readonly boolean[] = await Promise.all(Resources.registryHives.map(t => this.hasAutoRunInAsync(reg, `${t}${Resources.softwareKey}`)));
      return answers.includes(true);
    }
    catch {
      return true;
    }
  }

  public static isSame(first: string, second: string): boolean {
    return CommandPromptFolders.trimEnd(first).toLowerCase() === CommandPromptFolders.trimEnd(second).toLowerCase();
  }

  private async hasAutoRunInAsync(reg: string, parent: string): Promise<boolean> {
    try {
      return Resources.autoRunValue.test(await this.queryAsync(reg, `${parent}${Resources.commandProcessorKey}`));
    }
    catch (error: unknown) {
      if (!(error instanceof CommandExitedException))
        throw error;
      return Resources.commandProcessorLine.test(await this.queryAsync(reg, parent));
    }
  }

  private queryAsync(reg: string, key: string): Promise<string> {
    return this.runner.runAsync(reg, [Resources.regQueryArgument, key], Resources.environmentReadMilliseconds);
  }

  private static trimEnd(folder: string): string {
    return folder.length > path.win32.parse(folder).root.length ? folder.replace(Resources.trailingFolderSeparators, String.empty) : folder;
  }
}
