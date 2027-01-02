/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class AppResources {
  public static readonly installCommand: string = "install";
  public static readonly lockCommand: string = "lock";
  public static readonly rangeCommand: string = "range";
  public static readonly buildCommand: string = "build";
  public static readonly packageCommand: string = "package";
  public static readonly packageSmokeCommand: string = "package-smoke";
  public static readonly startCommand: string = "start";
  public static readonly startCheckCommand: string = "start-check";
  public static readonly usage: string = "Usage: npm run install:app | npm run lock:app | npm run relock:app | npm run build:app | npm run package:app | npm run package:smoke | npm start [-- <argument>...] | npm run start:check\n";
  public static readonly usageExitCode: number = 2;
  public static readonly folder: string = "app";
  public static readonly manifestName: string = "package.json";
  public static readonly lockfileName: string = "package-lock.json";
  public static readonly configurationName: string = ".npmrc";
  public static readonly installedLockfile: string = "node_modules/.package-lock.json";
  public static readonly modulePackage: string = "@noldova/terminal";
  public static readonly desktopRuntimePackage: string = "@noldova/desktop.runtime";
  public static readonly desktopRangePattern: RegExp = /("noldovaDesktop"\s*:\s*")[^"]*(")/u;
  public static readonly desktopRangeMissing: string =
    "src/noldova.terminal/package.json must name @noldova/desktop.runtime in peerDependencies, and its module.json the same range as noldovaDesktop.";
  public static readonly windowAppFolder: readonly string[] = ["src", "noldova.terminal.window.app"];
  public static readonly dependenciesField: string = "dependencies";
  public static readonly archiveAgeCheck: string = "scripts/checks/archive-age-check.ts";
  public static readonly installArguments: readonly string[] = ["ci", "--legacy-peer-deps", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error"];
  public static readonly lockArguments: readonly string[] =
    ["install", "--package-lock-only", "--legacy-peer-deps", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error"];
  public static readonly lockFolderPrefix: string = "terminal-app-lock-";
  public static readonly archivesSpecStart: string = "file:../_packages/";
  public static readonly listedUnlocked: number = 5;
  public static readonly windowInstallArguments: readonly string[] = ["run", "install:window"];
  public static readonly appBuildArguments: readonly string[] = ["run", "build"];
  public static readonly appPackageArguments: readonly string[] = ["run", "package"];
  public static readonly appPackageSmokeArguments: readonly string[] = ["run", "package:smoke"];
  public static readonly appStartArguments: readonly string[] = ["start", "--"];
  public static readonly copyOfFolder: string = "a copy of app/";
  public static readonly runThroughNpm: string = "npm_execpath is not set; run this through npm, such as npm run build:app or npm start.";
  public static readonly shortTemporaryRoot: string = "/tmp";
  public static readonly removeRetries: number = 10;
  public static readonly removeRetryMilliseconds: number = 100;
  public static readonly moduleId: string = "terminal";
  public static readonly startDataPrefix: string = "terminal-start-data-";
  public static readonly startDevicePrefix: string = "terminal-start-device-";
  public static readonly buildTool: readonly string[] = ["node_modules", "@noldova", "desktop.build", "services", "build-command-line.js"];
  public static readonly statusArguments: readonly string[] = ["desktop-tools", "status", "--json"];
  public static readonly quitArguments: readonly string[] = ["desktop-tools", "quit", "--json", "--timeout", "30"];
  public static readonly terminalDatabase: readonly string[] = ["modules", "terminal", "terminals", "terminals.sqlite"];
  public static readonly tabCountQuery: string = "select count(*) as tabs from terminals where opens_tab = 1";
  public static readonly tabCountColumn: string = "tabs";
  public static readonly startLimit: number = 120_000;
  public static readonly tabLimit: number = 30_000;
  public static readonly toolLimit: number = 60_000;
  public static readonly endLimit: number = 30_000;
  public static readonly pollMilliseconds: number = 100;
  /** Where the app names its runtime, within its data folder. */
  public static readonly runtimeFile: readonly string[] = ["discovery", "runtime.json"];
  public static readonly runtimeIdField: string = "processId";
  public static readonly runtimeProgramField: string = "executablePath";
  public static readonly programLimit: number = 30_000;
  public static readonly linuxProcesses: string = "/proc";
  public static readonly linuxProgramLink: string = "exe";
  public static readonly openFilesProgram: string = "/usr/sbin/lsof";
  public static readonly openProgramArguments: readonly string[] = ["-a", "-d", "txt", "-Fn", "-p"];
  public static readonly openFileMark: string = "n";
  public static readonly windowsProgram: string = "powershell.exe";
  public static readonly windowsProgramArguments: readonly string[] = ["-NoProfile", "-NonInteractive", "-Command"];
  /** Some systems tell a process's start only to the second. */
  public static readonly startTolerance: number = 1_000;
  public static readonly activeModuleState: string = "Active";
  public static readonly failedModuleStates: readonly string[] = ["Failed", "Blocked", "Off", "Unavailable"];
  public static readonly statusModulesField: string = "modules";
  public static readonly statusIdField: string = "id";
  public static readonly statusStateField: string = "state";
  public static readonly statusWindowField: string = "window";
  public static readonly statusTitleField: string = "title";
  public static readonly statusPaintedField: string = "isPainted";
  public static readonly untitled: string = "an untitled window";
  public static readonly appExited: string = "The app exited before its window showed with the terminal module active.";
  public static readonly appExitedEarly: string = "The app exited by itself before the check asked it to quit.";
  public static readonly notEnded: string = "The app was still running 30 seconds after it had quit.";
  public static readonly noTab: string = "The app started, but its terminal module saved no terminal that opens a tab within 30 seconds.";
  public static readonly packagesField: string = "packages";
  public static readonly rootEntry: string = "";
  public static readonly modulesFolder: string = "node_modules/";
  public static readonly pinnedSections: readonly string[] = ["dependencies", "devDependencies"];
  public static readonly dependencySections: readonly string[] = ["dependencies", "optionalDependencies", "peerDependencies"];
  public static readonly comparedFields: readonly string[] = ["version", "resolved", "integrity"];
  public static readonly ownComparedFields: readonly string[] = ["version", "resolved"];
  public static readonly checksumField: string = "integrity";
  public static readonly noteField: string = "deprecated";
  public static readonly versionField: string = "version";
  public static readonly nameField: string = "name";
  public static readonly sourceField: string = "resolved";

  public static formatWindowsProgramQuery(processId: number): string {
    return `(Get-Process -Id ${processId} -ErrorAction SilentlyContinue).Path`;
  }

  public static formatRuntimeUncertain(processId: number, program: string | null): string {
    return `Process ${processId}, which the app's data folder names as its runtime, runs ${program ?? "a program that can't be read"}, so it was left alone.`;
  }

  public static formatLockfileMissing(file: string): string {
    return `${file} is missing, so the app's install would take the newest versions in range; run npm run lock:app, which writes it, and commit it.`;
  }

  public static formatPinDiffers(packageName: string, pin: string, version: string): string {
    return `app/package.json pins ${packageName} at ${pin}, but this checkout builds ${version}; pin the app at version.json's version.`;
  }

  public static formatInstalling(count: number): string {
    return `Installing the app in app/, with this checkout's ${count} Terminal packages.\n`;
  }

  public static formatNpmFailed(npmArguments: readonly string[], folder: string, exitCode: number | null, errorOutput: string): string {
    return `"npm ${npmArguments.join(" ")}" in ${folder} failed with exit code ${exitCode}: ${errorOutput.trim()}`;
  }

  public static formatInstalledLockfileMissing(installed: string, lockfile: string): string {
    return `npm left no ${installed} after installing the app, so what it installed can't be compared with ${lockfile}.`;
  }

  public static formatMisplaced(lockfile: string, misplaced: readonly string[]): string {
    return `${lockfile} doesn't lock ${misplaced.join(", ")} at this checkout's archives in _packages/ and their version, so the app would run without the checkout's changes; `
      + `run npm run lock:app and commit ${lockfile}.`;
  }

  public static formatUnlocked(lockfile: string, unlocked: readonly string[], listed: number): string {
    return `The app's install put packages in app/node_modules that ${lockfile} doesn't lock at the version it installed, ${unlocked.length} in all, `
      + `such as ${unlocked.slice(0, listed).join(", ")}; run npm run lock:app and commit ${lockfile}.`;
  }

  public static formatRangeMoved(range: string): string {
    return `Moved module.json's noldovaDesktop to ${range}, the peer range of its package.json.\n`;
  }

  public static formatLocked(lockfile: string, count: number): string {
    return `Wrote ${lockfile}, which locks every package the app installs, this checkout's ${count} Terminal packages at their archives in _packages/ without a checksum.\n`;
  }

  public static foldersArguments(data: string, device: string): readonly string[] {
    return ["--data-dir", data, "--device-dir", device];
  }

  public static formatElevatedFolder(folder: string): string {
    return `${folder}-elevated`;
  }

  public static formatDataArgument(folder: string): string {
    return `--data-dir=${folder}`;
  }

  public static formatDeviceArgument(folder: string): string {
    return `--device-dir=${folder}`;
  }

  public static formatStarted(title: string, tabs: number): string {
    return `The app started on folders of its own: the terminal module is active, its window shows "${title}", and ${tabs} terminal${tabs === 1 ? "" : "s"} opened a tab.`;
  }

  public static formatModuleNotActive(state: string): string {
    return `The app started, but its terminal module is ${state}; the module's log in the data folder says why.`;
  }

  public static formatNotStarted(state: string | null, isPainted: boolean): string {
    return `The app didn't start within 120 seconds: the terminal module is ${state ?? "not listed"}, and its window is ${isPainted ? "painted" : "not painted"}.`;
  }

  public static formatEndedWith(exitCode: number): string {
    return `The app ended with exit code ${exitCode} after it was quit.`;
  }

  public static formatQuitFailed(exitCode: number | null, answer: string): string {
    return `Quitting the app ended with exit code ${exitCode ?? "none"}: ${answer}`;
  }

  public static formatArchivesStale(exitCode: number): string {
    return `The module's archives in _packages are missing or older than their sources (exit code ${exitCode}); run npm run build first.`;
  }
}
