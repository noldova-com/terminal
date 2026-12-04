/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { describe, expect, it } from "vitest";

import { PrivateFolder } from "./private-folder.fixture.ts";

const FOLDER: string = "noldova-terminal-3TgfSj";
const LEAD: string = "12/03/2026  10:53 AM    <DIR>          ";

describe("PrivateFolder", () => {
  it("reads a short owner from dir /q's padded column, and matches the account's name whole", () => {
    const owner: string = PrivateFolder.ownerOf(`${LEAD}NOLDOVA-WIN-05\\vm      ${FOLDER}`, FOLDER);

    expect([owner, PrivateFolder.isOwnedBy(owner, ["noldova-win-05\\VM", String.empty])]).toEqual(["NOLDOVA-WIN-05\\vm", true]);
  });

  it("reads an owner whose name holds a space whole", () => {
    const owner: string = PrivateFolder.ownerOf(`${LEAD}DESKTOP-AB\\John Smith  ${FOLDER}`, FOLDER);

    expect([owner, PrivateFolder.isOwnedBy(owner, ["DESKTOP-AB\\John Smith"])]).toEqual(["DESKTOP-AB\\John Smith", true]);
  });

  it("matches an owner dir /q cut at its 23 characters, with no space before the name, by the name's start", () => {
    const owner: string = PrivateFolder.ownerOf(`${LEAD}runnervmadfh8\\runneradm${FOLDER}`, FOLDER);

    expect([owner, PrivateFolder.isOwnedBy(owner, ["runnervmadfh8\\runneradmin"])]).toEqual(["runnervmadfh8\\runneradm", true]);
  });

  it("matches a name whose 23rd character is a space, which dir /q's column ends with and its trim drops", () => {
    const owner: string = PrivateFolder.ownerOf(`${LEAD}DESKTOP-ABCDE\\Mary Ann ${FOLDER}`, FOLDER);

    expect([owner, PrivateFolder.isOwnedBy(owner, ["DESKTOP-ABCDE\\Mary Ann Smith"])]).toEqual(["DESKTOP-ABCDE\\Mary Ann", true]);
  });

  it("matches the administrators by the name Windows gives them in its own language, cut as dir /q cuts it", () => {
    const owner: string = PrivateFolder.ownerOf(`${LEAD}VORDEFINIERT\\Administra${FOLDER}`, FOLDER);

    expect(PrivateFolder.isOwnedBy(owner, ["DESKTOP-AB\\vm", "VORDEFINIERT\\Administratoren"])).toBe(true);
  });

  it("matches no other account, one whose name starts the account's, nor an empty column", () => {
    expect([
      PrivateFolder.isOwnedBy("DESKTOP-AB\\Jane Smith", ["DESKTOP-AB\\John Smith"]),
      PrivateFolder.isOwnedBy("DESKTOP-AB\\John", ["DESKTOP-AB\\John Smith"]),
      PrivateFolder.isOwnedBy(String.empty, ["DESKTOP-AB\\John Smith", String.empty])
    ])
      .toEqual([false, false, false]);
  });
});
