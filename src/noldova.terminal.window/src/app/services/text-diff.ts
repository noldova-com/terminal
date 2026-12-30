/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { DiffAddedLine, DiffContextLine, DiffHunk, DiffRemovedLine, type DiffLine } from "@noldova/ui.components.angular";

import { Resources } from "../../resources.ts";
import { CommonLines } from "../models/common-lines.ts";
import { LineRun } from "../models/line-run.ts";
import { LineRunGroup } from "../models/line-run-group.ts";

export class TextDiff {
  public static linesOf(text: string | null): readonly string[] {
    if (Object.isNull(text) || text.length === 0)
      return [];
    const parts: readonly string[] = text.split(Resources.diffLineSeparator);
    const lines: readonly string[] = parts.map((t, i) => i < parts.length - 1 ? `${t}${Resources.diffLineSeparator}` : t);
    return lines.at(-1) === String.empty ? lines.slice(0, -1) : lines;
  }

  public static hunksOf(old: readonly string[], next: readonly string[]): readonly DiffHunk[] {
    let start: number = 0;
    while (start < old.length && start < next.length && old[start] === next[start])
      start += 1;
    let end: number = 0;
    while (end < old.length - start && end < next.length - start && old[old.length - 1 - end] === next[next.length - 1 - end])
      end += 1;
    if (start === old.length - end && start === next.length - end)
      return [];
    const groups: LineRunGroup[] = [];
    for (const run of TextDiff.runsOf(old, next, start, old.length - end, next.length - end)) {
      const group: LineRunGroup | undefined = groups.at(-1);
      if (Object.isUndefined(group) || run.oldAt - group.last.oldAt - group.last.removed > 2 * Resources.diffContextLines)
        groups.push(new LineRunGroup(run));
      else
        group.add(run);
    }
    return groups.map((t, i) => TextDiff.hunkOf(old, next, t, i));
  }

  private static textOf(line: string): string {
    const text: string = line.endsWith(Resources.diffLineSeparator) ? line.slice(0, -Resources.diffLineSeparator.length) : line;
    return text.replace(Resources.diffTrailingCarriageReturn, String.empty);
  }

  private static runsOf(old: readonly string[], next: readonly string[], start: number, oldEnd: number, newEnd: number): readonly LineRun[] {
    const isSmall: boolean = (oldEnd - start + 1) * (newEnd - start + 1) <= Resources.maximumDiffCells;
    const runs: readonly LineRun[] = isSmall ? TextDiff.commonRunsOf(old, next, start, oldEnd, newEnd)
      : oldEnd === newEnd ? TextDiff.pairedRunsOf(old, next, start, oldEnd) : [];
    return runs.length > 0 ? runs : [new LineRun(start, start, oldEnd - start, newEnd - start)];
  }

  private static commonRunsOf(old: readonly string[], next: readonly string[], start: number, oldEnd: number, newEnd: number): readonly LineRun[] {
    const common: CommonLines = new CommonLines(old, next, start, oldEnd, newEnd);
    const rows: number = common.rows;
    const columns: number = common.columns;
    const runs: LineRun[] = [];
    let row: number = 0;
    let column: number = 0;
    while (row < rows || column < columns) {
      if (common.matches(row, column)) {
        row += 1;
        column += 1;
        continue;
      }
      const oldAt: number = row;
      const newAt: number = column;
      while ((row < rows || column < columns) && !common.matches(row, column)) {
        if (column < columns && (row === rows || common.lengthAt(row, column + 1) >= common.lengthAt(row + 1, column)))
          column += 1;
        else
          row += 1;
      }
      runs.push(new LineRun(start + oldAt, start + newAt, row - oldAt, column - newAt));
    }
    return runs;
  }

  private static pairedRunsOf(old: readonly string[], next: readonly string[], start: number, end: number): readonly LineRun[] {
    const runs: LineRun[] = [];
    let index: number = start;
    while (index < end) {
      if (old[index] === next[index]) {
        index += 1;
        continue;
      }
      const at: number = index;
      while (index < end && old[index] !== next[index])
        index += 1;
      runs.push(new LineRun(at, at, index - at, index - at));
    }
    return runs;
  }

  private static hunkOf(old: readonly string[], next: readonly string[], group: LineRunGroup, index: number): DiffHunk {
    const shift: number = group.head.newAt - group.head.oldAt;
    const first: number = Math.max(0, group.head.oldAt - Resources.diffContextLines);
    const lines: DiffLine[] = [];
    let at: number = first;
    let added: number = 0;
    let removed: number = 0;
    for (const run of group.runs) {
      TextDiff.addContext(lines, old, at, run.oldAt, shift + added - removed);
      old.slice(run.oldAt, run.oldAt + run.removed).forEach((t, i) => lines.push(new DiffRemovedLine(run.oldAt + i + 1, TextDiff.textOf(t))));
      next.slice(run.newAt, run.newAt + run.added).forEach((t, i) => lines.push(new DiffAddedLine(run.newAt + i + 1, TextDiff.textOf(t))));
      at = run.oldAt + run.removed;
      added += run.added;
      removed += run.removed;
    }
    const last: number = Math.min(old.length, at + Resources.diffContextLines);
    TextDiff.addContext(lines, old, at, last, shift + added - removed);
    const oldLength: number = last - first;
    const newLength: number = oldLength - removed + added;
    const newFirst: number = first + shift;
    return new DiffHunk(Resources.formatDiffHunkId(index), oldLength === 0 ? first : first + 1, oldLength, newLength === 0 ? newFirst : newFirst + 1, newLength,
      lines);
  }

  private static addContext(lines: DiffLine[], old: readonly string[], from: number, to: number, shift: number): void {
    old.slice(from, to).forEach((t, i) => lines.push(new DiffContextLine(from + i + 1, from + i + shift + 1, TextDiff.textOf(t))));
  }
}
