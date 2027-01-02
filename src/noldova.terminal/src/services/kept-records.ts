/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalLine, TerminalTextRun } from "@noldova/terminal.protocol";

import type { KeptMark, KeptRecord } from "../models/kept-text.ts";
import { Resources } from "../resources.ts";

/** Reads the lines of a kept text. Each has to be right: a text with a hole in it isn't the one the person saw. */
export class KeptRecords {
  /** Stands where lines are missing. The command that ran there gets its end, since nobody knows what came of it in between. */
  public static readonly gap: string = [{ marks: [{ kind: "End", exitCode: null, endedAt: null }] }, { line: new TerminalLine(Resources.gapSign, false, [new TerminalTextRun(Resources.gapSign.length, Resources.mutedColor, -1, 0)]).toJson() }]
    .map(t => `${JSON.stringify(t)}\n`).join(String.empty);

  /** Throws at the first line that is damaged. */
  public static parse(text: string): readonly KeptRecord[] {
    const lines: readonly string[] = text.split("\n");
    if (lines.at(-1) !== String.empty)
      throw new Error("its last line is cut off");
    return lines.slice(0, -1).map(t => KeptRecords.read(JSON.parse(t)));
  }

  private static read(value: unknown): KeptRecord {
    const { line, marks } = Object(value) as { readonly line?: unknown; readonly marks?: unknown };
    if (Object.isUndefined(line) && Object.isUndefined(marks))
      throw new Error("one of its lines is damaged");
    if (!Object.isUndefined(line))
      TerminalLine.fromJson(line);
    if (!Object.isUndefined(marks) && !(Array.isArray(marks) && marks.every(t => KeptRecords.isMark(t))))
      throw new Error("a mark in it is damaged");
    return value as KeptRecord;
  }

  private static isMark(value: unknown): value is KeptMark {
    const mark = Object(value) as Readonly<Record<string, unknown>>;
    const isTime = (t: unknown): boolean => Object.isNull(t) || Number.isFinite(t);
    switch (mark["kind"]) {
      case "Line":
        return (Object.isNull(mark["text"]) || Object.isString(mark["text"])) && isTime(mark["startedAt"]);
      case "Output":
        return true;
      case "Shell":
        return Object.isString(mark["note"]);
      case "End":
        return isTime(mark["exitCode"]) && isTime(mark["endedAt"]);
      default:
        return false;
    }
  }
}
