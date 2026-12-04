/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it } from "vitest";

import { KeyRouter } from "../../../src/app/services/key-router.ts";
import { Resources } from "../../../src/resources.ts";
import { KeyDown } from "../../fixtures/key-down.fixture.ts";

describe("KeyRouter", () => {
  const mac: KeyRouter = new KeyRouter(true, false);
  const windows: KeyRouter = new KeyRouter(false, true);
  const linux: KeyRouter = new KeyRouter(false, false);

  it("keeps Cmd keys for the window on macOS and gives the shell Ctrl keys", () => {
    expect(mac.isForShell(KeyDown.of("k", { metaKey: true }), false, null)).toBe(false);
    expect(mac.isForShell(KeyDown.of("c", { ctrlKey: true }), true, null)).toBe(true);
  });

  it("keeps Ctrl+Shift keys for the window elsewhere and gives the shell plain Ctrl keys", () => {
    expect(linux.isForShell(KeyDown.of("V", { ctrlKey: true, shiftKey: true }), false, null)).toBe(false);
    expect(linux.isForShell(KeyDown.of("c", { ctrlKey: true }), true, null)).toBe(true);
    expect(windows.isForShell(KeyDown.of("c", { ctrlKey: true }), false, null)).toBe(true);
  });

  it("gives the window a key it runs one of the module's commands for, whatever key the person bound, on every system", () => {
    for (const router of [mac, windows, linux])
      expect(router.isForShell(KeyDown.of("j", { ctrlKey: true }), false, "terminal.toggle")).toBe(false);
    expect(linux.isForShell(KeyDown.of("k", { ctrlKey: true }), false, "chats.find")).toBe(true);
    expect(mac.isForShell(KeyDown.of("k", { ctrlKey: true }), false, "chats.find")).toBe(true);
  });

  it("gives the window a key it runs any of Noldova Desktop's 15 shell commands for on every system, and the shell a key of its undo, close tab, back or forward", () => {
    for (const router of [mac, windows, linux]) {
      for (const command of Resources.desktopShellCommands)
        expect(router.isForShell(KeyDown.of("k", { ctrlKey: true }), false, command)).toBe(false);
      expect(router.isForShell(KeyDown.of("z", { ctrlKey: true }), false, "desktop.undo")).toBe(true);
      expect(router.isForShell(KeyDown.of("w", { ctrlKey: true }), false, "desktop.closeTab")).toBe(true);
      expect(router.isForShell(KeyDown.of("ArrowLeft", { altKey: true }), false, "desktop.goBack")).toBe(true);
      expect(router.isForShell(KeyDown.of("ArrowRight", { altKey: true }), false, "desktop.goForward")).toBe(true);
    }
    expect(Resources.desktopShellCommands.size).toBe(15);
  });

  it("gives the window a key it runs a command for that the app named, on every system, until the names change", () => {
    const routers: KeyRouter[] = [new KeyRouter(true, false), new KeyRouter(false, true), new KeyRouter(false, false)];
    for (const router of routers)
      router.leaveToWindow(["desk.maximizeDock"]);
    const named: boolean[] = routers.map(t => t.isForShell(KeyDown.of("m", { ctrlKey: true }), false, "desk.maximizeDock"));
    const other: boolean[] = routers.map(t => t.isForShell(KeyDown.of("k", { ctrlKey: true }), false, "chats.find"));
    for (const router of routers)
      router.leaveToWindow([]);

    expect([named, other, routers.map(t => t.isForShell(KeyDown.of("m", { ctrlKey: true }), false, "desk.maximizeDock"))])
      .toEqual([[false, false, false], [true, true, true], [true, true, true]]);
  });

  it("gives the window a plain Esc only when asked to, and the shell an Esc with a modifier", () => {
    for (const router of [mac, windows, linux])
      expect([
        router.isForShell(KeyDown.of("Escape"), false, null, true),
        router.isForShell(KeyDown.of("Escape"), false, null, false),
        router.isForShell(KeyDown.of("Escape", { altKey: true }), false, null, true),
        router.isForShell(KeyDown.of("Escape", { shiftKey: true }), false, null, true)
      ])
        .toEqual([false, true, true, true]);
  });

  it("keeps Ctrl+C for copying on Windows only while text is selected", () => {
    expect(windows.isForShell(KeyDown.of("c", { ctrlKey: true }), true, null)).toBe(false);
    expect(windows.isForShell(KeyDown.of("c", { ctrlKey: true, altKey: true }), true, null)).toBe(true);
    expect(windows.isForShell(KeyDown.of("x", { ctrlKey: true }), true, null)).toBe(true);
  });

  it("keeps Ctrl+V for pasting on Windows, as Windows Terminal does, and gives it to the shell elsewhere and with Alt", () => {
    expect([windows.isForShell(KeyDown.of("v", { ctrlKey: true }), false, null), windows.isForShell(KeyDown.of("V", { ctrlKey: true }), true, null)])
      .toEqual([false, false]);
    expect(windows.isForShell(KeyDown.of("v", { ctrlKey: true, altKey: true }), false, null)).toBe(true);
    expect([linux.isForShell(KeyDown.of("v", { ctrlKey: true }), false, null), mac.isForShell(KeyDown.of("v", { ctrlKey: true }), false, null)])
      .toEqual([true, true]);
  });

  it("copies with Cmd+C on macOS", () => {
    expect(mac.isCopy(KeyDown.of("c", { metaKey: true }), false)).toBe(true);
    expect(mac.isCopy(KeyDown.of("c", { metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(mac.isCopy(KeyDown.of("c", { metaKey: true, ctrlKey: true }), true)).toBe(false);
    expect(mac.isCopy(KeyDown.of("c", { ctrlKey: true }), true)).toBe(false);
  });

  it("copies with Ctrl+Shift+C elsewhere, and with Ctrl+C on Windows while text is selected", () => {
    expect(linux.isCopy(KeyDown.of("C", { ctrlKey: true, shiftKey: true }), false)).toBe(true);
    expect(linux.isCopy(KeyDown.of("c", { ctrlKey: true }), true)).toBe(false);
    expect(windows.isCopy(KeyDown.of("c", { ctrlKey: true }), true)).toBe(true);
    expect(windows.isCopy(KeyDown.of("c", { ctrlKey: true }), false)).toBe(false);
    expect(windows.isCopy(KeyDown.of("c"), true)).toBe(false);
  });

  it("does not copy with Alt or another key", () => {
    expect(linux.isCopy(KeyDown.of("c", { ctrlKey: true, shiftKey: true, altKey: true }), true)).toBe(false);
    expect(linux.isCopy(KeyDown.of("v", { ctrlKey: true, shiftKey: true }), true)).toBe(false);
  });
});
