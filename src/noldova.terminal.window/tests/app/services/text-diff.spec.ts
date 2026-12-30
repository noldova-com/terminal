/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { DiffHunk } from "@noldova/ui.components.angular";
import { describe, expect, it } from "vitest";

import { TextDiff } from "../../../src/app/services/text-diff.ts";

class ShownDiff {
  public static of(hunks: readonly DiffHunk[]): readonly string[] {
    return hunks.flatMap(t => [
      `@@ ${t.id} ${t.oldStart},${t.oldLength} ${t.newStart},${t.newLength}`,
      ...t.lines.map(line => `${line.oldNumber ?? "-"} ${line.newNumber ?? "-"} ${line.text}`)
    ]);
  }

  public static between(before: string | null, after: string | null): readonly string[] {
    return ShownDiff.of(TextDiff.hunksOf(TextDiff.linesOf(before), TextDiff.linesOf(after)));
  }

  public static numbered(count: number, prefix: string = "x"): string[] {
    return Array.from({ length: count }, (_, i) => `${prefix}${i}`);
  }
}

describe("TextDiff", () => {
  it("reads a file's lines with their line ends, the last line's included, and none from an empty or missing file", () => {
    expect([TextDiff.linesOf("a\r\nb\n"), TextDiff.linesOf("a\nb"), TextDiff.linesOf(""), TextDiff.linesOf(null)]).toEqual([["a\r\n", "b\n"], ["a\n", "b"], [], []]);
  });

  it("gives no hunk for the same lines, and one of added or removed lines for a created or deleted file", () => {
    expect([ShownDiff.between("a\nb", "a\nb"), ShownDiff.between(null, "a\nb\n"), ShownDiff.between("a\n", null)]).toEqual([
      [],
      ["@@ h0 0,0 1,2", "- 1 a", "- 2 b"],
      ["@@ h0 1,1 0,0", "1 - a"]
    ]);
  });

  it("shows a line whose end alone changed, or the last line when only the final line break was added or removed, as removed and added again", () => {
    expect([ShownDiff.between("a\nb\n", "a\r\nb\n"), ShownDiff.between("a\nb", "a\nb\n"), ShownDiff.between("a\nb\n", "a\nb")]).toEqual([
      ["@@ h0 1,2 1,2", "1 - a", "- 1 a", "2 2 b"],
      ["@@ h0 1,2 1,2", "1 1 a", "2 - b", "- 2 b"],
      ["@@ h0 1,2 1,2", "1 1 a", "2 - b", "- 2 b"]
    ]);
  });

  it("keeps three lines around each change, numbers both sides, and parts changes more than six lines apart", () => {
    const old: string[] = ShownDiff.numbered(20);
    const near: string[] = old.map(t => t === "x5" ? "y5" : t === "x10" ? "y10" : t);
    const far: string[] = old.filter(t => t !== "x2").concat("z");

    expect(ShownDiff.of(TextDiff.hunksOf(old, near))).toEqual([
      "@@ h0 3,12 3,12", "3 3 x2", "4 4 x3", "5 5 x4", "6 - x5", "- 6 y5", "7 7 x6", "8 8 x7", "9 9 x8", "10 10 x9", "11 - x10", "- 11 y10",
      "12 12 x11", "13 13 x12", "14 14 x13"
    ]);
    expect(ShownDiff.of(TextDiff.hunksOf(old, far))).toEqual([
      "@@ h0 1,6 1,5", "1 1 x0", "2 2 x1", "3 - x2", "4 3 x3", "5 4 x4", "6 5 x5",
      "@@ h1 18,3 17,4", "18 17 x17", "19 18 x18", "20 19 x19", "- 20 z"
    ]);
  });

  it("pairs lines by place in a file too long to compare whole, or replaces it whole when its length changed", () => {
    const old: string[] = ShownDiff.numbered(1_001);
    const changed: string[] = old.map((t, i) => [0, 500, 1_000].includes(i) ? `y${i}` : t);
    const longer: string[] = ["y", ...old.slice(1, -1), "y", "z"];

    expect(TextDiff.hunksOf(old, changed).map(t => [t.oldStart, t.oldLength, t.newStart, t.newLength])).toEqual([[1, 4, 1, 4], [498, 7, 498, 7], [998, 4, 998, 4]]);
    expect(TextDiff.hunksOf(old, longer).map(t => [t.oldStart, t.oldLength, t.newStart, t.newLength, t.changedLineCount])).toEqual([[1, 1_001, 1, 1_002, 2_003]]);
  });
});
