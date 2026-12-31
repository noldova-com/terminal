/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const LOADED_MODULE: RegExp = /^(?:import|export)(?! type\b)(?:[^;]*?\bfrom)?\s*"([^"]+)";/gmu;

function packagesOf(file: string, seen: Set<string> = new Set<string>()): readonly string[] {
  if (seen.has(file))
    return [];
  seen.add(file);
  return [...readFileSync(file, "utf8").matchAll(LOADED_MODULE)].flatMap(([, name = ""]) => name.startsWith(".")
    ? packagesOf(path.resolve(path.dirname(file), name), seen)
    : name.startsWith("node:") ? [] : [`${path.basename(file)} loads ${name}`]);
}

describe("the build's script", () => {
  it("loads no package, since it installs them in a new checkout", () => {
    const seen: Set<string> = new Set<string>();

    const packages: readonly string[] = packagesOf(path.resolve(import.meta.dirname, "..", "build.ts"), seen);

    expect(packages).toEqual([]);
    expect([...seen].map(t => path.basename(t))).toContain("process-runner.ts");
  });
});
