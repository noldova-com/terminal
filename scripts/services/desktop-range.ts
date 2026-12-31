/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import "@noldova/context.core";

import { AppResources } from "../app.resources.ts";
import { AppException } from "../exceptions/app.exception.ts";
import { Resources } from "../resources.ts";

/** Keeps module.json's range of Noldova Desktop at the peer range of the module's package.json, which a moved pin raises first. */
export class DesktopRange {
  private readonly folder: string;

  public constructor(root: string) {
    this.folder = path.join(root, Resources.moduleFolder);
  }

  /** The range module.json was moved to, or null when it already had it. */
  public async followAsync(): Promise<string | null> {
    const manifest: unknown = JSON.parse(await readFile(path.join(this.folder, Resources.manifestFile), Resources.textEncoding));
    const range = DesktopRange.readField(DesktopRange.readField(manifest, Resources.peersField), AppResources.desktopRuntimePackage);
    const file = path.join(this.folder, Resources.moduleFile);
    const text = await readFile(file, Resources.textEncoding);
    if (!Object.isString(range) || !AppResources.desktopRangePattern.test(text))
      throw new AppException(AppResources.desktopRangeMissing);
    const moved = text.replace(AppResources.desktopRangePattern, (_, start: string, end: string) => `${start}${range}${end}`);
    if (moved === text)
      return null;
    await writeFile(file, moved);
    return range;
  }

  private static readField(value: unknown, field: string): unknown {
    return Object.isObject(value) && !Array.isArray(value) ? new Map<string, unknown>(Object.entries(value)).get(field) : undefined;
  }
}
