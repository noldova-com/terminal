/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it } from "vitest";

import { Resources } from "../src/resources.ts";

describe("Resources", () => {
  it("counts a command's changed files and those its list leaves out, in words for one", () => {
    expect([Resources.formatFilesChanged(1), Resources.formatFilesChanged(1_200), Resources.formatCutChanges(1), Resources.formatCutChanges(1_200)]).toEqual([
      "1 file changed", "1,200 files changed", "1 more changed file isn't listed.", "1,200 more changed files aren't listed."]);
    expect([Resources.formatFilesChanged(0, true), Resources.formatFilesChanged(1, true), Resources.formatFilesChanged(3, true)]).toEqual([
      "Files may have changed", "1 file changed, maybe more", "3 files changed, maybe more"]);
  });

  it("counts the files a command's undo asks about and undid, in words for one", () => {
    expect([Resources.formatFilesUndone(1), Resources.formatFilesUndone(1_200), Resources.formatUndoAsk(1, "/work"), Resources.formatUndoAsk(1_200, "/work"), Resources.formatUndone(1),
      Resources.formatUndone(3)]).toEqual(["1 file changed, then undone", "1,200 files changed, then undone", "Undo the changes to 1 file in /work?", "Undo the changes to 1,200 files in /work?",
      "Undid the changes to 1 file.", "Undid the changes to 3 files."]);
  });

  it("names one file a command left out of its list, and counts several", () => {
    expect([Resources.formatTooLargeNote(1, "big.bin"), Resources.formatTooLargeNote(3, "big.bin")]).toEqual([
      "big.bin was too large to keep, so it's listed without its contents from before and after.",
      "3 files were too large to keep, so they're listed without their contents from before and after."]);
    expect([Resources.formatUnreadableNote(1, "db.lock"), Resources.formatUnreadableNote(3, "db.lock")]).toEqual([
      "db.lock couldn't be read before the command because it was locked, in use or there was no room for its copy, so a change to it may be missing or shown wrongly.",
      "3 files couldn't be read before the command because they were locked, in use or there was no room for their copies, so changes to them may be missing or shown wrongly."]);
    expect([Resources.formatLinksNote(1, "latest"), Resources.formatLinksNote(3, "latest")]).toEqual([
      "latest, a symbolic link, changed. Links aren't listed.", "3 symbolic links changed. Links aren't listed."]);
  });

  it("says how the shell ended, with its exit code when it has one", () => {
    expect(Resources.formatExit(3)).toBe("The shell exited with code 3.");
    expect(Resources.formatExit(null)).toBe("The shell exited without an exit code.");
  });

  it("describes a failure by its message, or as text when it is not an error", () => {
    expect(Resources.formatOpenFailed(new Error("no shell"))).toBe("The terminal could not start: no shell");
    expect(Resources.formatCopyFailed("denied")).toBe("Copying the selection failed: denied");
    expect(Resources.formatLinkFailed(1)).toBe("Opening the link failed: 1");
    expect(Resources.formatFontFailed(new Error("bad"))).toBe("The terminal's font did not load, so it measures the font it has: bad");
  });

  it("lets a pane hold 50,000 stored lines, 100 pages of 500, before it leaves its live screen behind", () => {
    expect([Resources.storedLinesCap, Resources.storedPageLines, Resources.storedPages]).toEqual([50_000, 500, 100]);
  });

  it("names a font for the font loader", () => {
    expect(Resources.formatFont(13, "\"Noldova Mono\", monospace")).toBe("13px \"Noldova Mono\", monospace");
  });
});
