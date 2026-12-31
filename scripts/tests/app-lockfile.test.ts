/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { AppLockfile } from "../services/app-lockfile.ts";

class SampleFolders {
  private readonly prefix: string;
  private readonly folders: string[] = [];

  public constructor(prefix: string) {
    this.prefix = prefix;
  }

  public create(): string {
    const folder = mkdtempSync(path.join(tmpdir(), this.prefix));
    this.folders.push(folder);
    return folder;
  }

  public createWith(files: Readonly<Record<string, string>>): string {
    const folder = this.create();
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
      writeFileSync(path.join(folder, file), text);
    }
    return folder;
  }

  public removeAll(): void {
    for (const folder of this.folders.splice(0))
      rmSync(folder, { recursive: true, force: true });
  }
}

class LockfileSample {
  public static readonly OWN: string = "@noldova/terminal.protocol";
  public static readonly LOCKED_PACKAGES: Readonly<Record<string, unknown>> = { "node_modules/a": LockfileSample.entry("a"), "node_modules/b": LockfileSample.entry("b") };
  private static readonly ARCHIVES_START: string = "file:../_packages/";

  private readonly folders: SampleFolders;
  private locked: Readonly<Record<string, unknown>> = LockfileSample.LOCKED_PACKAGES;
  private installed: Readonly<Record<string, unknown>> = LockfileSample.LOCKED_PACKAGES;
  private archives: Readonly<Record<string, unknown>> = {};

  public constructor(folders: SampleFolders) {
    this.folders = folders;
  }

  public static entry(name: string, version: string = "1.0.0", integrity: string = `sha512-${name}`): Readonly<Record<string, string>> {
    return { version, resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, integrity };
  }

  public static ownEntry(dependencies: Readonly<Record<string, string>>, name: string = LockfileSample.OWN): Readonly<Record<string, unknown>> {
    return { version: "0.0.1", resolved: `${LockfileSample.ARCHIVES_START}${name.replace("@", "").replace("/", "-")}-0.0.1.tgz`, dependencies };
  }

  public withLocked(locked: Readonly<Record<string, unknown>>): LockfileSample {
    this.locked = locked;
    return this;
  }

  public withInstalled(installed: Readonly<Record<string, unknown>>): LockfileSample {
    this.installed = installed;
    return this;
  }

  public withArchives(archives: Readonly<Record<string, unknown>>): LockfileSample {
    this.archives = archives;
    return this;
  }

  public async findUnlockedAsync(): Promise<string> {
    const files: Record<string, string> = {
      "package-lock.json": JSON.stringify({ packages: { "": {}, ...this.locked } }),
      "node_modules/.package-lock.json": JSON.stringify({ packages: this.installed })
    };
    for (const [location, manifest] of Object.entries(this.archives))
      files[`${location}/package.json`] = JSON.stringify(manifest);
    const app = this.folders.createWith(files);
    const locked = path.join(app, "package-lock.json");
    const installed = path.join(app, "node_modules", ".package-lock.json");
    return (await LockfileSample.createLockfile().findUnlockedAsync(locked, installed)).join(", ");
  }

  public async findMisplacedAsync(): Promise<string> {
    const app = this.folders.createWith({ "package-lock.json": JSON.stringify({ packages: { "": {}, ...this.locked } }) });
    return (await LockfileSample.createLockfile().findMisplacedAsync(path.join(app, "package-lock.json"))).join(", ");
  }

  private static createLockfile(): AppLockfile {
    return new AppLockfile(new Map([[LockfileSample.OWN, "noldova-terminal.protocol-0.0.1.tgz"]]), "0.0.1", LockfileSample.ARCHIVES_START);
  }
}

const folders = new SampleFolders("app-lockfile-");

const OWN = LockfileSample.OWN;
const OWN_LOCATION = `node_modules/${OWN}`;
const lockedPackages = LockfileSample.LOCKED_PACKAGES;

