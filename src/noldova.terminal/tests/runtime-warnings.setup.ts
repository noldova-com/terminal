/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { statSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";

import { beforeEach, expect } from "vitest";

import { RuntimeWarnings } from "./fixtures/runtime-warnings.fixture.ts";

const probeFiles: readonly string[] = ["runtime-part.e2e", "completion-source.e2e", "shell-integration.powershell"];
const busy = (): readonly [number, number] => {
  let idle: number = 0;
  let all: number = 0;
  for (const { times } of cpus()) {
    idle += times.idle;
    all += times.idle + times.user + times.sys + times.irq + times.nice;
  }
  return [idle, all];
};
const cache = (): string => {
  const local: string = process.env["LOCALAPPDATA"] ?? "none";
  return ["PowerShell", "Windows\\PowerShell"].map(t => {
    try {
      const found = statSync(join(local, "Microsoft", t, "ModuleAnalysisCache"));
      return `${t}:${String(found.size)}@${found.mtime.toISOString().slice(11, 23)}`;
    }
    catch {
      return `${t}:none`;
    }
  }).join(" ");
};
(globalThis as Record<string, unknown>)["probeState"] = (label: string): void => console.log(`PROBE ${new Date().toISOString().slice(11, 23)} ${label} cache ${cache()}`);

beforeEach(({ onTestFinished, task }) => {
  const file: string = expect.getState().testPath ?? "";
  if (!probeFiles.some(t => file.includes(t)))
    return;
  const [idle, all] = busy();
  const begun: number = performance.now();
  const at: string = new Date().toISOString().slice(11, 23);
  const before: string = cache();
  onTestFinished(() => {
    const milliseconds: number = performance.now() - begun;
    if (milliseconds < 3_000)
      return;
    const [idleNow, allNow] = busy();
    console.log(`PROBE ${at}-${new Date().toISOString().slice(11, 23)} ${String(Math.round(milliseconds))} ms busy ${String(Math.round(100 - 100 * (idleNow - idle) / (allNow - all)))}% ${task.name.slice(0, 90)} | before ${before} | after ${cache()}`);
  });
});

beforeEach(({ onTestFailed }) => {
  RuntimeWarnings.clear();
  onTestFailed(() => RuntimeWarnings.print());
});
