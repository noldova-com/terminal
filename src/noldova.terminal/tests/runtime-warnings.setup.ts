/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { spawnSync } from "node:child_process";
import { rmSync, statSync } from "node:fs";

import { beforeEach } from "vitest";

import { RuntimeWarnings } from "./fixtures/runtime-warnings.fixture.ts";

const cacheFile: string = process.env["PSModuleAnalysisCachePath"] ?? "unset";
const cacheState = (): string => {
  try {
    const found = statSync(cacheFile);
    return `${String(found.size)}@${found.mtime.toISOString().slice(11, 23)}`;
  }
  catch {
    return "none";
  }
};
const probe = globalThis as Record<string, unknown>;
probe["probeState"] = (label: string): void => console.log(`PROBE ${new Date().toISOString().slice(11, 23)} ${label} | cache ${cacheState()}`);
probe["probeClear"] = (): void => {
  rmSync(cacheFile, { force: true });
  console.log(`PROBE cleared ${cacheFile}, now ${cacheState()}`);
};
probe["probeProcesses"] = (label: string): void => {
  const listed = spawnSync("tasklist", ["/v", "/fo", "csv", "/nh"], { encoding: "utf8" }).stdout.split(/\r?\n/u);
  console.log(`PROBE ${new Date().toISOString().slice(11, 23)} ${label}\n${listed.filter(t => /powershell|pwsh|conhost|MsMpEng|node\.exe/iu.test(t)).join("\n")}`);
};

beforeEach(({ onTestFailed }) => {
  RuntimeWarnings.clear();
  onTestFailed(() => RuntimeWarnings.print());
});
