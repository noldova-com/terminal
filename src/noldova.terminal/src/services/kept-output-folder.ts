/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { readdirSync, rmSync, statSync, truncateSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { ICommandRunner } from "../interfaces/i-command-runner.ts";
import type { IFolderAccess } from "../interfaces/i-folder-access.ts";
import type { KeptHeader, KeptMark, KeptRecord, KeptText } from "../models/kept-text.ts";
import { FailureText } from "./failure-text.ts";
import { KeptOutput } from "./kept-output.ts";
import { PrivateFolder } from "./private-folder.ts";

/**
 * The text of the person's tabs on disk, so that it's there after a restart: for each tab its screen with the newest lines in one file, and the
 * lines above in others. Only this user can read the folder. A tab's files go when the tab is closed or cleared, and all of them with the setting.
 */
export class KeptOutputFolder {
  private static readonly sessionId: RegExp = /^[0-9a-z-]+$/iu;
  private static readonly fileName: RegExp = /^([0-9a-z-]+)\.(?:screen|screen\.new|(\d+)\.lines)$/iu;
  /** All tabs together; over it the older lines of the tabs that were quiet the longest go first. */
  private static readonly maximumBytes: number = 200_000_000;

  private readonly folder: string;
  private readonly access: IFolderAccess | null;
  private readonly runner: ICommandRunner;
  private readonly platform: string;
  public readonly isWanted: () => boolean;
  private readonly log: (message: string) => void;
  private readonly hasRoom: () => boolean;
  private readonly keepsRemote: () => boolean;
  private readonly outputs: Map<string, KeptOutput> = new Map<string, KeptOutput>();
  private isReady: boolean = false;
  private hasFailed: boolean = false;

  public constructor(folder: string, access: IFolderAccess | null, runner: ICommandRunner, platform: string, isWanted: () => boolean, log: (message: string) => void,
    hasRoom: () => boolean = () => true, keepsRemote: () => boolean = () => false) {
    this.hasRoom = hasRoom;
    this.keepsRemote = keepsRemote;
    this.folder = folder;
    this.access = access;
    this.runner = runner;
    this.platform = platform;
    this.isWanted = isWanted;
    this.log = log;
  }

  public get isOn(): boolean {
    return this.isReady && this.isWanted();
  }

  /** While the disk is almost full, what is there stays and nothing is added. */
  public get canWrite(): boolean {
    return this.isOn && this.hasRoom();
  }

  /** Runs before any terminal opens. Without a private folder nothing is kept, and none is made while the settings keep nothing. */
  public async startAsync(): Promise<void> {
    if (!this.isWanted()) {
      this.removeAll();
      return;
    }
    try {
      await PrivateFolder.prepareAsync(this.folder, this.access, this.runner, this.platform, this.log);
      this.isReady = true;
    }
    catch (error: unknown) {
      this.report(error);
    }
  }

  /** What a tab keeps from now on, with what it kept before the restart. A remote tab shows another machine's text, which is kept only when the person wants it. */
  public async openAsync(sessionId: string, isRemote: boolean = false): Promise<{ readonly output: KeptOutput; readonly old: KeptText | null } | null> {
    if (!KeptOutputFolder.sessionId.test(sessionId))
      return null;
    if (isRemote && !this.keepsRemote())
      this.removeFiles(t => t === sessionId);
    const old: KeptText | null = this.isOn ? await this.readAsync(sessionId) : null;
    // One number is left free: a file with the number before is read as the lines above.
    const output: KeptOutput = new KeptOutput(this, sessionId, Math.max(-1, ...this.numbersOf(sessionId)) + 2, isRemote);
    this.outputs.set(sessionId, output);
    return { output, old };
  }

  public canWriteOf(isRemote: boolean): boolean {
    return this.canWrite && (!isRemote || this.keepsRemote());
  }

  /** Removes what the settings no longer let it keep, and makes the folder once they want one. */
  public async followSettingsAsync(): Promise<void> {
    if (!this.isWanted()) {
      this.removeAll();
      return;
    }
    if (!this.keepsRemote())
      for (const output of this.outputs.values())
        if (output.isRemote)
          output.clear();
    if (!this.isReady)
      await this.startAsync();
  }

  public pathOf(sessionId: string, number: number | null, isNew: boolean = false): string {
    return path.join(this.folder, Object.isNull(number) ? `${sessionId}.screen${isNew ? ".new" : ""}` : `${sessionId}.${number}.lines`);
  }

  public numbersOf(sessionId: string): readonly number[] {
    return this.files().flatMap(t => t.sessionId === sessionId && !Object.isNull(t.number) ? [t.number] : []);
  }

  public remove(sessionId: string): void {
    this.outputs.get(sessionId)?.close();
    this.outputs.delete(sessionId);
    this.removeFiles(t => t === sessionId);
  }

  public removeFiles(isRemoved: (sessionId: string) => boolean): void {
    for (const file of this.files())
      if (isRemoved(file.sessionId))
        this.removeFile(file.path);
  }

  /** Removes what belongs to no saved terminal, such as after a crash. */
  public keepOnly(sessionIds: readonly string[]): void {
    const kept: ReadonlySet<string> = new Set<string>([...sessionIds, ...this.outputs.keys()]);
    this.removeFiles(t => !kept.has(t));
    this.trim();
  }

  public removeAll(): void {
    for (const output of this.outputs.values())
      output.clear();
    this.removeFiles(() => true);
  }

  public trim(): void {
    const files = this.files().flatMap(t => {
      try {
        const { size, mtimeMs } = statSync(t.path);
        return [{ ...t, size, mtimeMs }];
      }
      catch {
        return [];
      }
    });
    let bytes: number = files.reduce((sum, t) => sum + t.size, 0);
    const older = files.filter(t => !Object.isNull(t.number) && this.outputs.get(t.sessionId)?.number !== t.number).sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const file of older) {
      if (bytes <= KeptOutputFolder.maximumBytes)
        return;
      this.removeFile(file.path);
      bytes -= file.size;
    }
  }

  public removeFile(file: string): void {
    try {
      rmSync(file, { force: true });
    }
    catch (error: unknown) {
      // Windows removes no file that another program has open, but mostly lets it be emptied; the empty file goes at a later removal.
      try {
        truncateSync(file);
      }
      catch {
        this.log(`A terminal's old output could not be removed: ${FailureText.read(error)}`);
      }
    }
  }

  public report(error: unknown): void {
    if (!this.hasFailed)
      this.log(`The terminals' output could not be kept for the next start: ${FailureText.read(error)}`);
    this.hasFailed = true;
  }

  private files(): readonly { readonly path: string; readonly sessionId: string; readonly number: number | null }[] {
    let names: readonly string[];
    try {
      names = readdirSync(this.folder);
    }
    catch {
      return [];
    }
    return names.flatMap(t => {
      const match: RegExpExecArray | null = KeptOutputFolder.fileName.exec(t);
      return Object.isNull(match) ? [] : [{ path: path.join(this.folder, t), sessionId: match[1] ?? String.empty, number: Object.isUndefined(match[2]) ? null : Number(match[2]) }];
    });
  }

  private async readAsync(sessionId: string): Promise<KeptText | null> {
    try {
      const [first = String.empty, ...screen] = (await readFile(this.pathOf(sessionId, null), "utf8")).split("\n");
      const header: KeptHeader = JSON.parse(first) as KeptHeader;
      if (!Number.isSafeInteger(header.number) || !Number.isSafeInteger(header.bytes) || !Number.isFinite(header.savedAt))
        return null;
      const above: readonly string[] = await Promise.all([header.number - 1, header.number].map(async t => {
        const lines: Buffer = await readFile(this.pathOf(sessionId, t)).catch(() => Buffer.alloc(0));
        // Lines written after the screen was are on the screen too.
        return lines.subarray(0, t === header.number ? header.bytes : lines.length).toString("utf8");
      }));
      const records: readonly KeptRecord[] = [...above.flatMap(t => t.split("\n")), ...screen].flatMap(t => KeptOutputFolder.parse(t));
      return records.length === 0 ? null : { header, records };
    }
    catch {
      return null;
    }
  }

  /** What stood above the shell that still runs, whose own output is replayed; null when there was nothing. */
  public static aboveShell(text: KeptText | null): { readonly text: KeptText; readonly note: string } | null {
    const records: readonly KeptRecord[] = text?.records ?? [];
    const index: number = records.findLastIndex(t => t.marks?.some(u => u.kind === "Shell") === true);
    const marks: readonly KeptMark[] = records[index]?.marks ?? [];
    const own: number = marks.findIndex(t => t.kind === "Shell");
    const mark: KeptMark | undefined = marks[own];
    if (Object.isNull(text) || index < 1 || mark?.kind !== "Shell")
      return null;
    // A last command that printed nothing has its output and end on the line where the shell starts.
    return { text: { header: text.header, records: [...records.slice(0, index), { marks: marks.slice(0, own) }] }, note: mark.note };
  }

  private static parse(text: string): readonly KeptRecord[] {
    if (text === String.empty)
      return [];
    try {
      const record: KeptRecord | null = JSON.parse(text) as KeptRecord | null;
      return typeof record === "object" && !Object.isNull(record) ? [record] : [];
    }
    catch {
      return [];
    }
  }
}
