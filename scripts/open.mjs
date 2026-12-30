/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Opens the built app: the "start" script of app/package.json, run in that folder. The app gets the environment without what npm added to it.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { withoutNpm } from "./environment.mjs";

// The program itself, since on Windows what npm puts in .bin is a script for a shell.
const build = path.join("node_modules", "@noldova", "desktop.build");
const program = path.join(build, JSON.parse(readFileSync(path.join(build, "package.json"), "utf8")).bin["noldova-desktop-build"]);
const app = spawn(process.execPath, [program, "start", ...process.argv.slice(2)], { stdio: ["ignore", "inherit", "inherit"], env: withoutNpm(process.env) });
// Ctrl+C reaches the app too, and this waits for its end.
process.on("SIGINT", () => undefined);
app.on("close", code => {
  process.exitCode = code ?? 1;
});
