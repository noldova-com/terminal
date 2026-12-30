/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { appendFileSync, renameSync, writeFileSync } from "node:fs";

import type { KeptHeader } from "../models/kept-text.ts";
import type { KeptOutputFolder } from "./kept-output-folder.ts";

/** One tab's files. Everything is written and removed at once, so that a crash right after a clear finds nothing. */
export class KeptOutput {
  /** Of the lines above the screen, the newest one or two files of this size stay. */
  private static readonly fileBytes: number = 5_000_000;

  private readonly folder: KeptOutputFolder;
  private readonly sessionId: string;
  public readonly isRemote: boolean;
  private current: number;
  private bytes: number = 0;
  private screen: string | null = null;
  private isClosed: boolean = false;

  public constructor(folder: KeptOutputFolder, sessionId: string, number: number, isRemote: boolean = false) {
    this.folder = folder;
    this.sessionId = sessionId;
    this.current = number;
    this.isRemote = isRemote;
  }

  public get number(): number {
    return this.current;
  }

  public append(text: string): void {
    if (this.isClosed || !this.folder.canWriteOf(this.isRemote) || text === String.empty)
      return;
    const data: Buffer = Buffer.from(text, "utf8");
    if (this.bytes > 0 && this.bytes + data.length > KeptOutput.fileBytes) {
      this.current++;
      this.bytes = 0;
      this.folder.trim();
    }
    try {
      appendFileSync(this.folder.pathOf(this.sessionId, this.current), data, { mode: 0o600 });
      this.bytes += data.length;
    }
    catch (error: unknown) {
      this.folder.report(error);
    }
  }

  public save(header: Omit<KeptHeader, "number" | "bytes" | "savedAt">, screen: string): void {
    if (this.isClosed || !this.folder.canWriteOf(this.isRemote))
      return;
    const content: string = JSON.stringify({ ...header, number: this.current, bytes: this.bytes }) + screen;
    if (content === this.screen)
      return;
    if (screen === String.empty && this.bytes === 0) {
      this.clear();
      this.screen = content;
      return;
    }
    const written: string = this.folder.pathOf(this.sessionId, null, true);
    try {
      writeFileSync(written, `${JSON.stringify({ ...header, savedAt: Date.now(), number: this.current, bytes: this.bytes })}\n${screen}`, { mode: 0o600 });
      renameSync(written, this.folder.pathOf(this.sessionId, null));
      this.screen = content;
    }
    catch (error: unknown) {
      this.folder.report(error);
      return;
    }
    for (const number of this.folder.numbersOf(this.sessionId))
      if (number !== this.current && number !== this.current - 1)
        this.folder.removeFile(this.folder.pathOf(this.sessionId, number));
  }

  public clear(): void {
    this.screen = null;
    this.current += 2;
    this.bytes = 0;
    this.folder.removeFiles(t => t === this.sessionId);
  }

  /** Nothing is written any more; what is there stays. */
  public close(): void {
    this.isClosed = true;
  }
}
