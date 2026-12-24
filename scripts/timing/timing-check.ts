/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { ScriptException } from "../exceptions/script.exception.ts";
import { Resources } from "../resources.ts";
import { TimingFactor } from "./timing-factor.ts";
import { TimingReports } from "./timing-reports.ts";

class TimingCheck {
  private static readonly root: string = path.dirname(path.dirname(import.meta.dirname));
  private static readonly window: string = path.join(TimingCheck.root, Resources.windowFolder);
  private static readonly folder: string = path.join(TimingCheck.root, ...Resources.timingFolder);

  private readonly reports: TimingReports = new TimingReports(TimingCheck.root);

  private static median(values: readonly number[]): number {
    const sorted: readonly number[] = [...values].sort((a, b) => a - b);
    const middle: number = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[middle] ?? 0 : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
  }

  private static spawn(folder: string, step: readonly string[]): number {
    const result: SpawnSyncReturns<string | Buffer> = spawnSync(process.execPath, step, { cwd: folder, stdio: Resources.inheritedStdio });
    if (!Object.isUndefined(result.error))
      console.error(result.error.message);
    return result.status ?? 1;
  }

  private static readAccepted(lines: readonly string[], header: string): ReadonlySet<string> | undefined {
    const start: number = lines.indexOf(header);
    if (start === -1)
      return undefined;
    const files: Set<string> = new Set<string>();
    for (const line of lines.slice(start + 2)) {
      if (!line.startsWith(Resources.testWaitTableRowPrefix))
        break;
      const file: string | undefined = Resources.slowFileListRow.exec(line)?.[1];
      if (!Object.isUndefined(file))
        files.add(file);
    }
    return files;
  }

  public run(): number {
    const factor: number = TimingFactor.parse(process.env[Resources.timingFactorVariable], Resources.defaultTimingFactor);
    const browserStatus: number = TimingCheck.spawn(TimingCheck.window, [path.join(TimingCheck.root, ...Resources.playwrightEntry), ...Resources.browserInstallArguments]);
    if (browserStatus !== 0)
      return browserStatus;
    mkdirSync(TimingCheck.folder, { recursive: true });
    for (let run = 1; run <= Resources.timingRuns; run++) {
      const unitReport: string = path.join(TimingCheck.folder, Resources.formatTimingReport(Resources.unitTimingName, run));
      const unitStatus: number = TimingCheck.spawn(TimingCheck.root, [...Resources.unitTimingArguments, `${Resources.outputFileJsonOption}${unitReport}`]);
      if (unitStatus !== 0)
        return unitStatus;
      this.reports.readUnit(unitReport);
      const specReport: string = path.join(TimingCheck.folder, Resources.formatTimingReport(Resources.specTimingName, run));
      const specStatus: number = TimingCheck.spawn(TimingCheck.window,
        [path.join(TimingCheck.root, ...Resources.angularCliEntry), ...Resources.specTimingArguments, specReport]);
      if (specStatus !== 0)
        return specStatus;
      this.reports.readSpecs(specReport);
      const lookReport: string = path.join(TimingCheck.folder, Resources.formatTimingReport(Resources.lookTimingName, run));
      const lookStatus: number = TimingCheck.spawn(TimingCheck.window,
        [path.join(TimingCheck.root, ...Resources.angularCliEntry), ...Resources.lookTimingArguments, lookReport]);
      if (lookStatus !== 0)
        return lookStatus;
      this.reports.readSpecs(lookReport);
    }
    const protocolStatus: number = TimingCheck.spawn(TimingCheck.root, [Resources.protocolTiming]);
    if (protocolStatus !== 0)
      return protocolStatus;
    const problems: readonly string[] = this.reports.problems;
    const lines: readonly string[] = readFileSync(path.join(TimingCheck.root, Resources.readmeFile), Resources.textEncoding).split(Resources.lineEnd);
    const acceptedFiles: ReadonlySet<string> | undefined = TimingCheck.readAccepted(lines, Resources.slowFileListHeader);
    const acceptedSpecs: ReadonlySet<string> | undefined = TimingCheck.readAccepted(lines, Resources.slowSpecListHeader);
    for (const [header, accepted] of [[Resources.slowFileListHeader, acceptedFiles], [Resources.slowSpecListHeader, acceptedSpecs]] as const)
      if (Object.isUndefined(accepted))
        console.error(Resources.formatTimingListMissing(header));
    for (const problem of problems)
      console.error(problem);
    if (problems.length > 0 || Object.isUndefined(acceptedFiles) || Object.isUndefined(acceptedSpecs))
      return 1;
    const slowFiles: number = this.reportUnitFiles(acceptedFiles, factor);
    const slowSpecs: number = this.reportSpecs(acceptedSpecs, factor);
    console.log(Resources.formatTimingSummary(slowFiles, slowSpecs, factor));
    return slowFiles + slowSpecs > 0 ? 1 : 0;
  }

  private reportUnitFiles(accepted: ReadonlySet<string>, factor: number): number {
    let slow: number = 0;
    for (const [file, times] of [...this.reports.fileTimes].sort(([left], [right]) => left.localeCompare(right))) {
      const time: number = TimingCheck.median(times);
      if (time <= Resources.unitFileBudget * factor)
        continue;
      const isAccepted: boolean = accepted.has(file);
      slow += Number(!isAccepted);
      console.log(Resources.formatUnitFileTiming(file, time, isAccepted));
    }
    return slow;
  }

  private reportSpecs(accepted: ReadonlySet<string>, factor: number): number {
    let slow: number = 0;
    for (const [file, tests] of [...this.reports.testTimes].sort(([left], [right]) => left.localeCompare(right))) {
      const medians: readonly number[] = [...tests.values()].map(t => TimingCheck.median(t));
      const median: number = TimingCheck.median(medians);
      const isOver: boolean = median > Resources.specMedianBudget * factor;
      const isAccepted: boolean = accepted.has(file);
      slow += Number(isOver && !isAccepted);
      console.log(Resources.formatSpecMedian(file, median, tests.size, isOver, isAccepted, factor));
      for (const [title, times] of tests) {
        const time: number = TimingCheck.median(times);
        if (time > Resources.slowComponentTest)
          console.log(Resources.formatSlowComponentTest(file, title, time));
      }
    }
    return slow;
  }
}

try {
  process.exitCode = new TimingCheck().run();
}
catch (error) {
  if (!(error instanceof ScriptException))
    throw error;
  console.error(error.message);
  process.exitCode = 1;
}