describe("AppLockfile", () => {
  afterEach(() => {
    folders.removeAll();
  });

  it("leaves nothing unlocked after an install of exactly what the app's lockfile locks", async () => {
    expect(await new LockfileSample(folders).findUnlockedAsync()).toBe("");
  });

  it("finds a package the app's lockfile doesn't hold", async () => {
    expect(await new LockfileSample(folders).withInstalled({ ...lockedPackages, "node_modules/c": LockfileSample.entry("c") }).findUnlockedAsync()).toBe("node_modules/c");
  });

  it("finds a package installed at another version than the app's lockfile's", async () => {
    expect(await new LockfileSample(folders).withInstalled({ ...lockedPackages, "node_modules/a": { ...LockfileSample.entry("a"), version: "1.0.1" } }).findUnlockedAsync()).toBe("node_modules/a");
  });

  it("finds a package of the same version and integrity installed from another source than the app's lockfile's", async () => {
    expect(await new LockfileSample(folders).withInstalled({ ...lockedPackages, "node_modules/a": { ...LockfileSample.entry("a"), resolved: "git+https://example.com/a.git#0123456" } }).findUnlockedAsync()).toBe("node_modules/a");
  });

  it("finds a package installed with another integrity than the app's lockfile's", async () => {
    expect(await new LockfileSample(folders).withInstalled({ ...lockedPackages, "node_modules/b": LockfileSample.entry("b", "1.0.0", "sha512-other") }).findUnlockedAsync()).toBe("node_modules/b");
  });

  it("doesn't compare a Terminal package's archive entry, whose checksum the lockfile leaves out, but compares the packages installed inside it", async () => {
    const own = LockfileSample.ownEntry({ a: "1.0.0" });
    const nested = `${OWN_LOCATION}/node_modules/c`;

    expect(await new LockfileSample(folders)
      .withLocked({ ...lockedPackages, [OWN_LOCATION]: own })
      .withInstalled({ ...lockedPackages, [OWN_LOCATION]: { ...own, integrity: "sha512-built" }, [nested]: LockfileSample.entry("c") })
      .withArchives({ [OWN_LOCATION]: { name: OWN, version: "0.0.1", dependencies: { a: "1.0.0" } } })
      .findUnlockedAsync()).toBe(nested);
  });

  it("compares a package whose name only starts with a Terminal package's", async () => {
    expect(await new LockfileSample(folders).withInstalled({ ...lockedPackages, [`${OWN_LOCATION}-other`]: LockfileSample.entry("other") }).findUnlockedAsync()).toBe(`${OWN_LOCATION}-other`);
  });

  it("finds a Terminal package whose archive depends on a package its lockfile entry doesn't", async () => {
    const own = LockfileSample.ownEntry({ a: "1.0.0" });

    expect(await new LockfileSample(folders)
      .withLocked({ ...lockedPackages, [OWN_LOCATION]: own })
      .withInstalled({ ...lockedPackages, [OWN_LOCATION]: own })
      .withArchives({ [OWN_LOCATION]: { name: OWN, version: "0.0.1", dependencies: { a: "1.0.0", c: "1.0.0" } } })
      .findUnlockedAsync()).toBe(OWN_LOCATION);
  });

  it("finds a Terminal package whose archive takes a peer at another range than its lockfile entry's", async () => {
    const own = { ...LockfileSample.ownEntry({ a: "1.0.0" }), peerDependencies: { b: ">=1.0.0 <2.0.0" } };

    expect(await new LockfileSample(folders)
      .withLocked({ ...lockedPackages, [OWN_LOCATION]: own })
      .withInstalled({ ...lockedPackages, [OWN_LOCATION]: own })
      .withArchives({ [OWN_LOCATION]: { name: OWN, version: "0.0.1", dependencies: { a: "1.0.0" }, peerDependencies: { b: ">=1.0.0 <3.0.0" } } })
      .findUnlockedAsync()).toBe(OWN_LOCATION);
  });

  it("finds a Terminal package the app's lockfile locks but the install didn't put in place", async () => {
    expect(await new LockfileSample(folders).withLocked({ ...lockedPackages, [OWN_LOCATION]: LockfileSample.ownEntry({ a: "1.0.0" }) }).findUnlockedAsync()).toBe(OWN_LOCATION);
  });

  it("finds, once, a lockfile entry that still resolves to the archive of a package this checkout no longer has", async () => {
    const removed = "@noldova/terminal.removed";
    const location = `node_modules/${removed}`;

    expect(await new LockfileSample(folders)
      .withLocked({ ...lockedPackages, [location]: LockfileSample.ownEntry({}, removed) })
      .withInstalled({ ...lockedPackages, [location]: { ...LockfileSample.ownEntry({}, removed), integrity: "sha512-built" } })
      .findUnlockedAsync()).toBe(location);
  });

  it("finds a Terminal package installed from another source or at another version than its lockfile entry's, though its dependencies are the same", async () => {
    const own = LockfileSample.ownEntry({ a: "1.0.0" });
    const find = (placed: Readonly<Record<string, unknown>>, version: string = "0.0.1"): Promise<string> => new LockfileSample(folders)
      .withLocked({ ...lockedPackages, [OWN_LOCATION]: own })
      .withInstalled({ ...lockedPackages, [OWN_LOCATION]: { ...own, ...placed } })
      .withArchives({ [OWN_LOCATION]: { name: OWN, version, dependencies: { a: "1.0.0" } } })
      .findUnlockedAsync();

    expect([await find({ integrity: "sha512-built" }), await find({ resolved: "file:../elsewhere/noldova-terminal.protocol-0.0.1.tgz" }), await find({ version: "0.0.2" }), await find({}, "0.0.2")])
      .toEqual(["", OWN_LOCATION, OWN_LOCATION, OWN_LOCATION]);
  });

  it("accepts a lockfile that takes this checkout's packages from its own archives, and finds one from another source, at another version or missing", async () => {
    const own = LockfileSample.ownEntry({ a: "1.0.0" });
    const find = (locked: Readonly<Record<string, unknown>>): Promise<string> => new LockfileSample(folders).withLocked({ ...lockedPackages, ...locked }).findMisplacedAsync();
    const nested = `node_modules/a/node_modules/${OWN}`;

    expect([
      await find({ [OWN_LOCATION]: own }),
      await find({ [OWN_LOCATION]: { ...own, resolved: "file:../elsewhere/noldova-terminal.protocol-0.0.1.tgz" } }),
      await find({ [OWN_LOCATION]: { ...own, resolved: "https://registry.npmjs.org/@noldova/terminal.protocol/-/terminal.protocol-0.0.1.tgz" } }),
      await find({ [OWN_LOCATION]: { ...own, version: "0.0.2" } }),
      await find({ [OWN_LOCATION]: own, [nested]: { ...own, version: "0.0.2" } }),
      await find({})
    ]).toEqual(["", OWN_LOCATION, OWN_LOCATION, OWN_LOCATION, nested, OWN_LOCATION]);
  });
});
