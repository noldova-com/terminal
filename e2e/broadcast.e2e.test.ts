/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Locator } from "playwright";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { NoteRecorder } from "./fixtures/note-recorder.fixture.ts";
import { TerminalApp } from "./fixtures/terminal-app.fixture.ts";

const isMac: boolean = process.platform === "darwin";
const isWindows: boolean = process.platform === "win32";
const WAIT: { readonly timeout: number } = { timeout: 20_000 };
const WARNING: string = "Don't type a secret that shows: each line goes to all at Enter";
/** Asks for a hidden word and says how long the answer was. */
const ASK: string = isWindows ? "$x = Read-Host -AsSecureString 'Password'; \"got $($x.Length)\""
  : "sh -c 'stty -echo; printf \"Password: \"; read -r x; stty echo; echo; echo \"got ${#x}\"'";
/**
 * Asks for a word itself, key by key, and draws something for each character: a star, or the whole line anew with other signs, or nothing. With `choice` it first asks
 * for a single key, shows it, and goes on to the word without Enter once a file named go is there.
 */
const DRAWER: string = `
import { watch } from "node:fs";
import { dirname } from "node:path";
const [, , kind, prompt = "Password: "] = process.argv;
let isChoosing = kind === "choice";
let word = "";
process.stdin.setRawMode(true);
process.stdout.write((kind === "screen" ? "\\x1b[?1049h\\x1b[H" : "") + (isChoosing ? "Go on? " : prompt));
process.stdin.on("data", data => {
  for (const key of data.toString().replace(/\\x1b\\[20[01]~/g, "")) {
    if (isChoosing) {
      isChoosing = false;
      process.stdout.write(key);
      const watcher = watch(dirname(process.argv[1]), (_, name) => {
        if (name !== "go")
          return;
        watcher.close();
        process.stdout.write("\\r\\n" + prompt);
      });
      continue;
    }
    if (key === "\\r" || key === "\\n") {
      process.stdout.write((kind === "screen" ? "\\x1b[?1049l" : "") + "\\r\\ngot " + word.length + "\\r\\n");
      process.exit(0);
    }
    const isBack = key === "\\x7f" || key === "\\b";
    word = isBack ? word.slice(0, -1) : word + key;
    process.stdout.write(kind === "silent" ? "" : kind === "redraw" ? "\\r\\x1b[K> " + "#".repeat(word.length) + " hidden" : isBack ? "\\b \\b" : "*");
  }
});
`;
const HELD_NOTE: string = "Not shared: the line isn't shown";
const MISSED_NOTE: string = "Not shared with 1 terminal";
/** A shell the app knows nothing of, so only what it shows tells. */
const PLAIN_SHELL: string = isWindows ? "cmd /d /k 'prompt plain$G'" : "PS1='plain>' sh";
const has = (program: string): boolean => !isWindows && (process.env["PATH"] ?? String.empty).split(path.delimiter).some(t => existsSync(path.join(t, program)));
const hasPowerShell: boolean = has("pwsh");

