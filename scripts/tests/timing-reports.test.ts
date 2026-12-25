/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Resources } from "../resources.ts";
import { TimingReports } from "../timing/timing-reports.ts";

class ReportFolder {
  public readonly path: string = mkdtempSync(path.join(os.tmpdir(), "terminal-timing-"));

  public write(name: string, content: unknown): string {
    const report: string = path.join(this.path, name);
    writeFileSync(report, JSON.stringify(content));
    return report;
  }

  public writeUnit(name: string, end: unknown): string {
    return this.write(name, { testResults: [{ name: path.join(this.path, "tests", "a.test.ts"), startTime: 100, endTime: end }] });
  }

  public writeSpecs(name: string, file: string, duration: unknown): string {
    return this.write(name, { testResults: [{ name: path.join(this.path, "specs", file), assertionResults: [{ fullName: "shows it", duration }] }] });
  }
}

describe("TimingReports", () => {
  let folder: ReportFolder;
  let reports: TimingReports;

  beforeEach(() => {
    folder = new ReportFolder();
    reports = new TimingReports(folder.path);
  });

  afterEach(() => {
    rmSync(folder.path, { recursive: true, force: true });
  });

  it("gathers each file's and each spec test's times over the runs", () => {
    reports.readUnit(folder.writeUnit("unit-run-1.json", 150));
    reports.readUnit(folder.writeUnit("unit-run-2.json", 170));
    reports.readSpecs(folder.writeSpecs("specs-run-1.json", "a.spec.ts", 5));
    reports.readSpecs(folder.writeSpecs("look-run-1.json", "a.look.spec.ts", 7));
    reports.readSpecs(folder.writeSpecs("specs-run-2.json", "a.spec.ts", 6));

    expect([...reports.fileTimes]).toEqual([["tests/a.test.ts", [50, 70]]]);
    expect([...reports.testTimes]).toEqual([
      ["specs/a.spec.ts", new Map([["shows it", [5, 6]]])],
      ["specs/a.look.spec.ts", new Map([["shows it", [7]]])]
    ]);
    expect(reports.problems).toEqual([]);
  });

  it("names each unit report without times, though another run's has some", () => {
    reports.readUnit(folder.writeUnit("unit-run-1.json", 150));
    reports.readUnit(folder.writeUnit("unit-run-2.json", undefined));
    reports.readUnit(folder.write("unit-run-3.json", { testResults: [] }));

    expect(reports.problems).toEqual(["unit-run-2.json", "unit-run-3.json"].map(t => Resources.formatNothingTimed(t)));
  });

  it("names each look report without times, though the specs' reports have some", () => {
    reports.readSpecs(folder.writeSpecs("specs-run-1.json", "a.spec.ts", 5));
    reports.readSpecs(folder.write("look-run-1.json", {}));
    reports.readSpecs(folder.write("look-run-2.json", { testResults: [{ assertionResults: [{ fullName: "shows it", duration: 5 }] }] }));
    reports.readSpecs(folder.writeSpecs("look-run-3.json", "a.look.spec.ts", undefined));

    expect(reports.problems).toEqual(["look-run-1.json", "look-run-2.json", "look-run-3.json"].map(t => Resources.formatNothingTimed(t)));
  });
});
