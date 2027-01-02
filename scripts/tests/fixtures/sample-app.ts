/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Stands in for the app that npm starts: it saves a terminal that opens a tab, names itself as the runtime, and stays until it is
// asked to quit. In the mode "exits" it saves none and exits by itself once the check has seen it start.
import { existsSync, mkdirSync, readFileSync, watch, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const data: string = process.argv.find(t => t.startsWith("--data-dir="))?.slice("--data-dir=".length) ?? "";
const mode: string = readFileSync("mode.txt", "utf8");

writeFileSync("data.txt", data);
mkdirSync(path.join(data, "modules", "terminal", "terminals"), { recursive: true });
// The module's own database keeps its table, which stays empty.
for (const [file, tabs] of [["terminal.sqlite", 0], [path.join("terminals", "terminals.sqlite"), mode === "exits" ? 0 : 1]] as const) {
  const database: DatabaseSync = new DatabaseSync(path.join(data, "modules", "terminal", file));
  database.exec(`create table terminals (opens_tab integer); ${tabs === 0 ? "" : "insert into terminals values (1);"}`);
  database.close();
}
mkdirSync(path.join(data, "discovery"));
writeFileSync(path.join(data, "discovery", "runtime.json"), JSON.stringify({ processId: process.pid, executablePath: process.execPath }));
writeFileSync("app.txt", String(process.pid));
const endWhenTold = (): void => {
  if (existsSync("quit.txt"))
    process.exit(Number(readFileSync("quit.txt", "utf8")));
  if (existsSync("seen.txt"))
    process.exit(3);
};
watch(".", endWhenTold);
endWhenTold();