describe("Typing into several terminals in the app", () => {
  let app: TerminalApp;

  beforeEach(async () => {
    app = await TerminalApp.createAsync();
    await app.startAsync();
    await app.runAsync("echo tab-one");
    await app.page.keyboard.press(isMac ? "Meta+t" : "Control+Shift+T");
    await app.waitForNewTerminalAsync(2);
    await app.runAsync("echo tab-two");
  });

  afterEach(async ({ task }) => {
    // The reason the app gave, for a failure on a machine nobody looks at.
    if (task.result?.state === "fail")
      console.log(`The status bar at the failure: ${JSON.stringify(await app.page.locator("nol-status-bar").innerText().catch(() => String.empty))}`);
    await app.disposeAsync();
  });

  async function showAsync(index: number, text: string): Promise<void> {
    await app.page.getByRole("tab").nth(index).click();
    await expect.poll(async () => await app.readTextAsync(), WAIT).toContain(text);
  }

  it("reaches the other terminal too, and on Windows says what goes there", async () => {
    await app.runCommandAsync("Broadcast Input to All Terminals");
    if (isWindows)
      await app.page.getByText(WARNING).first().waitFor(WAIT);
    else
      assert.equal(await app.page.getByText(WARNING).count(), 0);
    await app.runAsync("echo for-both");

    await showAsync(0, "tab-one");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^for-both\s*$/mu);
  });

  /** `draws` says that the screen changes at each key. */
  async function answerAsync(ask: string, draws: boolean): Promise<void> {
    await showAsync(0, "tab-one");
    await app.typeAsync(ask);
    await expect.poll(async () => (await app.readTextAsync()).trimEnd(), WAIT).toMatch(/Password:$/u);
    await app.runCommandAsync("Broadcast Input to All Terminals");
    await showAsync(1, "tab-two");
    await app.runAsync("echo typed-elsewhere");
    await showAsync(0, "tab-one");

    await app.terminal.click();
    // One character at a time, and one taken back, so that the app looks again after each thing drawn.
    for (const key of [..."zqzqzqzqzq", "Backspace", "Enter"]) {
      const before: string = await app.readTextAsync();
      await app.page.keyboard.press(key);
      if (draws)
        await expect.poll(async () => await app.readTextAsync(), WAIT).not.toBe(before);
    }
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^got \d+\s*$/mu);
    const asked: string = await app.readTextAsync();
    await app.waitForPromptAsync();
    await app.runAsync("echo shared-again");
    await showAsync(1, "tab-two");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^shared-again\s*$/mu);

    assert.match(asked, /^got 9\s*$/mu);
    const other: string = await app.readTextAsync();
    assert.doesNotMatch(other, /zqz|qzq/u);
    // A single character that came over would stand before the command.
    assert.match(other, /[$%#>]\s*echo shared-again\s*$/mu);
  }

  it("keeps the answer to a password prompt in its own terminal, and what is typed elsewhere out of the prompt, and shares again after it", async () => {
    await answerAsync(ASK, isWindows);
  });

  it.each(["star", "redraw"])("keeps it there too when the program draws something for each character: %s", async kind => {
    const file: string = path.join(app.work, "ask.mjs");
    await writeFile(file, DRAWER);
    await answerAsync(`${isWindows ? "& " : String.empty}"${process.execPath}" "${file}" ${kind}`, true);
  });

  async function drawerAsync(kind: string, prompt: string): Promise<string> {
    const file: string = path.join(app.work, "ask.mjs");
    await writeFile(file, DRAWER);
    return `${isWindows ? "& " : String.empty}"${process.execPath}" "${file}" ${kind} "${prompt}"`;
  }

  /** Starts a program in the first tab, waits for what it shows, and turns the sharing on. */
  async function startSharedAsync(start: string, shows: RegExp): Promise<void> {
    await showAsync(0, "tab-one");
    await app.typeAsync(start);
    await expect.poll(async () => (await app.readTextAsync()).trimEnd(), WAIT).toMatch(shows);
    await app.runCommandAsync("Broadcast Input to All Terminals");
    await app.terminal.click();
  }

  /** Runs a command in the first tab, and finds it alone on its line in the second one: nothing typed before came over. */
  async function findOnlyAsync(command: string, word: string): Promise<void> {
    await app.waitForPromptAsync();
    await app.runAsync(command);
    await showAsync(1, "tab-two");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(new RegExp(`^${word}\\s*$`, "mu"));
    const other: string = await app.readTextAsync();
    assert.match(other, new RegExp(`[$%#>]\\s*${command}\\s*$`, "mu"));
    assert.doesNotMatch(other, /[zq]{2}/u);
  }

  async function pasteAsync(text: string): Promise<void> {
    await app.page.evaluate(t => {
      const data: DataTransfer = new DataTransfer();
      data.setData("text/plain", t);
      document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
    }, text);
  }

  it.each(["star", "redraw", "silent"])("lets nothing out when the prompt has no word for a secret, however fast it's typed: %s", async kind => {
    await startSharedAsync(await drawerAsync(kind, "Say it> "), /^Say it>$/mu);

    await app.page.keyboard.type("zqzqzqzqz");
    await app.page.keyboard.press("Enter");

    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^got 9\s*$/mu);
    await findOnlyAsync("echo the-end", "the-end");
  });

  it("lets nothing of a paste out there, with a line break or without one", async () => {
    await startSharedAsync(await drawerAsync("star", "Say it> "), /^Say it>$/mu);

    await pasteAsync("zqzqzq");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/\*{6}/u);
    await pasteAsync("zqz\n");

    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^got 9\s*$/mu);
    // The paste may have left a line of its own open, which the next Enter ends.
    await app.waitForPromptAsync();
    await app.page.keyboard.press("Enter");
    await findOnlyAsync("echo the-end", "the-end");
  });

  it("shares neither a single key a program takes nor the word it asks for after it, and says so", async () => {
    await startSharedAsync(await drawerAsync("choice", "Say it> "), /^Go on\?$/mu);

    await app.page.keyboard.press("y");
    await expect.poll(async () => (await app.readTextAsync()).trimEnd(), WAIT).toMatch(/^Go on\? y$/mu);
    await writeFile(path.join(app.work, "go"), String.empty);
    await expect.poll(async () => (await app.readTextAsync()).trimEnd(), WAIT).toMatch(/^Say it>$/mu);
    await app.page.keyboard.type("zqzqzqzqz");
    await app.page.keyboard.press("Enter");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^got 9\s*$/mu);
    await app.page.getByText(HELD_NOTE).first().waitFor(WAIT);

    await findOnlyAsync("echo the-end", "the-end");
  });

  it.skipIf(!isMac)("keeps there what a key of the shell's own editor asks for, before any command starts", async () => {
    await showAsync(0, "tab-one");
    await app.runAsync("ask() { read -s -k 9 'x?Say it> '; zle -M \"got ${#x}\"; }; zle -N ask; bindkey '^G' ask");
    await app.page.keyboard.press("Control+g");
    await expect.poll(async () => (await app.readTextAsync()).trimEnd(), WAIT).toMatch(/Say it>$/u);
    await app.runCommandAsync("Broadcast Input to All Terminals");
    await app.terminal.click();

    await app.page.keyboard.type("zqzqzqzqz");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^got 9\s*$/mu);
    await app.page.keyboard.press("Enter");
    // Its key was typed before the sharing was turned on.
    await app.page.getByText("Not shared: the line began before").first().waitFor(WAIT);

    await findOnlyAsync("echo the-end", "the-end");
  });

  it("gives a finished line to no terminal that comes in just before its Enter", async () => {
    await showAsync(0, "tab-one");
    await app.runCommandAsync("Broadcast Input to All Terminals");
    await app.terminal.click();
    await app.page.keyboard.type("echo for-two");
    await app.page.keyboard.press(isMac ? "Meta+t" : "Control+Shift+T");
    await app.waitForNewTerminalAsync(3);
    await showAsync(0, "tab-one");
    await app.terminal.click();
    await app.page.keyboard.press("Enter");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^for-two\s*$/mu);

    await showAsync(1, "tab-two");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^for-two\s*$/mu);
    await app.page.getByRole("tab").nth(2).click();
    await app.page.getByText(MISSED_NOTE).first().waitFor(WAIT);
    await expect.poll(async () => await app.readTextAsync(), WAIT).not.toContain("tab-two");
    assert.doesNotMatch(await app.readTextAsync(), /for-two/u);
  });

  it("gives a line begun before the sharing was turned off and on to no other terminal", async () => {
    await showAsync(0, "tab-one");
    await app.runCommandAsync("Broadcast Input to All Terminals");
    await app.terminal.click();
    await app.page.keyboard.type("echo cut-");
    await app.runCommandAsync("Stop Broadcasting Input");
    await app.runCommandAsync("Broadcast Input to All Terminals");
    await app.terminal.click();
    await app.page.keyboard.type("line");
    await app.page.keyboard.press("Enter");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^cut-line\s*$/mu);

    await findOnlyAsync("echo the-end", "the-end");
    assert.doesNotMatch(await app.readTextAsync(), /cut-/u);
  });

  it("ends no line that is begun in another terminal, says so there, and shares again once Ctrl+C cleared it", async () => {
    await app.terminal.click();
    await app.page.keyboard.type("echo begun");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/echo begun\s*$/u);
    await showAsync(0, "tab-one");
    await app.runCommandAsync("Broadcast Input to All Terminals");
    await app.runAsync("echo first-line");
    await showAsync(1, "tab-two");
    await app.page.getByText(MISSED_NOTE).first().waitFor(WAIT);
    const missed: string = await app.readTextAsync();
    await showAsync(0, "tab-one");
    await app.terminal.click();
    await app.page.keyboard.press("Control+c");
    await app.waitForPromptAsync();
    await app.runAsync("echo the-end");
    await showAsync(1, "tab-two");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^the-end\s*$/mu);

    assert.match(missed, /echo begun\s*$/u);
    assert.doesNotMatch(await app.readTextAsync(), /first-line|^begun/mu);
  });

  // Windows PowerShell takes no paste as text, so there every paste of several lines is kept back.
  it.skipIf(isWindows).each([true, false])("gives a paste of several lines only to a terminal that takes it as text, as this one does: %s", async takesText => {
    if (!takesText) {
      await app.typeAsync(PLAIN_SHELL);
      await expect.poll(async () => (await app.readTextAsync()).trimEnd(), WAIT).toMatch(/plain>$/u);
    }
    await showAsync(0, "tab-one");
    await app.runCommandAsync("Broadcast Input to All Terminals");
    await app.terminal.click();

    await pasteAsync("echo first-line\necho second-line");
    await app.page.keyboard.press("Enter");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^second-line\s*$/mu);

    await showAsync(1, "tab-two");
    if (takesText)
      await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^first-line\s*\nsecond-line\s*$/mu);
    else {
      await app.page.getByText(MISSED_NOTE).first().waitFor(WAIT);
      assert.doesNotMatch(await app.readTextAsync(), /first-line|second-line/u);
    }
  });

  it("goes on sharing at a shell the app knows nothing of, by what it shows, with a key taken back and a paste", async () => {
    await startSharedAsync(PLAIN_SHELL, /plain>$/u);

    await app.page.keyboard.type("echo from-plainx");
    await app.page.keyboard.press("Backspace");
    await pasteAsync("-shell");
    await app.page.keyboard.press("Enter");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^from-plain-shell\s*$/mu);

    await showAsync(1, "tab-two");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^from-plain-shell\s*$/mu);
  });

  it("shares a paste at the shell's prompt", async () => {
    await showAsync(0, "tab-one");
    await app.runCommandAsync("Broadcast Input to All Terminals");
    await app.terminal.click();

    await pasteAsync("echo pasted-both");
    await app.page.keyboard.press("Enter");

    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^pasted-both\s*$/mu);
    await showAsync(1, "tab-two");
    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^pasted-both\s*$/mu);
  });

  it("keeps what is typed in a full-screen program there, says so, and shares again after it", async () => {
    await startSharedAsync(await drawerAsync("screen", "Full> "), /Full>$/u);

    await app.page.keyboard.type("zqzq");
    await app.page.keyboard.press("Enter");
    await app.page.getByText(HELD_NOTE).first().waitFor(WAIT);

    await expect.poll(async () => await app.readTextAsync(), WAIT).toMatch(/^got 4\s*$/mu);
    await findOnlyAsync("echo the-end", "the-end");
  });

  it.skipIf(!has("vim"))("shares again after vim", async () => {
    await startSharedAsync("vim -u NONE -N", /~/u);

    await app.page.keyboard.type("izqzq");
    for (const key of ["Escape", ":", "q", "!", "Enter"])
      await app.page.keyboard.press(key);

    await findOnlyAsync("echo the-end", "the-end");
  });

  it.skipIf(!has("less"))("shares again after less, which ends by a key without Enter, once an Enter began a new line", async () => {
    await writeFile(path.join(app.work, "lines.txt"), "one line\n".repeat(200));
    await startSharedAsync(`less "${path.join(app.work, "lines.txt")}"`, /^one line$/mu);

    await app.page.keyboard.type("jjq");
    await app.waitForPromptAsync();
    await app.page.keyboard.press("Enter");

    await findOnlyAsync("echo the-end", "the-end");
  });

  it.skipIf(!hasPowerShell)("keeps it there too at PowerShell's own prompt outside Windows", async () => {
    await answerAsync("pwsh -NoProfile -Command '$x = Read-Host -AsSecureString Password; \"got $($x.Length)\"'", true);
  });

  /** Puts the two terminals side by side, both sharing, with the cursor in the left one. */
  async function shareSideBySideAsync(start?: string): Promise<{ readonly left: Locator; readonly right: Locator }> {
    await app.runCommandAsync("Split the tab right");
    const terminals: Locator = app.page.locator(".xterm").filter({ visible: true });
    await expect.poll(async () => await terminals.count(), WAIT).toBe(2);
    const left: Locator = terminals.filter({ hasText: "tab-one" }), right: Locator = terminals.filter({ hasText: "tab-two" });
    await expect.poll(async () => ((await left.boundingBox())?.x ?? 0) < ((await right.boundingBox())?.x ?? 0), WAIT).toBe(true);
    if (!Object.isUndefined(start)) {
      await left.click();
      await app.page.keyboard.type(start);
      await app.page.keyboard.press("Enter");
      await expect.poll(async () => await readAsync(left), WAIT).toMatch(/Password:$/u);
    }
    await app.runCommandAsync("Broadcast Input to All Terminals");
    await left.click();
    return { left, right };
  }

  async function readAsync(terminal: Locator): Promise<string> {
    return (await terminal.locator(".xterm-rows").innerText()).replaceAll("\u00a0", " ").trimEnd();
  }

  it("shares a line that takes several rows", async () => {
    const { left, right } = await shareSideBySideAsync();
    const word: string = "long-".repeat(40);

    await app.page.keyboard.type(`echo ${word}; echo the-end`);
    await app.page.keyboard.press("Enter");

    for (const terminal of [left, right])
      await expect.poll(async () => await readAsync(terminal), WAIT).toMatch(/^the-end\s*$/mu);
    assert.ok((await readAsync(right)).replaceAll("\n", String.empty).includes(`echo ${word}; echo the-end`));
  });

  it("shows no note in any frame while two terminals side by side run the same command fifty times", { timeout: 300_000 }, async () => {
    const { left, right } = await shareSideBySideAsync();
    await app.page.keyboard.type(`cd "${app.work}"; echo at-work`);
    await app.page.keyboard.press("Enter");
    // The text that told them apart is about to leave the screen, so from here their places do.
    const places: readonly Locator[] = await Promise.all([left, right].map(async t => app.page.locator(`#${await t.evaluate(e => e.id = `place-${Math.round(e.getBoundingClientRect().x)}`)}`)));
    const showAllAsync = async (text: RegExp): Promise<void> => {
      for (const place of places) {
        await expect.poll(async () => await readAsync(place), WAIT).toMatch(text);
        await expect.poll(async () => await readAsync(place), WAIT).toMatch(/[$%#>]$/u);
      }
    };
    await showAllAsync(/^at-work\s*$/mu);

    await NoteRecorder.startAsync(app.page);
    for (let round: number = 1; round <= 50; round++) {
      await rm(path.join(app.work, `round-${round - 1}.txt`), { force: true });
      await writeFile(path.join(app.work, `round-${round}.txt`), String.empty);
      await app.page.keyboard.type("ls");
      await app.page.keyboard.press("Enter");
      await showAllAsync(new RegExp(`round-${round}\\.txt`, "u"));
    }
    const { frames, notes } = await NoteRecorder.stopAsync(app.page);

    assert.deepEqual(notes.filter(t => t !== WARNING), []);
    assert.ok(frames >= 50, `Only ${frames} frames were read.`);
  });

  it("says in the status bar why an answer to a hidden prompt stays, once a key of it did, and covers and moves no terminal", async () => {
    const { left, right } = await shareSideBySideAsync(ASK);
    const placesAsync = async (): Promise<readonly unknown[]> => [await left.boundingBox(), await right.boundingBox()];
    const before: readonly unknown[] = await placesAsync();
    const note: Locator = app.page.getByText("Not shared: this may be a password");
    await NoteRecorder.startAsync(app.page);
    const early: number = await note.count();

    await app.page.keyboard.type("zqz");
    await note.waitFor(WAIT);
    const during: readonly unknown[] = await placesAsync();
    const shown: { readonly lines: number; readonly isWhole: boolean; readonly isOver: boolean } = await note.evaluate(t => {
      const box: DOMRect = t.getBoundingClientRect();
      const lines: Range = document.createRange();
      lines.selectNodeContents(t);
      return {
        lines: lines.getClientRects().length,
        isWhole: t.scrollWidth <= t.clientWidth && box.bottom <= innerHeight && box.right <= innerWidth,
        isOver: [...document.querySelectorAll(".xterm")].map(e => e.getBoundingClientRect()).some(e => e.left < box.right && box.left < e.right && e.top < box.bottom && box.top < e.bottom)
      };
    });
    await app.page.keyboard.press("Enter");
    await expect.poll(async () => await readAsync(left), WAIT).toMatch(/^got 3\s*\n[^]*[$%#>]$/mu);
    await app.page.keyboard.type("echo the-end");
    await app.page.keyboard.press("Enter");
    await expect.poll(async () => await readAsync(right), WAIT).toMatch(/^the-end\s*$/mu);
    await expect.poll(async () => await note.count(), WAIT).toBe(0);
    const { notes } = await NoteRecorder.stopAsync(app.page);

    assert.deepEqual([early, shown, during, await placesAsync()], [0, { lines: 1, isWhole: true, isOver: false }, before, before]);
    assert.deepEqual(notes.filter(t => t.startsWith("Not shared")), ["Not shared: this may be a password"]);
    assert.doesNotMatch(await readAsync(right), /zq/u);
  });
});
