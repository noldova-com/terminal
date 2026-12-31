/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

type Environment = Readonly<Record<string, string>>;

const FILE: string = pathToFileURL(path.join(import.meta.dirname, "..", "environment.mjs")).href;
const OWN: string = path.join(path.sep, "work", "tools");
const NPM: string = path.join(path.sep, "app", "node_modules", ".bin");

async function withoutNpmAsync(environment: Environment): Promise<Environment> {
  const { withoutNpm } = await import(FILE) as { readonly withoutNpm: (environment: Environment) => Environment };
  return withoutNpm(environment);
}

describe("withoutNpm", () => {
  it.each(["PATH", "Path"])("takes npm's variables and its first folders away, and keeps the person's own, with the path in %s", async name => {
    const environment: Environment = { [name]: [NPM, OWN, NPM].join(path.delimiter), npm_execpath: "npm-cli.js", npm_config_cache: "x", INIT_CWD: "x", EDITOR: "vi", LANG: "en" };

    expect(await withoutNpmAsync(environment)).toEqual({ [name]: [OWN, NPM].join(path.delimiter), LANG: "en" });
  });

  it("changes no path when npm didn't start the script", async () => {
    const environment: Environment = { PATH: [NPM, OWN].join(path.delimiter), EDITOR: "vi" };

    expect(await withoutNpmAsync(environment)).toEqual(environment);
  });
});
