/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { promisify } from "node:util";

/** A file on the web, with the checksum it must have. */
export type PinnedFile = { readonly address: string; readonly sha256: string; readonly bytes: number };

/** Gets a file, or an archive and unpacks it to a folder. What didn't come whole, or isn't what it should be, is thrown away. */
export class PinnedDownload {
  private static readonly runAsync = promisify(execFile);

  public static async getArchiveAsync(file: PinnedFile, folder: string, tell: (bytes: number) => void, signal: AbortSignal): Promise<void> {
    const work: string = `${folder}.getting`;
    const archive: string = path.join(work, "archive"), unpacked: string = path.join(work, "files");
    await rm(work, { recursive: true, force: true });
    await mkdir(unpacked, { recursive: true });
    try {
      await PinnedDownload.fetchAsync(file, archive, tell, signal);
      await PinnedDownload.runAsync("/usr/bin/tar", ["-xf", archive, "-C", unpacked], { signal });
      await rename(unpacked, folder);
    }
    finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  public static async getFileAsync(file: PinnedFile, target: string, tell: (bytes: number) => void, signal: AbortSignal): Promise<void> {
    const work: string = `${target}.getting`;
    await mkdir(path.dirname(target), { recursive: true });
    try {
      await PinnedDownload.fetchAsync(file, work, tell, signal);
      await rename(work, target);
    }
    finally {
      await rm(work, { force: true });
    }
  }

  public static isThereAsync(target: string): Promise<boolean> {
    return stat(target).then(() => true, () => false);
  }

  private static async fetchAsync(file: PinnedFile, target: string, tell: (bytes: number) => void, signal: AbortSignal): Promise<void> {
    const answer: Response = await fetch(file.address, { signal });
    if (!answer.ok || answer.body === null)
      throw new Error(`${new URL(file.address).host} answered ${answer.status}.`);
    const hash = createHash("sha256");
    let bytes: number = 0;
    await pipeline(Readable.fromWeb(answer.body as ReadableStream), new Transform({
      transform(piece: Buffer, _encoding, done) {
        hash.update(piece);
        bytes += piece.length;
        tell(bytes);
        done(null, piece);
      }
    }), createWriteStream(target), { signal });
    if (hash.digest("hex") !== file.sha256)
      throw new Error("The download isn't the file it should be, so it was thrown away.");
  }
}
