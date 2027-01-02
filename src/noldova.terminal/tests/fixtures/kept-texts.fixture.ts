/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { randomUUID } from "node:crypto";

import type { ITerminalDatabase } from "../../src/interfaces/i-terminal-database.ts";
import type { ShellRecord } from "../../src/models/shell-record.ts";
import type { KeptOutput } from "../../src/services/kept-output.ts";
import { KeepingGates, type KeepingState } from "../../src/services/keeping-gates.ts";
import { type KeepingRules, KeptTexts } from "../../src/services/kept-texts.ts";
import { ShellRecords } from "../../src/services/shell-records.ts";
import { TerminalClears } from "../../src/services/terminal-clears.ts";
import { TextRemoval } from "../../src/services/text-removal.ts";
import { FakeKeepingSettings } from "./fake-keeping-settings.fixture.ts";
import { FakeModuleLog } from "./fake-runtime-part-context.fixture.ts";
import { MemoryTerminalDatabase } from "./memory-terminal-database.fixture.ts";

/** The kept text of a few shells, and what the settings say of it. */
export class KeptTextsFixture implements KeepingRules {
  public readonly database: ITerminalDatabase;
  public readonly settings: FakeKeepingSettings = new FakeKeepingSettings();
  private readonly gates: KeepingGates;
  public readonly logged: string[] = [];
  public room: boolean = true;
  /** How often somebody asked for room, which every save does once. */
  public asked: number = 0;
  /** Those of the run that started last. */
  private clears: TerminalClears | null = null;

  public constructor(database: ITerminalDatabase = new MemoryTerminalDatabase()) {
    this.database = database;
    this.gates = new KeepingGates(this.settings, t => void this.logged.push(t));
    for (const name of ["terminal.restoreTerminals", "terminal.keepOutput", "terminal.keepSshOutput"])
      this.settings.values.set(name, true);
  }

  /** Changes the setting, which is saved at once unless `settings` holds it. */
  public set wants(wants: boolean) {
    this.settings.change("terminal.keepOutput", wants);
  }

  public set wantsRemote(wants: boolean) {
    this.settings.change("terminal.keepSshOutput", wants);
  }

  public read(isRemote: boolean): KeepingState {
    return this.gates.read(isRemote);
  }

  public hasRoom(): boolean {
    this.asked++;
    return this.room;
  }

  /** As a run of the app has them. */
  public start(shellBytes?: number, totalBytes?: number): KeptTexts {
    this.clears = new TerminalClears(this.database, () => undefined);
    const texts: KeptTexts = new KeptTexts(this.database, this.clears, this, t => void this.logged.push(t), shellBytes, totalBytes);
    texts.start();
    this.gates.follow(t => texts.turnOff(t), () => texts.followSaved());
    return texts;
  }

  /** What keeps the text of a shell as the app has it, so that a program's clear is written. */
  public open(texts: KeptTexts, id: string, livedOn: boolean = false): KeptOutput {
    const shell: ShellRecord = new ShellRecords(this.database, texts.clears, new FakeModuleLog()).list().find(t => t.id === id)!;
    return texts.open(shell, livedOn);
  }

  /** A record of a shell and its terminal, without which no text is kept. It started under settings that never changed. */
  public addShell(id: string, state: string = "Living", isRemote: boolean = false, terminalId: string = "t1"): void {
    this.database.run("INSERT INTO terminals (session_id, shell_id, folder, is_panel_terminal, position) SELECT ?, 'zsh', '/work', 0, 1 WHERE NOT EXISTS (SELECT 1 FROM terminals WHERE session_id = ?)", terminalId, terminalId);
    this.database.run("INSERT INTO shells (id, terminal_id, host_key, clear_count, text_id, state, is_remote, marks, position) VALUES (?, ?, ?, 0, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM shells))", id, terminalId, id, randomUUID(), state, isRemote ? 1 : 0, isRemote ? "[null,null,null]" : "[null,null]");
  }

  /** What the person's clear writes to the record of a shell. */
  public clear(id: string, output: KeptOutput): void {
    const textId: string = randomUUID();
    const number: number = this.clears!.nextNumber();
    this.database.transaction(() => {
      TextRemoval.remove(this.database, "Cleared", this.database.readAll("SELECT text_id FROM shells WHERE id = ?", id).map(t => String(t["text_id"])));
      return this.database.run("UPDATE shells SET text_id = ?, position = ?, clear_count = 0 WHERE id = ?", textId, number, id);
    });
    output.expect(textId, number);
  }

  /** Everything that is saved of every shell's text. */
  public get content(): string {
    const lines: readonly unknown[] = this.database.readAll("SELECT records FROM lines ORDER BY text_id, id").map(t => t["records"]);
    return [...lines, ...this.database.readAll("SELECT running, records FROM screens ORDER BY text_id").map(t => `${JSON.stringify(t["running"])}\n${String(t["records"])}`)].join("\n");
  }

  public removeAll(): void {
    this.database.transaction(() => TextRemoval.remove(this.database, "Cleared", this.database.readAll("SELECT text_id FROM screens").map(t => String(t["text_id"]))));
  }
}
