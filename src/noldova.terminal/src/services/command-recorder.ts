/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { randomUUID } from "node:crypto";

import type { IModuleLog } from "@noldova/desktop.runtime";
import { Resources as ProtocolResources, TerminalChangeDiff, TerminalChangedPath, TerminalCommandChanges, TerminalCommandRecorded, TerminalPathChange,
  TerminalPathGroup, TerminalUndoResult, type TerminalCommandStart } from "@noldova/terminal.protocol";

import { RecordedCommand } from "../models/recorded-command.ts";
import { RecordedShell } from "../models/recorded-shell.ts";
import { Resources } from "../resources.ts";
import { EntryState } from "../undo/enums/entry-state.ts";
import { NotUndoableReason } from "../undo/enums/not-undoable-reason.ts";
import { PathChange } from "../undo/enums/path-change.ts";
import { UndoRefusal } from "../undo/enums/undo-refusal.ts";
import type { ICommandJournal } from "../undo/interfaces/i-command-journal.ts";
import type { IJournalEntry } from "../undo/interfaces/i-journal-entry.ts";
import type { IUndoResult } from "../undo/interfaces/i-undo-result.ts";
import type { PathContents } from "../undo/models/path-contents.ts";
import type { SnapshotOmissions } from "../undo/models/snapshot-omissions.ts";
import type { UndoFolders } from "../undo/services/undo-folders.ts";
import { FailureText } from "./failure-text.ts";

export class CommandRecorder {
  private static readonly binaryByte: number = 0;
  private static readonly changes: Readonly<Record<PathChange, TerminalPathChange>> = {
    [PathChange.Created]: TerminalPathChange.Created,
    [PathChange.Modified]: TerminalPathChange.Modified,
    [PathChange.Deleted]: TerminalPathChange.Deleted,
    [PathChange.Renamed]: TerminalPathChange.Modified
  };

  private readonly journal: ICommandJournal;
  private readonly folders: UndoFolders;
  private readonly isOn: () => boolean;
  private readonly hasRoom: () => boolean;
  private readonly renewed: Set<string> = new Set<string>();
  private readonly log: IModuleLog;
  private readonly onRecorded: (recorded: TerminalCommandRecorded) => void;
  private readonly shells: Map<string, RecordedShell> = new Map<string, RecordedShell>();
  private readonly owners: Map<string, RecordedCommand> = new Map<string, RecordedCommand>();
  private readonly running: Set<Promise<void>> = new Set<Promise<void>>();
  private readonly stopListening: () => void;

  public constructor(journal: ICommandJournal, folders: UndoFolders, isOn: () => boolean, log: IModuleLog,
    onRecorded: (recorded: TerminalCommandRecorded) => void, hasRoom: () => boolean = () => true) {
    this.hasRoom = hasRoom;
    this.journal = journal;
    this.folders = folders;
    this.isOn = isOn;
    this.log = log;
    this.onRecorded = onRecorded;
    this.stopListening = journal.onChanged(t => this.republish(t));
    this.forgetWhenOff();
  }

  public moveTo(sessionId: string, folder: string): void {
    const shell: RecordedShell | undefined = this.shells.get(sessionId);
    const left: string | undefined = shell?.folder;
    if (Object.isUndefined(shell))
      this.shells.set(sessionId, new RecordedShell(folder));
    else
      shell.folder = folder;
    if (this.records(folder))
      this.run(this.journal.prepareAsync(folder));
    if (!Object.isUndefined(left) && left !== folder)
      this.leave(left);
  }

  public begin(start: TerminalCommandStart, startedAt: number = Date.now(), isHidden: boolean = false): void {
    const shell: RecordedShell | undefined = this.shells.get(start.sessionId);
    if (Object.isUndefined(shell) || !Object.isNull(shell.command) || !Object.isNull(shell.untracked))
      return;
    shell.offset = start.offset;
    shell.typed = null;
    shell.unnamed = null;
    if (shell.isElevated || !this.records(shell.folder)) {
      shell.untracked = start.command ?? "";
      shell.untrackedReason = shell.isElevated ? NotUndoableReason.Elevated
        : this.keeps(shell.folder) ? NotUndoableReason.DiskFull : NotUndoableReason.FolderNotRecorded;
      return;
    }
    shell.commandFolder = shell.folder;
    shell.command = this.journal.beginAsync(start.sessionId, shell.folder, start.command ?? "", start.enteredAt, startedAt, isHidden);
    this.run(shell.command);
  }

  public end(sessionId: string): void {
    const shell: RecordedShell | undefined = this.shells.get(sessionId);
    if (!Object.isUndefined(shell) && !Object.isNull(shell.untracked)) {
      this.send(shell, new TerminalCommandRecorded(sessionId, shell.offset, randomUUID(), false, [shell.untrackedReason], 0, false,
        shell.untracked === "" ? shell.typed ?? "" : shell.untracked));
      shell.untracked = null;
      return;
    }
    if (Object.isUndefined(shell) || Object.isNull(shell.command))
      return;
    const command: Promise<string> = shell.command;
    const offset: number = shell.offset;
    shell.command = null;
    this.run(this.endAsync(sessionId, command, offset, shell.commandFolder));
  }

