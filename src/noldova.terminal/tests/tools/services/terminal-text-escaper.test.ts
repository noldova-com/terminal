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

import { TerminalTextEscaper } from "../../../src/tools/services/terminal-text-escaper.ts";

describe("TerminalTextEscaper", () => {
  it("finds C0, DEL and C1 controls", () => {
    for (const text of ["\u0000", "\u001f", "\u007f", "\u0080", "\u009f", "a\rb"])
      assert.equal(TerminalTextEscaper.hasControls(text), true, JSON.stringify(text));
    for (const text of [String.empty, "plain", " ", "é", "😀"])
      assert.equal(TerminalTextEscaper.hasControls(text), false, JSON.stringify(text));
  });

  it("finds bidirectional and zero-width characters", () => {
    for (const text of ["\u061C", "\u200B", "\u200F", "\u202A", "\u202E", "\u2060", "\u2064", "\u2066", "\u2069", "\uFEFF"])
      assert.equal(TerminalTextEscaper.hasHiddenCharacters(text), true, JSON.stringify(text));
    for (const text of ["\u2070", "abc", "\u2027"])
      assert.equal(TerminalTextEscaper.hasHiddenCharacters(text), false, JSON.stringify(text));
  });

  it("finds the soft hyphen, the Mongolian vowel separator, the line and paragraph separators and the tag characters", () => {
    for (const text of ["\u00AD", "\u180E", "\u2028", "\u2029", "\u{E0001}", "\u{E0041}", "\u{E007F}"])
      assert.equal(TerminalTextEscaper.hasHiddenCharacters(text), true, JSON.stringify(text));
  });

  it("finds the deprecated format characters, the interlinear annotation characters and a lone surrogate", () => {
    for (const text of ["\u206A", "\u206F", "\uFFF9", "\uFFFB", "\uD800", "a\uDFFFb", "\uDBFF"])
      assert.equal(TerminalTextEscaper.hasHiddenCharacters(text), true, JSON.stringify(text));
    for (const text of ["\u{1F600}", "\uFFFC"])
      assert.equal(TerminalTextEscaper.hasHiddenCharacters(text), false, JSON.stringify(text));
  });

  it("finds every default-ignorable and format character and the Hangul fillers, and keeps their visible neighbours", () => {
    for (const text of ["\u034F", "\u17B4", "\u17B5", "\u180B", "\u180D", "\u180F", "\u{1BCA0}", "\u{1BCA3}", "\u{1D173}", "\u{1D17A}", "\u{E0080}",
      "\u{E0FFF}", "\u115F", "\u1160", "\u3164", "\uFFA0", "\uFFF8", "\u0600", "\u{110BD}", "\u2028", "\u2029"])
      assert.equal(TerminalTextEscaper.hasHiddenCharacters(text), true, JSON.stringify(text));
    for (const text of ["\u034E", "\u17B3", "\u17B6", "\u180A", "\u{1BC9F}", "\u{1D172}", "\u{1D17B}", "\u1161", "\u3163", "\uFFA1", "\u2070"])
      assert.equal(TerminalTextEscaper.hasHiddenCharacters(text), false, JSON.stringify(text));
    assert.equal(TerminalTextEscaper.escape("a\u3164b\u{E0080}"), "a\\u{3164}b\\u{E0080}");
  });

  it("finds a variation selector unless it follows an emoji or a CJK ideograph it applies to", () => {
    for (const text of ["\uFE0F", "a\uFE0F", "a\uFE00", "a\u{E0100}", "x\u{E01EF}", "\u{1F600}\uFE0F\uFE0F"])
      assert.equal(TerminalTextEscaper.hasHiddenCharacters(text), true, JSON.stringify(text));
    for (const text of ["\u2764\uFE0F", "\u{1F600}\uFE0E", "\u845B\u{E0100}", "\u{20000}\u{E01EF}"])
      assert.equal(TerminalTextEscaper.hasHiddenCharacters(text), false, JSON.stringify(text));
  });

  it("keeps only the text and emoji presentation selectors after an emoji, and every variation selector after an ideograph", () => {
    assert.equal(TerminalTextEscaper.escape("\u{1F600}\uFE0F \u{1F600}\uFE0E \u00A9\uFE0F 1\uFE0F\u20E3 #\uFE0F\u20E3"),
      "\u{1F600}\uFE0F \u{1F600}\uFE0E \u00A9\uFE0F 1\uFE0F\u20E3 #\uFE0F\u20E3");
    assert.equal(TerminalTextEscaper.escape("\u{1F600}\uFE00"), "\u{1F600}\\u{FE00}");
    assert.equal(TerminalTextEscaper.escape("\u{1F600}\uFE0D"), "\u{1F600}\\u{FE0D}");
    assert.equal(TerminalTextEscaper.escape("\u{1F600}\u{E0100}"), "\u{1F600}\\u{E0100}");
    assert.equal(TerminalTextEscaper.escape("1\u{E01EF}"), "1\\u{E01EF}");
    assert.equal(TerminalTextEscaper.escape("\u00A9\uFE01"), "\u00A9\\u{FE01}");
    assert.equal(TerminalTextEscaper.escape("\u845B\uFE00\uFE00\u{E0100}"), "\u845B\uFE00\\u{FE00}\\u{E0100}");
    assert.equal(TerminalTextEscaper.escape("\u845B\uFE00 \u845B\uFE0F \u845B\u{E0100} \u{20000}\u{E01EF}"),
      "\u845B\uFE00 \u845B\uFE0F \u845B\u{E0100} \u{20000}\u{E01EF}");
  });

  it("escapes the newer hidden characters by code point and keeps an applied variation selector", () => {
    assert.equal(TerminalTextEscaper.escape("a\uFE0Fb\u206A\uFFF9\uD800"), "a\\u{FE0F}b\\u{206A}\\u{FFF9}\\u{D800}");
    assert.equal(TerminalTextEscaper.escape("\u2764\uFE0F \u845B\u{E0100}"), "\u2764\uFE0F \u845B\u{E0100}");
    assert.equal(TerminalTextEscaper.escapeHidden("a\uFE0F\u2764\uFE0F"), "a\\u{FE0F}\u2764\uFE0F");
    assert.equal(TerminalTextEscaper.escapeUnseen("\u0007a\u{E0100}\uDFFF"), "\\u{0007}a\\u{E0100}\\u{DFFF}");
  });

  it("escapes a character beyond the Basic Multilingual Plane whole, by its code point", () => {
    assert.equal(TerminalTextEscaper.escape("a\u{E0041}b\u2028"), "a\\u{E0041}b\\u{2028}");
    assert.equal(TerminalTextEscaper.escapeHidden("a\\b\u{E0041}\u00AD"), "a\\b\\u{E0041}\\u{00AD}");
  });

  it("escapes controls and hidden characters in text shown as it is, and keeps its backslashes", () => {
    assert.equal(TerminalTextEscaper.escapeUnseen("C:\\a\u0007\u202Eb\u{E0041}"), "C:\\a\\u{0007}\\u{202E}b\\u{E0041}");
    assert.equal(TerminalTextEscaper.escapeUnseen("bash - project 😀"), "bash - project 😀");
  });

  it("escapes backslashes, common controls by name and others by code point", () => {
    assert.equal(TerminalTextEscaper.escape("a\\b\r\n\t"), "a\\\\b\\r\\n\\t");
    assert.equal(TerminalTextEscaper.escape("\u0003\u001b\u007f\u0085"), "\\u{0003}\\u{001B}\\u{007F}\\u{0085}");
    assert.equal(TerminalTextEscaper.escape("x\u202Ey\uFEFF"), "x\\u{202E}y\\u{FEFF}");
  });

  it("leaves other text, emoji included, as it is", () => {
    assert.equal(TerminalTextEscaper.escape("ls -la ~/é 😀"), "ls -la ~/é 😀");
  });
});
