/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Stands in for the app's own tool: it tells that the app has started once it has, and asks it to quit, or refuses to, as its folder says.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

const mode: string = readFileSync("mode.txt", "utf8");

if (process.argv.includes("status")) {
  // Looked up once, so that the app ends whenever this says that it has started.
  const hasStarted: boolean = existsSync("app.txt");
  if (mode === "exits" && hasStarted)
    writeFileSync("seen.txt", "");
  process.stdout.write(hasStarted
    ? JSON.stringify({ modules: [{ id: "terminal", state: "Active" }], window: { title: "Sample", isPainted: true } })
    : JSON.stringify({ code: "NoRuntime" }));
}
else if (mode === "refuses") {
  process.stdout.write("It has work.");
  process.exitCode = 4;
}
else {
  writeFileSync("quit.tmp", mode === "fails" ? "5" : "0");
  renameSync("quit.tmp", "quit.txt");
}