  public elevate(sessionId: string, isElevated: boolean): void {
    const shell: RecordedShell | undefined = this.shells.get(sessionId);
    if (!Object.isUndefined(shell))
      shell.isElevated = isElevated;
  }

  public name(sessionId: string, command: string): void {
    const shell: RecordedShell | undefined = this.shells.get(sessionId);
    if (Object.isUndefined(shell) || command === "")
      return;
    shell.typed = command;
    const unnamed: TerminalCommandRecorded | null = shell.unnamed;
    shell.unnamed = null;
    if (Object.isNull(unnamed))
      return;
    const owner: RecordedCommand | undefined = this.owners.get(unnamed.entryId);
    if (!Object.isUndefined(owner))
      owner.command = command;
    this.run(this.journal.nameAsync(unnamed.entryId, command));
    this.onRecorded(new TerminalCommandRecorded(unnamed.sessionId, unnamed.offset, unnamed.entryId, unnamed.isUndoable, unnamed.reasons, unnamed.changeCount,
      unnamed.isUndone, command));
  }

  public folderOf(entryId: string): string | null {
    return this.owners.get(entryId)?.folder ?? null;
  }

  public adopt(recorded: TerminalCommandRecorded, folder: string | null): void {
    if (!Object.isNull(folder))
      this.owners.set(recorded.entryId, new RecordedCommand(recorded.sessionId, folder, recorded.offset, recorded.command));
    this.onRecorded(recorded);
    if (recorded.isUndoable)
      this.run(this.correctAsync(recorded));
  }

  /** A command can have been forgotten while nobody told its terminal, such as at the start. */
  private async correctAsync(recorded: TerminalCommandRecorded): Promise<void> {
    if ((await this.journal.listAsync()).some(t => t.id === recorded.entryId))
      return;
    this.onRecorded(new TerminalCommandRecorded(recorded.sessionId, recorded.offset, recorded.entryId, false, [NotUndoableReason.Forgotten], recorded.changeCount, false,
      recorded.command));
  }

  /** Gives a tab its commands from before the restart back: `places` tells for each start time where its output is now. */
  public async restoreAsync(sessionId: string, places: ReadonlyMap<number, number>): Promise<readonly TerminalCommandRecorded[]> {
    const restored: TerminalCommandRecorded[] = [];
    for (const entry of [...await this.journal.listAsync()].reverse()) {
      const offset: number | undefined = places.get(Date.parse(entry.startedAt));
      if (entry.source !== sessionId || entry.state === EntryState.Recording || Object.isUndefined(offset))
        continue;
      this.owners.set(entry.id, new RecordedCommand(sessionId, entry.folders[0] ?? "", offset, entry.label));
      restored.push(new TerminalCommandRecorded(sessionId, offset, entry.id, entry.state === EntryState.Undoable, entry.reasons, entry.changes.length,
        entry.state === EntryState.Undone, entry.label));
    }
    return restored;
  }

  public catchUp(sessionId: string): void {
    const shell: RecordedShell | undefined = this.shells.get(sessionId);
    if (!Object.isUndefined(shell) && Object.isNull(shell.command) && this.records(shell.folder))
      this.run(this.journal.catchUpAsync(shell.folder));
  }

  public forget(sessionId: string): void {
    const shell: RecordedShell | undefined = this.shells.get(sessionId);
    const isEnding: boolean = !Object.isNull(shell?.command ?? null);
    this.end(sessionId);
    this.shells.delete(sessionId);
    if (!Object.isUndefined(shell) && !isEnding)
      this.leave(shell.folder);
  }

  public async changesAsync(sessionId: string, entryId: string): Promise<TerminalCommandChanges | null> {
    const owner: RecordedCommand | undefined = this.owners.get(entryId);
    const entry: IJournalEntry | null = await this.entryOf(sessionId, entryId);
    const omissions: SnapshotOmissions | null = this.journal.omissionsOf(entryId);
    if (Object.isUndefined(owner) || Object.isNull(entry) || Object.isNull(omissions))
      return null;
    const shown: readonly TerminalChangedPath[] = entry.changes.slice(0, ProtocolResources.maximumCommandChanges)
      .map(t => new TerminalChangedPath(t.path, CommandRecorder.changes[t.change]));
    return new TerminalCommandChanges(entryId, owner.folder, shown, entry.changes.length - shown.length,
      CommandRecorder.groupOf(omissions.tooLargeChanges.map(t => t.path)), CommandRecorder.groupOf(omissions.unreadablePaths),
      CommandRecorder.groupOf(omissions.linkPaths));
  }

  public async diffAsync(sessionId: string, entryId: string, path: string): Promise<TerminalChangeDiff | null> {
    if (Object.isNull(await this.entryOf(sessionId, entryId)))
      return null;
    const contents: PathContents | null = await this.journal.contentsAsync(entryId, path, ProtocolResources.maximumDiffLength);
    if (Object.isNull(contents))
      return null;
    if ([contents.before, contents.after].some(t => t?.includes(CommandRecorder.binaryByte) === true))
      return new TerminalChangeDiff(null, null, true, false);
    return new TerminalChangeDiff(contents.before?.toString(Resources.utf8Encoding) ?? null, contents.after?.toString(Resources.utf8Encoding) ?? null, false,
      contents.isTooLarge);
  }

