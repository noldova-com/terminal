/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { IWindowsProcessApi, IWindowsSignature } from "@noldova/desktop.runtime";
import { describe, expect, it } from "vitest";

import { ConsoleHosts } from "./console-hosts.fixture.ts";

const PARENT: number = 100;
const OTHER_PARENT: number = 200;

class FakeWindowsProcessApi implements IWindowsProcessApi {
  public readonly opened: number[] = [];
  public readonly closed: bigint[] = [];
  private readonly listings: (readonly (readonly [number, number])[])[];
  private readonly handles: ReadonlyMap<number, bigint | number>;
  private readonly images: ReadonlyMap<bigint, string | null>;

  public constructor(listings: (readonly (readonly [number, number])[])[], handles: ReadonlyMap<number, bigint | number>, images: ReadonlyMap<bigint, string | null>) {
    this.listings = listings;
    this.handles = handles;
    this.images = images;
  }

  public listProcesses(): readonly (readonly [number, number])[] {
    const listing: readonly (readonly [number, number])[] | undefined = this.listings.length > 1 ? this.listings.shift() : this.listings[0];
    if (Object.isUndefined(listing))
      throw new Error("The fake has no listing.");

    return listing;
  }

  public openProcess(processId: number): bigint | number {
    this.opened.push(processId);
    const handle: bigint | number | undefined = this.handles.get(processId);
    if (Object.isUndefined(handle))
      throw new Error(`The fake has no handle for process ${processId}.`);

    return handle;
  }

  public readImagePath(handle: bigint): string | null {
    const image: string | null | undefined = this.images.get(handle);
    if (Object.isUndefined(image))
      throw new Error(`The fake has no image for handle ${handle}.`);

    return image;
  }

  public closeHandle(handle: bigint): void {
    this.closed.push(handle);
  }

  public readCreationTime(): bigint | null {
    throw new Error("Not used.");
  }

  public readConsoleHost(): number | null {
    throw new Error("Not used.");
  }

  public readSubsystem(): number | null {
    throw new Error("Not used.");
  }

  public terminateProcess(): boolean {
    throw new Error("Not used.");
  }

  public hasExited(): boolean {
    throw new Error("Not used.");
  }

  public readExitCode(): number | null {
    throw new Error("Not used.");
  }

  public openFileForReading(): bigint | number {
    throw new Error("Not used.");
  }

  public createJob(): bigint {
    throw new Error("Not used.");
  }

  public assignProcessToJob(): number {
    throw new Error("Not used.");
  }

  public listJobProcesses(): readonly number[] {
    throw new Error("Not used.");
  }

  public verifySignatureAsync(): Promise<IWindowsSignature> {
    throw new Error("Not used.");
  }
}

describe("ConsoleHosts", () => {
  it("lists the parent's children that run OpenConsole.exe or conhost.exe, in any case, and closes each handle", () => {
    const listing: readonly (readonly [number, number])[] = [[1, PARENT], [2, PARENT], [3, PARENT], [4, OTHER_PARENT]];
    const api: FakeWindowsProcessApi = new FakeWindowsProcessApi([listing], new Map([[1, 11n], [2, 12n], [3, 13n]]), new Map<bigint, string | null>([
      [11n, "C:\\Program Files\\WindowsApps\\OpenConsole.exe"],
      [12n, "C:\\Windows\\System32\\CONHOST.EXE"],
      [13n, "C:\\Program Files\\PowerShell\\7\\pwsh.exe"]
    ]));

    expect([ConsoleHosts.list(api, PARENT), api.opened, api.closed]).toEqual([[1, 2], [1, 2, 3], [11n, 12n, 13n]]);
  });

  it("leaves out a process whose ID came back under another parent before it was opened, as a reused ID does", () => {
    const api: FakeWindowsProcessApi = new FakeWindowsProcessApi([[[1, PARENT]], [[1, OTHER_PARENT]]], new Map([[1, 11n]]), new Map([[11n, "C:\\Windows\\System32\\conhost.exe"]]));

    expect([ConsoleHosts.list(api, PARENT), api.closed]).toEqual([[], [11n]]);
  });

  it("leaves out a child that ended before it could be opened", () => {
    const api: FakeWindowsProcessApi = new FakeWindowsProcessApi([[[1, PARENT]], []], new Map([[1, 87]]), new Map<bigint, string | null>());

    expect([ConsoleHosts.list(api, PARENT), api.closed]).toEqual([[], []]);
  });

  it("throws with the Windows error when a child still listed can't be opened", () => {
    const api: FakeWindowsProcessApi = new FakeWindowsProcessApi([[[1, PARENT]]], new Map([[1, 5]]), new Map<bigint, string | null>());

    expect(() => ConsoleHosts.list(api, PARENT)).toThrow("Opening child process 1 to read its image failed with Windows error 5.");
  });

  it("throws when a child's image can't be read, and still closes its handle", () => {
    const api: FakeWindowsProcessApi = new FakeWindowsProcessApi([[[1, PARENT]]], new Map([[1, 11n]]), new Map([[11n, null]]));

    expect(() => ConsoleHosts.list(api, PARENT)).toThrow("Reading child process 1's image failed.");
    expect(api.closed).toEqual([11n]);
  });
});
