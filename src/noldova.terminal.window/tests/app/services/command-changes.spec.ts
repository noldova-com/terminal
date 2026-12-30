/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { JsonValue } from "@noldova/context.json";
import { TerminalChangeDiff, TerminalChangeDiffParams, TerminalChangedPath, TerminalCommandChanges, TerminalCommandRecorded, TerminalCommandReference, TerminalNames, TerminalPathChange, TerminalPathGroup } from "@noldova/terminal.protocol";
import { DiffBinary, DiffHunks, DiffPending, DiffReadFailure, type DiffFile } from "@noldova/ui.components.angular";
import { describe, expect, it } from "vitest";

import { CommandChanges } from "../../../src/app/services/command-changes.ts";
import { Resources } from "../../../src/resources.ts";

const RECORDED: TerminalCommandRecorded = new TerminalCommandRecorded("s1", 7, "e1", true, [], 5);

class FakeRequests {
  public readonly asked: string[] = [];
  public readonly diffs: Map<string, JsonValue | Error> = new Map<string, JsonValue | Error>();
  public changes: JsonValue = null;

  public async requestAsync(method: string, parameters: JsonValue): Promise<JsonValue> {
    await Promise.resolve();
    if (method === TerminalNames.commandChangesMethod) {
      const command: TerminalCommandReference = TerminalCommandReference.fromJson(parameters);
      this.asked.push(`${method} ${command.sessionId} ${command.entryId}`);
      return this.changes;
    }
    const asked: TerminalChangeDiffParams = TerminalChangeDiffParams.fromJson(parameters);
    this.asked.push(`${method} ${asked.sessionId} ${asked.entryId} ${asked.path}`);
    const diff: JsonValue | Error | undefined = this.diffs.get(asked.path);
    if (diff instanceof Error)
      throw diff;
    return diff ?? null;
  }
}

class ChangesDialog {
  public readonly shown: number[] = [];
  public isOpen: boolean = true;

  public show(files: readonly DiffFile[]): void {
    this.shown.push(files.length);
    this.isOpen = false;
  }
}

class ShownFile {
  public static describe(file: DiffFile): string {
    const { content } = file;
    const kind: string = content instanceof DiffPending ? "pending" : content instanceof DiffBinary ? "binary" : content instanceof DiffReadFailure ? `failed: ${content.stateText ?? ""}`
      : content instanceof DiffHunks ? `${content.hunks.length} hunks` : "other";
    return `${file.path} ${file.status} +${file.additions} -${file.deletions} ${kind}`;
  }
}