  public async undoAsync(sessionId: string, entryId: string): Promise<TerminalUndoResult> {
    const entry: IJournalEntry | null = await this.entryOf(sessionId, entryId);
    if (Object.isNull(entry))
      return new TerminalUndoResult(entryId, false, UndoRefusal.Unknown, [], 0);
    const result: IUndoResult = await this.journal.undoAsync(entry.id, entry.endedAt);
    const [shown, kept, unfinished]: readonly (readonly string[])[] = [result.paths, result.keptPaths, result.unfinishedPaths].map(t => t.slice(0, ProtocolResources.maximumCommandChanges));
    return new TerminalUndoResult(entryId, result.undone, result.refusal, shown!, result.paths.length - shown!.length, kept, unfinished,
      result.keptPaths.length + result.unfinishedPaths.length - kept!.length - unfinished!.length);
  }

  public forgetWhenOff(): void {
    if (!this.isOn())
      this.run(this.journal.clearAsync());
  }

  /** Lets go of every folder's working copy and makes it anew when it's still wanted, after a setting or the room on the disk changed. */
  public renew(): void {
    for (const folder of new Set<string>([...this.shells.values()].map(t => t.folder)))
      this.renewed.add(folder);
    this.renewIdle();
  }

  public limit(): void {
    this.run(this.journal.limitAsync());
  }

  public async closeAsync(): Promise<void> {
    this.stopListening();
    while (this.running.size > 0)
      await Promise.allSettled(this.running);
    await this.journal.closeAsync();
  }

  private async endAsync(sessionId: string, command: Promise<string>, offset: number, folder: string): Promise<void> {
    const entry: IJournalEntry = await this.journal.endAsync(await command);
    const owner: RecordedCommand = new RecordedCommand(sessionId, folder, offset, entry.label);
    this.owners.set(entry.id, owner);
    this.publish(owner, entry);
    if (entry.label === "" && owner.command !== "")
      await this.journal.nameAsync(entry.id, owner.command);
    this.leave(folder);
    this.renewIdle();
    this.forgetWhenOff();
  }

  private republish(entry: IJournalEntry): void {
    const owner: RecordedCommand | undefined = this.owners.get(entry.id);
    if (!Object.isUndefined(owner) && (entry.state === EntryState.Undone || entry.state === EntryState.NotUndoable))
      this.publish(owner, entry);
  }

  private publish(owner: RecordedCommand, entry: IJournalEntry): void {
    const shell: RecordedShell | undefined = this.shells.get(owner.sessionId);
    if (owner.command === "" && shell?.offset === owner.offset)
      owner.command = shell.typed ?? "";
    this.send(shell, new TerminalCommandRecorded(owner.sessionId, owner.offset, entry.id, entry.state === EntryState.Undoable, entry.reasons,
      entry.changes.length, entry.state === EntryState.Undone, owner.command));
  }

  private send(shell: RecordedShell | undefined, recorded: TerminalCommandRecorded): void {
    if (recorded.command === "" && shell?.offset === recorded.offset)
      shell.unnamed = recorded;
    this.onRecorded(recorded);
  }

  private records(folder: string): boolean {
    return this.hasRoom() && this.keeps(folder);
  }

  private keeps(folder: string): boolean {
    return this.isOn() && this.folders.keeps(folder);
  }

  /** A folder a command runs in waits for that command's end. */
  private renewIdle(): void {
    for (const folder of this.renewed)
      if (![...this.shells.values()].some(t => !Object.isNull(t.command) && t.commandFolder === folder)) {
        this.renewed.delete(folder);
        this.run(this.renewAsync(folder));
      }
  }

  private async renewAsync(folder: string): Promise<void> {
    await this.journal.leaveAsync(folder);
    if (this.records(folder) && [...this.shells.values()].some(t => t.folder === folder))
      await this.journal.prepareAsync(folder);
  }

  private leave(folder: string): void {
    if (![...this.shells.values()].some(t => t.folder === folder || (!Object.isNull(t.command) && t.commandFolder === folder)))
      this.run(this.journal.leaveAsync(folder));
  }

  private async entryOf(sessionId: string, entryId: string): Promise<IJournalEntry | null> {
    if (this.owners.get(entryId)?.sessionId !== sessionId)
      return null;
    return (await this.journal.listAsync()).find(t => t.id === entryId) ?? null;
  }

  private run(work: Promise<unknown>): void {
    const tracked: Promise<void> = work.then(() => undefined, (error: unknown) => this.log.write(Resources.formatUndoFailed(FailureText.read(error))));
    this.running.add(tracked);
    void tracked.finally(() => this.running.delete(tracked));
  }

  private static groupOf(paths: readonly string[]): TerminalPathGroup {
    const sorted: readonly string[] = [...paths].sort((x, y) => x.localeCompare(y));
    return new TerminalPathGroup(sorted.length, sorted[0] ?? null);
  }
}
