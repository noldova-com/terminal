/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import type { Dirent } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, it, vi } from "vitest";

import { FolderEntry } from "../../src/models/folder-entry.ts";
import { FileSystemReader } from "../../src/services/file-system.reader.ts";

vi.mock("node:fs/promises", async original => {
  const actual: typeof import("node:fs/promises") = await original();
  const asLinks = async (path: string): Promise<readonly Dirent[]> => (await actual.readdir(path, { withFileTypes: true }))
    .map(t => Object.assign(t, { isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true }));
  return { ...actual, readdir: asLinks };
});

describe("FileSystemReader in a cloud-synced folder", () => {
  let folder: string = String.empty;

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "terminal-file-system-cloud-"));
    await mkdir(join(folder, "synced"));
    await writeFile(join(folder, "notes.txt"), String.empty);
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it("lists an entry that the folder's list calls a link and its own state doesn't as what it is, without following links", async () => {
    const listed: readonly FolderEntry[] = [...await new FileSystemReader().readEntriesAsync(folder, false)].sort((a, b) => a.name.localeCompare(b.name));

    assert.deepEqual(listed, [new FolderEntry("notes.txt", false), new FolderEntry("synced", true)]);
  });
});
