/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Resources } from "../resources.ts";

const RUNTIME = "src/noldova.terminal/tests/runtime-part.e2e.test.ts";
const INTEGRATION = "src/noldova.terminal/tests/services/shell-integration.fish.e2e.test.ts";
const OPTIONS = "[fish] answers an ask for options with fish's own completions that start with -, the screen unchanged and no other mark sent";

class ShellReport {
  public readonly tests: Map<string, Map<string, string>> = new Map(Object.entries(Resources.requiredShellTests["fish"] ?? {})
    .map(([file, titles]) => [file, new Map(titles.map(t => [t, "passed"]))]));
  private readonly folder: string;

  public constructor(folder: string) {
    this.folder = folder;
  }

  public check(shell: string = "fish"): readonly string[] {
    const report: string = path.join(this.folder, "shells.json");
    writeFileSync(report, JSON.stringify({ testResults: [...this.tests].map(([file, tests]) => ({
      name: path.join(this.folder, file),
      assertionResults: [...tests].map(([title, status]) => ({ title, fullName: `suite ${title}`, status }))
    })) }));
    const result: SpawnSyncReturns<string> = spawnSync(process.execPath, ["scripts/checks/shell-run-check.ts", report, shell], { encoding: "utf8" });
    const problems: readonly string[] = result.stderr.split(/\r?\n/u).filter(t => t.startsWith(`${shell}: `));
    expect(result.status).toBe(problems.length > 0 ? 1 : 0);
    return problems;
  }
}

describe("The shell run check", () => {
  let folder: string;
  let report: ShellReport;

  beforeEach(() => {
    folder = mkdtempSync(path.join(os.tmpdir(), "terminal-shell-run-"));
    report = new ShellReport(folder);
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it("passes a report in which each of fish's tests passed", () => {
    expect(report.check()).toEqual([]);
  });

  it("names one of fish's tests that is missing from the report", () => {
    report.tests.get(INTEGRATION)?.delete(OPTIONS);

    expect(report.check()).toEqual([Resources.formatShellTestMissing("fish", INTEGRATION, OPTIONS)]);
  });

  it("names every test of a file that didn't run, though the runtime's own test of fish passed", () => {
    report.tests.delete(INTEGRATION);

    expect(report.check()).toEqual((Resources.requiredShellTests["fish"]?.[INTEGRATION] ?? []).map(t => Resources.formatShellTestMissing("fish", INTEGRATION, t)));
    expect([...report.tests.keys()]).toEqual([RUNTIME]);
  });

  it("names a test that was skipped", () => {
    report.tests.get(INTEGRATION)?.set(OPTIONS, "skipped");

    expect(report.check()).toEqual([Resources.formatShellTestNotPassed("fish", `suite ${OPTIONS}`, "skipped")]);
  });

  it("names a test of fish's that its list doesn't hold", () => {
    report.tests.get(RUNTIME)?.set("[fish] is new", "passed");

    expect(report.check()).toEqual([Resources.formatShellTestUnlisted("fish", path.join(folder, RUNTIME), "[fish] is new")]);
  });

  it("asks a shell without a list only for tests that passed", () => {
    report.tests.set("bash.test.ts", new Map([["[bash] runs", "passed"]]));

    expect(report.check("bash")).toEqual([]);
    expect(report.check("zsh")).toEqual([Resources.formatShellUntested("zsh")]);
  });
});
