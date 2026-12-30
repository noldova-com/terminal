/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { SnapshotJournal } from "../../src/undo/services/snapshot-journal.ts";
import { removedFilesIn } from "./removed-files.fixture.ts";

/** What an undo that was cut off answered and left. */
export type UndoLeftover = { readonly answer: { readonly count: number; readonly isUndone: boolean } | null; readonly problems: readonly string[]; readonly isAsAfter: boolean };

/** The folder that `interrupted-undo.fixture.ts` works in, and the check of what is left of it. */
export class InterruptedUndo {
  public static readonly ended: string = "Ended";
  public static readonly diskFull: string = "DiskFull";
  /** The disk is so full that a file can't have another name either. */
  public static readonly noRoomForNames: string = "NoRoomForNames";
  // Larger than one piece an undo writes at a time, so it can be cut off inside a file.
  private static readonly large: number = 1_500_000;
  public static readonly before: Readonly<Record<string, string>> = {
    "changed.txt": "changed, before", "deleted.txt": "deleted, before", "large.txt": "b".repeat(InterruptedUndo.large), "untouched.txt": "untouched"
  };
  public static readonly after: Readonly<Record<string, string>> = {
    "changed.txt": "changed, after the command", "large.txt": "a".repeat(InterruptedUndo.large + 1), "made/created.txt": "created", "untouched.txt": "untouched"
  };

  public static folderOf(root: string): string {
    return path.join(root, "work");
  }

  public static journalIn(root: string): SnapshotJournal {
    return new SnapshotJournal(path.join(root, "store"), process.platform, removedFilesIn(root));
  }

  public static async writeAsync(folder: string, contents: Readonly<Record<string, string>>): Promise<void> {
    for (const [name, content] of Object.entries(contents)) {
      if (await InterruptedUndo.readAsync(path.join(folder, name)) === content)
        continue;
      await mkdir(path.dirname(path.join(folder, name)), { recursive: true });
      await writeFile(path.join(folder, name), content);
    }
  }

  public static async runAsync(root: string, interruption: string, step: number): Promise<UndoLeftover> {
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    let output: string = "";
    let errors: string = "";
    const program = spawn(process.execPath, [path.join(import.meta.dirname, "interrupted-undo.fixture.ts"), root, interruption, String(step)], { stdio: ["ignore", "pipe", "pipe"] });
    program.stdout.setEncoding("utf8").on("data", (t: string) => output += t);
    program.stderr.setEncoding("utf8").on("data", (t: string) => errors += t);
    program.once("error", reject);
    program.once("close", () => errors === "" ? resolve(output) : reject(new Error(errors)));
    const answer: string = await promise;
    return { answer: answer === "" ? null : JSON.parse(answer) as UndoLeftover["answer"], ...await InterruptedUndo.checkAsync(root) };
  }

  /**
   * What the app finds and does on its next start: every file must hold all of what it held before or after the command under its own name, nothing of the undo
   * may be left beside it, a made file that is gone must stand whole in the store or the trash, and the command must still be undone to the end.
   */
  private static async checkAsync(root: string): Promise<Pick<UndoLeftover, "problems" | "isAsAfter">> {
    const { before, after } = InterruptedUndo;
    const found: Readonly<Record<string, string>> = await InterruptedUndo.contentsAsync(root);
    const journal: SnapshotJournal = InterruptedUndo.journalIn(root);
    await journal.openAsync();
    const started: Readonly<Record<string, string>> = await InterruptedUndo.contentsAsync(root);
    const problems: string[] = [];
    for (const name of new Set<string>([...Object.keys(before), ...Object.keys(after), ...Object.keys(started)]))
      if (started[name] !== before[name] && started[name] !== after[name])
        problems.push(`${name} ${Object.isUndefined(started[name]) ? "is gone" : "holds neither what it held before nor after the command"}`);
    for (const [name, content] of Object.entries(after))
      if (Object.isUndefined(started[name]) && !await InterruptedUndo.isKeptAsync(root, name, content))
        problems.push(`${name} is in no trash`);
    for (const entry of await journal.listAsync())
      if (entry.state !== "Undone") {
        const { refusal } = await journal.undoAsync(entry.id, entry.endedAt);
        if (!Object.isNull(refusal))
          problems.push(`the next undo is refused: ${refusal}`);
      }
    await journal.closeAsync();
    if (!InterruptedUndo.isSame(await InterruptedUndo.contentsAsync(root), before))
      problems.push("the next undo doesn't bring the folder back");
    return { problems, isAsAfter: InterruptedUndo.isSame(found, after) };
  }

  private static async contentsAsync(root: string): Promise<Readonly<Record<string, string>>> {
    const folder: string = InterruptedUndo.folderOf(root);
    const contents: Record<string, string> = {};
    for (const entry of await readdir(folder, { recursive: true, withFileTypes: true }))
      if (entry.isFile())
        contents[path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, "/")] = await readFile(path.join(entry.parentPath, entry.name), "utf8");
    return contents;
  }

  private static isSame(contents: Readonly<Record<string, string>>, others: Readonly<Record<string, string>>): boolean {
    return Object.keys(contents).length === Object.keys(others).length && Object.entries(contents).every(([name, content]) => others[name] === content);
  }

  private static async isKeptAsync(root: string, name: string, content: string): Promise<boolean> {
    for (const place of ["removed", "trash"])
      for (const group of await readdir(path.join(root, place)).catch(() => []))
        if (await InterruptedUndo.readAsync(path.join(root, place, group, name)) === content)
          return true;
    return false;
  }

  private static async readAsync(file: string): Promise<string | null> {
    return await readFile(file, "utf8").catch(() => null);
  }
}
