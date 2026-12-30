/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { JsonValue } from "@noldova/context.json";
import { TerminalChangeDiff, TerminalChangeDiffParams, TerminalCommandChanges, TerminalCommandReference, TerminalNames, TerminalPathChange, type TerminalChangedPath, type TerminalCommandRecorded }
  from "@noldova/terminal.protocol";
import { DiffBinary, DiffFile, DiffFileStatus, DiffHunks, DiffPending, DiffReadFailure, type DiffContent, type DiffHunk } from "@noldova/ui.components.angular";

import { Resources } from "../../resources.ts";
import { TextDiff } from "./text-diff.ts";

export class CommandChanges {
  private static readonly statuses: Readonly<Record<TerminalPathChange, DiffFileStatus>> = {
    [TerminalPathChange.Created]: DiffFileStatus.Added,
    [TerminalPathChange.Modified]: DiffFileStatus.Modified,
    [TerminalPathChange.Deleted]: DiffFileStatus.Deleted
  };

  public static async loadAsync(request: (method: string, parameters: JsonValue) => Promise<JsonValue>, recorded: TerminalCommandRecorded,
    show: (files: readonly DiffFile[], cutChanges: number, folder: string, notes: readonly string[]) => void, isOpen: () => boolean): Promise<void> {
    const reply: JsonValue = await request(TerminalNames.commandChangesMethod, new TerminalCommandReference(recorded.sessionId, recorded.entryId).toJson());
    if (!isOpen())
      return;
    if (Object.isNull(reply)) {
      const kept: readonly string[] = CommandChanges.reasonNotesOf(recorded.reasons);
      if (kept.length > 0)
        show([], 0, "", kept);
      return;
    }
    const changes: TerminalCommandChanges = TerminalCommandChanges.fromJson(reply);
    const notes: readonly string[] = CommandChanges.notesOf(recorded.reasons, changes);
    let files: readonly DiffFile[] = changes.changes.map(t => CommandChanges.fileOf(changes.folder, t, 0, 0, new DiffPending()));
    show(files, changes.cutChanges, changes.folder, notes);
    for (const [index, change] of changes.changes.entries()) {
      const file: DiffFile = await CommandChanges.diffAsync(request, recorded, changes.folder, change);
      if (!isOpen())
        return;
      files = files.map((t, i) => i === index ? file : t);
      show(files, changes.cutChanges, changes.folder, notes);
    }
  }

  private static async diffAsync(request: (method: string, parameters: JsonValue) => Promise<JsonValue>, recorded: TerminalCommandRecorded, folder: string,
    change: TerminalChangedPath): Promise<DiffFile> {
    let reply: JsonValue;
    try {
      reply = await request(TerminalNames.changeDiffMethod, new TerminalChangeDiffParams(recorded.sessionId, recorded.entryId, change.path).toJson());
    }
    catch (error) {
      return CommandChanges.fileOf(folder, change, 0, 0, new DiffReadFailure(Resources.formatChangesFailed(error)));
    }
    if (Object.isNull(reply))
      return CommandChanges.fileOf(folder, change, 0, 0, new DiffReadFailure(Resources.diffNotKept));
    const diff: TerminalChangeDiff = TerminalChangeDiff.fromJson(reply);
    if (diff.isBinary)
      return CommandChanges.fileOf(folder, change, 0, 0, new DiffBinary());
    if (diff.isTooLarge)
      return CommandChanges.fileOf(folder, change, 0, 0, new DiffReadFailure(Resources.diffTooLarge));
    const hunks: readonly DiffHunk[] = TextDiff.hunksOf(TextDiff.linesOf(diff.before), TextDiff.linesOf(diff.after));
    const lines: readonly number[] = hunks.flatMap(t => t.lines.map(line => Object.isNull(line.newNumber) ? -1 : Object.isNull(line.oldNumber) ? 1 : 0));
    return CommandChanges.fileOf(folder, change, lines.filter(t => t > 0).length, lines.filter(t => t < 0).length, new DiffHunks(hunks));
  }

  private static notesOf(reasons: readonly string[], changes: TerminalCommandChanges): readonly string[] {
    const notes: string[] = [...CommandChanges.reasonNotesOf(reasons)];
    if (!Object.isNull(changes.tooLarge.path))
      notes.push(Resources.formatTooLargeNote(changes.tooLarge.count, CommandChanges.relativeOf(changes.folder, changes.tooLarge.path)));
    if (!Object.isNull(changes.unreadable.path))
      notes.push(Resources.formatUnreadableNote(changes.unreadable.count, CommandChanges.relativeOf(changes.folder, changes.unreadable.path)));
    if (!Object.isNull(changes.links.path))
      notes.push(Resources.formatLinksNote(changes.links.count, CommandChanges.relativeOf(changes.folder, changes.links.path)));
    return notes;
  }

  private static reasonNotesOf(reasons: readonly string[]): readonly string[] {
    const notes: string[] = [];
    if (reasons.includes(Resources.eventsLostReason))
      notes.push(Resources.eventsLostNote);
    if (reasons.includes(Resources.snapshotNotReadyReason))
      notes.push(Resources.snapshotNotReadyNote);
    if (reasons.includes(Resources.folderTooLargeReason))
      notes.push(Resources.folderTooLargeNote);
    if (reasons.includes(Resources.folderNotRecordedReason))
      notes.push(Resources.folderNotRecordedNote);
    if (reasons.includes(Resources.changedJustBeforeReason))
      notes.push(Resources.changedJustBeforeNote);
    if (reasons.includes(Resources.otherShellWroteReason))
      notes.push(Resources.otherShellWroteNote);
    if (reasons.includes(Resources.ignoredFilesReason))
      notes.push(Resources.ignoredFilesNote);
    if (reasons.includes(Resources.diskFullReason))
      notes.push(Resources.diskFullNote);
    if (reasons.includes(Resources.notKeptReason))
      notes.push(Resources.notKeptNote);
    if (reasons.includes(Resources.forgottenReason))
      notes.push(Resources.forgottenNote);
    if (reasons.includes(Resources.elevatedReason))
      notes.push(Resources.elevatedNote);
    return notes;
  }

  private static fileOf(folder: string, change: TerminalChangedPath, additions: number, deletions: number, content: DiffContent): DiffFile {
    return new DiffFile(change.path, CommandChanges.relativeOf(folder, change.path), null, CommandChanges.statuses[change.change], additions, deletions, null, content);
  }

  public static relativeOf(folder: string, path: string): string {
    const rest: string = path.slice(folder.length);
    if (!path.startsWith(folder) || rest.length === 0)
      return path;
    if (Resources.pathSeparators.includes(folder.slice(-1)))
      return rest;
    return Resources.pathSeparators.includes(rest.slice(0, 1)) ? rest.slice(1) : path;
  }
}
