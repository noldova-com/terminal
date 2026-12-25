/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { FakePtyProcess } from "./fake-pty-process.fixture.ts";

export class FakeCommandPrompt {
  private readonly process: FakePtyProcess;
  private readonly ownTitles: string[] = ["Command Prompt"];
  private typed: string = String.empty;
  private isRunning: boolean = false;
  public readonly programs: Map<string, (prompt: FakeCommandPrompt) => void> = new Map<string, (prompt: FakeCommandPrompt) => void>();
  public readonly lines: string[] = [];
  public readonly locked: Set<string> = new Set<string>();
  public onAnswer: (() => void) | null = null;
  public text: string | null = null;
  public folder: string;

  public constructor(process: FakePtyProcess, folder: string) {
    this.process = process;
    this.folder = folder;
    process.onWrite = t => this.take(t);
  }

  public get moves(): readonly string[] {
    return this.process.writes.filter(t => t.startsWith(" cd "));
  }

  public start(): void {
    this.prompt();
  }

  public print(text: string): void {
    this.process.emitData(text);
  }

  public setTitle(title: string): void {
    this.process.emitData(`\u001b]0;${title}\u0007`);
  }

  public changeTitle(title: string): void {
    this.ownTitles.splice(0, 1, title);
  }

  public moveTo(folder: string): void {
    this.folder = folder;
  }

  public finish(): void {
    this.isRunning = false;
    this.onAnswer = null;
    this.setTitle(this.title);
    this.prompt();
  }

  private get title(): string {
    return this.ownTitles.join(" - ");
  }

  private prompt(): void {
    this.process.commandPromptFolder = this.folder;
    this.process.emitData(`\r\n${this.text ?? `${this.folder}>`}`);
  }

  private take(data: string): void {
    if (data === "\u001b[18~") {
      this.process.emitData("\r\n0: dir");
      return;
    }
    if (data.startsWith("\u001b"))
      return;
    for (const key of data)
      if (key === "\r")
        this.enter();
      else {
        this.typed += key;
        this.process.emitData(key);
      }
  }

  private enter(): void {
    const line: string = this.typed;
    this.typed = String.empty;
    if (this.isRunning) {
      this.onAnswer?.();
      return;
    }
    if (line.trim().length === 0) {
      this.prompt();
      return;
    }
    this.lines.push(line);
    this.setTitle(`${this.title} - ${line}`);
    const folder: string | undefined = /^ ?cd (?:\/d )?"?(?<folder>[^"]+)"?$/u.exec(line)?.groups?.["folder"];
    const program: ((prompt: FakeCommandPrompt) => void) | undefined = this.programs.get(line);
    if (!Object.isUndefined(folder) && !this.locked.has(folder))
      this.folder = folder;
    if (Object.isUndefined(program)) {
      this.finish();
      return;
    }
    this.isRunning = true;
    program(this);
  }
}
