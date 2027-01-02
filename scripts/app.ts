/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { Writable } from "node:stream";

import "@noldova/context.core";

import { AppResources } from "./app.resources.ts";
import { AppException } from "./exceptions/app.exception.ts";
import { PackageException } from "./exceptions/package.exception.ts";
import { ProcessException } from "./exceptions/process.exception.ts";
import { Resources } from "./resources.ts";
import { AppLockfile } from "./services/app-lockfile.ts";
import { AppStartCheck } from "./services/app-start-check.ts";
import { DesktopRange } from "./services/desktop-range.ts";
import { NpmCommand } from "./services/npm-command.ts";
import { PackageLayout } from "./services/package-layout.ts";
import { ProcessRunner } from "./services/process-runner.ts";
import { TemporaryFolder } from "./services/temporary-folder.ts";

export class App {
  private readonly root: string;
  private readonly folder: string;
  private readonly npm: NpmCommand;
  private readonly runner: ProcessRunner;
  private readonly environment: NodeJS.ProcessEnv;
  private readonly output: Writable;

  public constructor(root: string, runner: ProcessRunner, environment: NodeJS.ProcessEnv, output: Writable) {
    this.root = root;
    this.folder = path.join(root, AppResources.folder);
    this.npm = new NpmCommand(runner, environment);
    this.runner = runner;
    this.environment = environment;
    this.output = output;
  }

  public async runAsync(appArguments: readonly string[]): Promise<number> {
    const [command, ...rest] = appArguments;
    try {
      if (command === AppResources.installCommand && rest.length === 0)
        return await this.installAsync();
      if (command === AppResources.lockCommand && rest.length === 0)
        return await this.lockAsync();
      if (command === AppResources.rangeCommand && rest.length === 0)
        return await this.followRangeAsync();
      if (command === AppResources.buildCommand && rest.length === 0)
        return await this.runNpmAsync(AppResources.appBuildArguments);
      if (command === AppResources.packageCommand && rest.length === 0)
        return await this.runNpmAsync(AppResources.appPackageArguments);
      if (command === AppResources.packageSmokeCommand && rest.length === 0)
        return await this.runNpmAsync(AppResources.appPackageSmokeArguments);
      if (command === AppResources.startCheckCommand && rest.length === 0)
        return await new AppStartCheck(this.folder, this.requireNpm(), this.runner, this.environment, this.output).runAsync();
      if (command === AppResources.startCommand) {
        const installed = await this.installAsync();
        if (installed !== 0)
          return installed;
        const built = await this.runNpmAsync(AppResources.appBuildArguments);
        if (built !== 0)
          return built;
        return await this.runNpmAsync([...AppResources.appStartArguments, ...rest]);
      }
      this.output.write(AppResources.usage);
      return AppResources.usageExitCode;
    }
    catch (error) {
      if (!(error instanceof PackageException || error instanceof ProcessException))
        throw error;
      this.output.write(`${error.message}${Resources.lineFeed}`);
      return 1;
    }
  }

  private async followRangeAsync(): Promise<number> {
    const range = await new DesktopRange(this.root).followAsync();
    if (!Object.isNull(range))
      this.output.write(AppResources.formatRangeMoved(range));
    return 0;
  }

  private async installAsync(): Promise<number> {
    if (!existsSync(path.join(this.folder, AppResources.lockfileName)))
      throw new AppException(AppResources.formatLockfileMissing(App.name(AppResources.lockfileName)));
    await this.requireCurrentArchivesAsync();
    const archives = await this.listArchivesAsync();
    const misplaced = await (await this.readLockfileAsync()).findMisplacedAsync(path.join(this.folder, AppResources.lockfileName));
    if (misplaced.length > 0)
      throw new AppException(AppResources.formatMisplaced(App.name(AppResources.lockfileName), misplaced));
    this.output.write(AppResources.formatInstalling(archives.size));
    const result = await this.npm.runAsync(AppResources.installArguments, this.folder);
    if (!result.isSuccessful)
      throw new AppException(AppResources.formatNpmFailed(AppResources.installArguments, App.name(""), result.exitCode, result.errorOutput));
    await this.requireLockedAsync();
    return this.runNpmAsync(AppResources.windowInstallArguments);
  }