describe("CommandChanges", () => {
  it("lists a command's changed files at once, then gives each its diff in turn, with the count of files left out", async () => {
    const requests: FakeRequests = new FakeRequests();
    requests.changes = new TerminalCommandChanges("e1", "/w", [
      new TerminalChangedPath("/w/a.txt", TerminalPathChange.Modified), new TerminalChangedPath("/w/b.bin", TerminalPathChange.Created),
      new TerminalChangedPath("/w/c.txt", TerminalPathChange.Deleted), new TerminalChangedPath("/w/d.txt", TerminalPathChange.Modified),
      new TerminalChangedPath("/w/e.txt", TerminalPathChange.Modified), new TerminalChangedPath("/w/f.txt", TerminalPathChange.Created)
    ], 2).toJson();
    requests.diffs.set("/w/a.txt", new TerminalChangeDiff("a\nb\nc\n", "a\nB\nc\nd\n", false, false).toJson());
    requests.diffs.set("/w/b.bin", new TerminalChangeDiff(null, null, true, false).toJson());
    requests.diffs.set("/w/c.txt", new TerminalChangeDiff("gone\n", null, false, false).toJson());
    requests.diffs.set("/w/d.txt", new TerminalChangeDiff(null, null, false, true).toJson());
    requests.diffs.set("/w/e.txt", new Error("lost"));
    const shown: string[][] = [];
    const cuts: string[] = [];

    await CommandChanges.loadAsync((method, parameters) => requests.requestAsync(method, parameters), RECORDED, (files, cutChanges, folder) => {
      shown.push(files.map(t => ShownFile.describe(t)));
      cuts.push(`${cutChanges} ${folder}`);
    }, () => true);

    expect(shown[0]).toEqual(["a.txt Modified +0 -0 pending", "b.bin Added +0 -0 pending", "c.txt Deleted +0 -0 pending", "d.txt Modified +0 -0 pending",
      "e.txt Modified +0 -0 pending", "f.txt Added +0 -0 pending"]);
    expect(shown.at(-1)).toEqual(["a.txt Modified +2 -1 1 hunks", "b.bin Added +0 -0 binary", "c.txt Deleted +0 -1 1 hunks",
      `d.txt Modified +0 -0 failed: ${Resources.diffTooLarge}`, `e.txt Modified +0 -0 failed: ${Resources.formatChangesFailed(new Error("lost"))}`,
      `f.txt Added +0 -0 failed: ${Resources.diffNotKept}`]);
    expect([shown.length, new Set(cuts)]).toEqual([7, new Set(["2 /w"])]);
    expect(requests.asked).toEqual([`${TerminalNames.commandChangesMethod} s1 e1`,
      ...["a.txt", "b.bin", "c.txt", "d.txt", "e.txt", "f.txt"].map(t => `${TerminalNames.changeDiffMethod} s1 e1 /w/${t}`)]);
  });

  it("says why the list may be incomplete, in a fixed order, naming the one file a reason left out or counting several", async () => {
    const requests: FakeRequests = new FakeRequests();
    const reasons: readonly string[] = ["Links", "UsedNetwork", "IgnoredFiles", "FolderTooLarge", "SnapshotNotReady", "EventsLost", "FileTooLarge", "UnreadableFiles", "Elevated"];
    const recorded: TerminalCommandRecorded = new TerminalCommandRecorded("s1", 7, "e1", false, reasons, 1);
    requests.changes = new TerminalCommandChanges("e1", "/w", [new TerminalChangedPath("/w/big.bin", TerminalPathChange.Created)], 0,
      new TerminalPathGroup(1, "/w/big.bin"), new TerminalPathGroup(3, "/w/a.lock"), new TerminalPathGroup(1, "/w/sub/latest")).toJson();
    const notes: (readonly string[])[] = [];

    await CommandChanges.loadAsync((method, parameters) => requests.requestAsync(method, parameters), recorded, (_files, _cutChanges, _folder, shown) => {
      notes.push(shown);
    }, () => true);
    requests.changes = new TerminalCommandChanges("e1", "/w", [], 0).toJson();
    await CommandChanges.loadAsync((method, parameters) => requests.requestAsync(method, parameters), RECORDED, (_files, _cutChanges, _folder, shown) => {
      notes.push(shown);
    }, () => true);

    expect(notes.at(0)).toEqual([Resources.eventsLostNote, Resources.snapshotNotReadyNote, Resources.folderTooLargeNote, Resources.ignoredFilesNote,
      Resources.elevatedNote, Resources.formatTooLargeNote(1, "big.bin"), Resources.formatUnreadableNote(3, "a.lock"), Resources.formatLinksNote(1, "sub/latest")]);
    expect(notes.at(-1)).toEqual([]);
  });

  it("shows only why for an entry whose changes weren't kept, such as a command an admin tab ran as root, and nothing once its dialog closed", async () => {
    const requests: FakeRequests = new FakeRequests();
    const recorded: TerminalCommandRecorded = new TerminalCommandRecorded("s1", 7, "e1", false, ["Elevated"], 0);
    const shown: unknown[] = [];

    await CommandChanges.loadAsync((method, parameters) => requests.requestAsync(method, parameters), recorded, (files, cutChanges, folder, notes) => {
      shown.push([files, cutChanges, folder, notes]);
    }, () => true);
    await CommandChanges.loadAsync((method, parameters) => requests.requestAsync(method, parameters), recorded, () => {
      shown.push("after closing");
    }, () => false);

    expect(shown).toEqual([[[], 0, "", [Resources.elevatedNote]]]);
    expect(Resources.elevatedNote).toContain("ran as root");
  });

  it("shows nothing for an entry the runtime no longer keeps, and stops once its dialog closed", async () => {
    const requests: FakeRequests = new FakeRequests();
    const dialog: ChangesDialog = new ChangesDialog();

    await CommandChanges.loadAsync((method, parameters) => requests.requestAsync(method, parameters), RECORDED, t => dialog.show(t), () => dialog.isOpen);
    requests.changes = new TerminalCommandChanges("e1", "/w", [new TerminalChangedPath("/w/a.txt", TerminalPathChange.Modified),
      new TerminalChangedPath("/w/b.txt", TerminalPathChange.Modified)], 0).toJson();
    await CommandChanges.loadAsync((method, parameters) => requests.requestAsync(method, parameters), RECORDED, t => dialog.show(t), () => dialog.isOpen);
    dialog.isOpen = true;
    const closing: Promise<void> = CommandChanges.loadAsync((method, parameters) => requests.requestAsync(method, parameters), RECORDED, () => {
      dialog.shown.push(-1);
    }, () => dialog.isOpen);
    dialog.isOpen = false;
    await closing;

    expect(dialog.shown).toEqual([2]);
    expect(requests.asked.filter(t => t.startsWith(TerminalNames.changeDiffMethod))).toEqual([`${TerminalNames.changeDiffMethod} s1 e1 /w/a.txt`]);
  });

  it("names each file by its path inside the command's folder, keeps its full path as its id, and names a file outside the folder by its full path", async () => {
    const cases: ReadonlyMap<string, readonly string[]> = new Map<string, readonly string[]>([
      ["/w", ["/w/a.txt", "/w/sub/b.txt", "/wide/c.txt", "/other/d.txt", "/w"]],
      ["/", ["/e.txt"]],
      ["C:\\", ["C:\\f.txt"]],
      ["C:\\w", ["C:\\w\\g.txt", "C:\\wide\\h.txt"]]
    ]);
    const shown: string[] = [];

    for (const [folder, paths] of cases) {
      const requests: FakeRequests = new FakeRequests();
      let isOpen: boolean = true;
      requests.changes = new TerminalCommandChanges("e1", folder, paths.map(t => new TerminalChangedPath(t, TerminalPathChange.Created)), 0).toJson();
      await CommandChanges.loadAsync((method, parameters) => requests.requestAsync(method, parameters), RECORDED, files => {
        shown.push(...files.map(t => `${t.id} ${t.path}`));
        isOpen = false;
      }, () => isOpen);
    }

    expect(shown).toEqual(["/w/a.txt a.txt", "/w/sub/b.txt sub/b.txt", "/wide/c.txt /wide/c.txt", "/other/d.txt /other/d.txt", "/w /w", "/e.txt e.txt",
      "C:\\f.txt f.txt", "C:\\w\\g.txt g.txt", "C:\\wide\\h.txt C:\\wide\\h.txt"]);
  });
});
