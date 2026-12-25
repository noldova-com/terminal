/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { readFileSync } from "node:fs";
import path from "node:path";

import { Resources } from "../resources.ts";

export class TimingReports {
  public readonly fileTimes: Map<string, number[]> = new Map<string, number[]>();
  public readonly testTimes: Map<string, Map<string, number[]>> = new Map<string, Map<string, number[]>>();
  public readonly problems: string[] = [];

  private readonly root: string;

  public constructor(root: string) {
    this.root = root;
  }

  private static field(value: unknown, name: string): unknown {
    return Object.isObject(value) && !Array.isArray(value) ? Object.fromEntries(Object.entries(value))[name] : undefined;
  }

  private static list(value: unknown): readonly unknown[] {
    return Array.isArray(value) ? value : [];
  }

  private static files(report: string): readonly unknown[] {
    return TimingReports.list(TimingReports.field(JSON.parse(readFileSync(report, Resources.textEncoding)), Resources.vitestFiles));
  }

  public readUnit(report: string): void {
    let timed: number = 0;
    for (const file of TimingReports.files(report)) {
      const name: unknown = TimingReports.field(file, Resources.vitestFileName);
      const start: unknown = TimingReports.field(file, Resources.vitestStartTime);
      const end: unknown = TimingReports.field(file, Resources.vitestEndTime);
      if (!Object.isString(name) || !Object.isNumber(start) || !Object.isNumber(end))
        continue;
      timed++;
      const relative: string = this.relative(name);
      this.fileTimes.set(relative, [...this.fileTimes.get(relative) ?? [], end - start]);
    }
    this.judge(report, timed);
  }

  public readSpecs(report: string): void {
    let timed: number = 0;
    for (const file of TimingReports.files(report)) {
      const name: unknown = TimingReports.field(file, Resources.vitestFileName);
      if (!Object.isString(name))
        continue;
      const relative: string = this.relative(name);
      const tests: Map<string, number[]> = this.testTimes.get(relative) ?? new Map<string, number[]>();
      for (const test of TimingReports.list(TimingReports.field(file, Resources.vitestTests))) {
        const title: unknown = TimingReports.field(test, Resources.vitestName);
        const duration: unknown = TimingReports.field(test, Resources.vitestDuration);
        if (!Object.isString(title) || !Object.isNumber(duration))
          continue;
        timed++;
        tests.set(title, [...tests.get(title) ?? [], duration]);
      }
      this.testTimes.set(relative, tests);
    }
    this.judge(report, timed);
  }

  private judge(report: string, timed: number): void {
    if (timed === 0)
      this.problems.push(Resources.formatNothingTimed(path.basename(report)));
  }

  private relative(file: string): string {
    return path.relative(this.root, file).replaceAll(Resources.windowsSeparator, Resources.posixSeparator);
  }
}