  private async requireCurrentArchivesAsync(): Promise<void> {
    const exitCode = await this.runner.runAsync(process.execPath, [path.join(this.root, AppResources.archiveAgeCheck)], this.root, this.environment);
    if (exitCode !== 0)
      throw new AppException(AppResources.formatArchivesStale(exitCode));
  }

  private async requireLockedAsync(): Promise<void> {
    const installed = path.join(this.folder, AppResources.installedLockfile);
    if (!existsSync(installed))
      throw new AppException(AppResources.formatInstalledLockfileMissing(App.name(AppResources.installedLockfile), App.name(AppResources.lockfileName)));
    const unlocked = await (await this.readLockfileAsync()).findUnlockedAsync(path.join(this.folder, AppResources.lockfileName), installed);
    if (unlocked.length > 0)
      throw new AppException(AppResources.formatUnlocked(App.name(AppResources.lockfileName), unlocked, AppResources.listedUnlocked));
  }

  private async lockAsync(): Promise<number> {
    await this.requireCurrentArchivesAsync();
    const archives = await this.listArchivesAsync();
    const folders = new TemporaryFolder();
    const work = await folders.createAsync(process.platform, AppResources.lockFolderPrefix);
    try {
      const windowManifest = path.join(...AppResources.windowAppFolder, AppResources.manifestName);
      for (const file of [AppResources.manifestName, AppResources.configurationName, AppResources.lockfileName, windowManifest])
        if (existsSync(path.join(this.folder, file))) {
          await mkdir(path.dirname(path.join(work, file)), { recursive: true });
          await copyFile(path.join(this.folder, file), path.join(work, file));
        }
      const npmArguments = [...AppResources.lockArguments, ...[...archives.values()].map(t => path.join(this.root, Resources.archivesFolder, t))];
      const result = await this.npm.runAsync(npmArguments, work);
      if (!result.isSuccessful)
        throw new AppException(AppResources.formatNpmFailed(npmArguments, AppResources.copyOfFolder, result.exitCode, result.errorOutput));
      await (await this.readLockfileAsync()).writeAsync(path.join(work, AppResources.lockfileName), path.join(this.folder, AppResources.manifestName),
        path.join(this.folder, AppResources.lockfileName));
    }
    finally {
      await folders.removeAsync(work);
    }
    this.output.write(AppResources.formatLocked(App.name(AppResources.lockfileName), archives.size));
    return 0;
  }

  private async readLockfileAsync(): Promise<AppLockfile> {
    return new AppLockfile(await this.listArchivesAsync(), await this.readVersionAsync(), AppResources.archivesSpecStart);
  }

  private async runNpmAsync(npmArguments: readonly string[]): Promise<number> {
    return this.runner.runAsync(process.execPath, [this.requireNpm(), ...npmArguments], this.folder, this.environment);
  }

  private requireNpm(): string {
    const npm = this.environment[Resources.npmPathVariable];
    if (Object.isUndefined(npm) || npm.length === 0)
      throw new AppException(AppResources.runThroughNpm);
    return npm;
  }

  private async readVersionAsync(): Promise<string> {
    return String(App.readField(JSON.parse(await readFile(path.join(this.root, Resources.versionFile), Resources.textEncoding)), Resources.versionField));
  }

  /** The archive each of this checkout's packages is built into, by the package's name. */
  private async listArchivesAsync(): Promise<ReadonlyMap<string, string>> {
    const version = await this.readVersionAsync();
    const manifest: unknown = JSON.parse(await readFile(path.join(this.folder, AppResources.manifestName), Resources.textEncoding));
    const pin = App.readField(App.readField(manifest, AppResources.dependenciesField), AppResources.modulePackage);
    if (pin !== version)
      throw new AppException(AppResources.formatPinDiffers(AppResources.modulePackage, String(pin), version));
    return new Map((await new PackageLayout(this.root).readPackagesAsync()).map(t => [t.name, Resources.formatArchiveName(t.name, version)]));
  }

  private static name(file: string): string {
    return `${AppResources.folder}/${file}`;
  }

  private static readField(value: unknown, field: string): unknown {
    return Object.isObject(value) && !Array.isArray(value) ? new Map<string, unknown>(Object.entries(value)).get(field) : undefined;
  }
}

if (import.meta.main)
  process.exitCode = await new App(process.cwd(), new ProcessRunner(), process.env, process.stdout).runAsync(process.argv.slice(2));
