/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */


import "@noldova/context.core";

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import { ShellDateFormats } from "../../src/models/shell-date-formats.ts";

class ShellForms {
  public static of(formats: ShellDateFormats): readonly string[] {
    return [formats.shortDate, formats.longDate, formats.shortTime, formats.longTime, formats.timeStyle];
  }
}

describe("ShellDateFormats", () => {
  it("maps each of Desktop's tokens to .NET's and to strftime's", () => {
    const formats: ShellDateFormats = ShellDateFormats.create("HH H hh h mm ss a", "yyyy yy MMMM MMM MM M dd d EEEE EEE HH H hh h mm ss a");

    assert.deepEqual(ShellForms.of(formats), [
      "yyyy yy MMMM MMM MM M dd d",
      "yyyy yy MMMM MMM MM M dd d dddd ddd",
      "HH H hh h mm ss tt",
      "HH H hh h mm ss tt",
      "+%Y %y %B %b %m %-m %d %-d %A %a %H %-H %I %-I %M %S %p"
    ]);
  });

  it("keeps quoted and other text as it is, escaping it for .NET and a percent sign for strftime, and a line break as a space", () => {
    const formats: ShellDateFormats = ShellDateFormats.create("HH'h'mm", "d 'de' MMMM, HH:mm 100%\n'open");

    assert.deepEqual(ShellForms.of(formats), ["d \\d\\e MMMM", "d \\d\\e MMMM", "HH\\hmm", "HH\\hmm", "+%-d de %B, %H:%M 100%% open"]);
  });

  it("drops the weekday and the text beside it from the short date, wherever it stands", () => {
    const shortDates: readonly string[] = ["EEE, d MMM yyyy", "d MMM yyyy, EEEE", "d EEE MMM", "EEEdd"].map(t => ShellDateFormats.create("HH:mm", t).shortDate);

    assert.deepEqual(shortDates, ["d MMM yyyy", "d MMM yyyy", "d MMM", "dd"]);
  });

  it("takes the date as day, month and year when the format has no date, or only a weekday", () => {
    const formats: readonly (readonly string[])[] = ["HH:mm", "EEEE HH:mm"].map(t => ShellForms.of(ShellDateFormats.create("HH:mm", t)).slice(0, 2));

    assert.deepEqual(formats, [["d MMM yyyy", "d MMM yyyy"], ["d MMM yyyy", "dddd"]]);
  });
});
