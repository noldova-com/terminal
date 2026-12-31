/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import "@noldova/context.core";

import { AppResources } from "../app.resources.ts";
import { Resources } from "../resources.ts";

export class AppLockfile {
  private readonly archives: ReadonlyMap<string, string>;
  private readonly version: string;
  private readonly archivesStart: string;

  /** `archives` names the archive each of this checkout's packages is built into, all at `version`. */
  public constructor(archives: ReadonlyMap<string, string>, version: string, archivesStart: string) {
    this.archives = archives;
    this.version = version;
    this.archivesStart = archivesStart;
  }

  public async writeAsync(generated: string, manifest: string, file: string): Promise<void> {
    const lockfile = await AppLockfile.readAsync(generated);
    const pins = await AppLockfile.readAsync(manifest);
    const kept: Record<string, unknown> = {};
    for (const [location, entry] of Object.entries(AppLockfile.readRecord(lockfile, AppResources.packagesField)))
      kept[location] = location === AppResources.rootEntry ? AppLockfile.pin(entry, pins)
        : this.isOwn(location) ? this.locate(AppLockfile.without(entry, [AppResources.noteField, AppResources.checksumField]))
          : AppLockfile.without(entry, [AppResources.noteField]);
    await writeFile(file, `${JSON.stringify({ ...lockfile, [AppResources.packagesField]: kept }, null, Resources.jsonIndent)}\n`);
  }

  /** This checkout's packages that the lockfile takes from elsewhere than its archives, at another version, or not at all. */
  public async findMisplacedAsync(file: string): Promise<readonly string[]> {
    const locked = AppLockfile.readRecord(await AppLockfile.readAsync(file), AppResources.packagesField);
    const locations = new Set([...[...this.archives.keys()].map(t => `${AppResources.modulesFolder}${t}`), ...Object.keys(locked).filter(t => this.isOwn(t))]);
    return [...locations].filter(location => {
      const entry = AppLockfile.asRecord(locked[location]);
      return entry[AppResources.versionField] !== this.version || entry[AppResources.sourceField] !== `${this.archivesStart}${this.archives.get(AppLockfile.nameAt(location))}`;
    });
  }

  public async findUnlockedAsync(file: string, installed: string): Promise<readonly string[]> {
    const locked = AppLockfile.readRecord(await AppLockfile.readAsync(file), AppResources.packagesField);
    const placed = AppLockfile.readRecord(await AppLockfile.readAsync(installed), AppResources.packagesField);
    const unlocked = Object.entries(placed)
      .filter(([location, entry]) => location !== AppResources.rootEntry && !this.isOwn(location) && !AppLockfile.isLockedAs(locked[location], entry))
      .map(([location]) => location);
    for (const [location, entry] of Object.entries(locked))
      if (this.isOwn(location) ? !await AppLockfile.isPlacedAsAsync(location, entry, placed[location], path.join(path.dirname(file), location, AppResources.manifestName)) : this.isArchive(entry))
        unlocked.push(location);
    return [...new Set(unlocked)];
  }

  private isOwn(location: string): boolean {
    return location.includes(AppResources.modulesFolder) && this.archives.has(AppLockfile.nameAt(location));
  }

  private locate(entry: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
    const source = String(entry[AppResources.sourceField] ?? "");
    const archive = source.slice(Math.max(source.lastIndexOf("/"), source.lastIndexOf("\\")) + 1);
    return { ...entry, [AppResources.sourceField]: `${this.archivesStart}${archive}` };
  }

  private isArchive(entry: unknown): boolean {
    return String(AppLockfile.asRecord(entry)[AppResources.sourceField] ?? "").startsWith(this.archivesStart);
  }

  private static isLockedAs(locked: unknown, installed: unknown): boolean {
    const lockedEntry = AppLockfile.asRecord(locked);
    const installedEntry = AppLockfile.asRecord(installed);
    return !Object.isUndefined(locked) && AppResources.comparedFields.every(t => lockedEntry[t] === installedEntry[t]);
  }

  private static nameAt(location: string): string {
    return location.slice(location.lastIndexOf(AppResources.modulesFolder) + AppResources.modulesFolder.length);
  }

  /** Whether the install put one of this checkout's packages in place as the lockfile has it; its checksum changes with each build. */
  private static async isPlacedAsAsync(location: string, locked: unknown, placed: unknown, manifest: string): Promise<boolean> {
    if (!existsSync(manifest))
      return false;
    const lockedEntry = AppLockfile.asRecord(locked);
    const placedEntry = AppLockfile.asRecord(placed);
    const installedManifest = await AppLockfile.readAsync(manifest);
    return AppResources.ownComparedFields.every(t => lockedEntry[t] === placedEntry[t]) && installedManifest[AppResources.nameField] === AppLockfile.nameAt(location)
      && installedManifest[AppResources.versionField] === lockedEntry[AppResources.versionField]
      && AppResources.dependencySections.every(t => AppLockfile.isSameRecord(AppLockfile.asRecord(lockedEntry[t]), AppLockfile.asRecord(installedManifest[t])));
  }

  private static isSameRecord(first: Readonly<Record<string, unknown>>, second: Readonly<Record<string, unknown>>): boolean {
    const keys = Object.keys(first);
    return keys.length === Object.keys(second).length && keys.every(t => Object.hasOwn(second, t) && first[t] === second[t]);
  }

  private static pin(entry: unknown, manifest: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
    const pinned: Record<string, unknown> = { ...AppLockfile.asRecord(entry) };
    for (const section of AppResources.pinnedSections)
      if (!Object.isUndefined(manifest[section]))
        pinned[section] = manifest[section];
    return pinned;
  }

  private static without(entry: unknown, fields: readonly string[]): Readonly<Record<string, unknown>> {
    return Object.fromEntries(Object.entries(AppLockfile.asRecord(entry)).filter(([field]) => !fields.includes(field)));
  }

  private static async readAsync(file: string): Promise<Readonly<Record<string, unknown>>> {
    return AppLockfile.asRecord(JSON.parse(await readFile(file, Resources.textEncoding)));
  }

  private static readRecord(value: Readonly<Record<string, unknown>>, field: string): Readonly<Record<string, unknown>> {
    return AppLockfile.asRecord(value[field]);
  }

  private static asRecord(value: unknown): Readonly<Record<string, unknown>> {
    return Object.isObject(value) && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
  }
}
