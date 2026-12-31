/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DesktopRange } from "../services/desktop-range.ts";

describe("DesktopRange", () => {
  const MODULE: string = '{\n  "id": "terminal",\n  "noldovaDesktop": ">=0.0.99 <0.1.0",\n  "dependencies": { "a": ">=0.0.99 <0.1.0" }\n}\n';
  let root: string;
  let folder: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "noldova-desktop-range-"));
    folder = path.join(root, "src", "noldova.terminal");
    await mkdir(folder, { recursive: true });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function followAsync(peers: Readonly<Record<string, string>>, module: string = MODULE): Promise<string | null> {
    await writeFile(path.join(folder, "package.json"), JSON.stringify({ peerDependencies: peers }));
    await writeFile(path.join(folder, "module.json"), module);
    return new DesktopRange(root).followAsync();
  }

  function readModuleAsync(): Promise<string> {
    return readFile(path.join(folder, "module.json"), "utf8");
  }

  it("moves module.json's range, and nothing else in it, to the raised peer range", async () => {
    const moved = await followAsync({ "@noldova/desktop.runtime": ">=0.0.100 <0.1.0" });

    expect([moved, await readModuleAsync()]).toEqual([">=0.0.100 <0.1.0", MODULE.replace('Desktop": ">=0.0.99', 'Desktop": ">=0.0.100')]);
  });

  it("leaves module.json as it is when its range is the peer range", async () => {
    const moved = await followAsync({ "@noldova/desktop.runtime": ">=0.0.99 <0.1.0" });

    expect([moved, await readModuleAsync()]).toEqual([null, MODULE]);
  });

  it("refuses a package without the peer, and a module.json without the range", async () => {
    await expect(followAsync({})).rejects.toThrow("noldovaDesktop");
    await expect(followAsync({ "@noldova/desktop.runtime": ">=0.0.100 <0.1.0" }, "{}")).rejects.toThrow("noldovaDesktop");
  });
});
