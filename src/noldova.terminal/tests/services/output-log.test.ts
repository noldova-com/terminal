/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import type { Registration } from "@noldova/desktop.runtime";
import { describe, it } from "vitest";

import { OutputLog } from "../../src/services/output-log.ts";
import { OutputChunk } from "../../src/tools/models/output-chunk.ts";

describe("OutputLog", () => {
  it("keeps the text without escapes and reads it from an offset", () => {
    const log: OutputLog = new OutputLog();

    log.append("\u001b[32mone\u001b[0m\r\n");
    log.append("\u001b[K");
    log.append("two");

    assert.equal(log.endOffset, 7);
    assert.deepEqual(log.readSince(0), new OutputChunk("one\ntwo", 7));
    assert.deepEqual(log.readSince(4), new OutputChunk("two", 7));
    assert.equal(log.readRange(1, 5), "ne\nt");
  });

  it("keeps only the latest text, and still counts from the start", () => {
    const log: OutputLog = new OutputLog(2);

    log.append("abcd");
    assert.deepEqual(log.readSince(0), new OutputChunk("abcd", 4));
    log.append("ef");

    assert.equal(log.endOffset, 6);
    assert.deepEqual([log.readSince(0), log.readSince(3), log.readChunk(1, 3)], [new OutputChunk("ef", 6, 4), new OutputChunk("ef", 6, 1), new OutputChunk(String.empty, 3, 2)]);
    assert.equal(log.readRange(0, 1), String.empty);
  });

  it("tells a password prompt on the last line", () => {
    const log: OutputLog = new OutputLog();

    log.append("Password: ok\n");
    assert.equal(log.isAwaitingSecret, false);
    log.append("[sudo] password for a: ");
    assert.equal(log.isAwaitingSecret, true);
    log.append("\nEnter passphrase for key '/k':");
    assert.equal(log.isAwaitingSecret, true);
  });

  it.each([["normal", String.empty], ["alternate", "\u001b[?1049h"]])("holds a password prompt until its line ends, whatever the program draws there, or until the program is over, on the %s screen", (_, screen) => {
    const log: OutputLog = new OutputLog();
    log.append(screen);
    const seen: boolean[] = [];
    const add = (text: string): void => {
      log.append(text);
      seen.push(log.isAwaitingSecret);
    };

    for (const text of ["Password: ", "x", "\r\u001b[K", "[hidden] 2", "\u001b]0;a\nb\u0007", "\u001b[1G> xx", "\n", "x"])
      add(text);
    add("\nPassword: ***");
    add("^C");
    log.endSecret();
    seen.push(log.isAwaitingSecret);
    add("$ ");

    assert.deepEqual(seen, [true, true, true, true, true, true, false, false, true, true, false, false]);
  });

  it("still tells a password prompt while a star is drawn for each character, one taken back too, until the answer is entered", () => {
    const log: OutputLog = new OutputLog();
    const seen: boolean[] = [];

    for (const text of ["Password: ", "*", "*", "\b \b", "**", "\r\n", "got 3\r\n"]) {
      log.append(text);
      seen.push(log.isAwaitingSecret);
    }

    assert.deepEqual(seen, [true, true, true, true, true, false, false]);
  });

  it.each(["\u001b]0;unfinished", "\u001bPunfinished", "\u001b", "\u001b(", "\u001b[?10", "\u009b1", "\r", "\u001b[?1049h", "Password: "])(
    "starts afresh after a restart, whatever the old program left as %j, with the text kept", left => {
      const log: OutputLog = new OutputLog();
      const seen: boolean[] = [];

      log.append(`old${left}`);
      const start: number = log.endOffset;
      log.restart();
      for (const text of ["49h Name: ", "\r\nPassword: ", "*"]) {
        log.append(text);
        seen.push(log.isAwaitingSecret);
      }

      assert.deepEqual(seen, [false, true, true]);
      assert.equal(log.readRange(0, 3), "old");
      assert.equal(log.readRange(start, log.endOffset), "49h Name: \nPassword: *");
    });

  it("shows a line end for a carriage return before other text, also when the cursor was placed in between", () => {
    for (const texts of [["one\r\u001b[5Gtwo\r\tthree\r\u001b[Kfour\r\n"], [..."one\r\u001b[5Gtwo\r\tthree\r\u001b[Kfour\r\n"]]) {
      const log: OutputLog = new OutputLog();
      for (const text of texts)
        log.append(text);

      assert.equal(log.readRange(0, log.endOffset), "one\ntwo\n\tthree\nfour\n");
    }
  });

  it("tells its listeners the text it adds, until they leave", () => {
    const log: OutputLog = new OutputLog();
    const texts: string[] = [];
    const subscription: Registration = log.subscribe(t => texts.push(t));

    log.append("\u001b[1ma\u001b[0m");
    log.append("\u001b[0m");
    subscription[Symbol.dispose]();
    log.append("b");

    assert.deepEqual(texts, ["a"]);
  });
});
