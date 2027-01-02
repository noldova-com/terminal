/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron, type ElectronApplication, type Locator, type Page } from "playwright";
import { expect } from "vitest";

import { AppProcesses } from "../../scripts/services/app-processes.ts";
import { OwnHome } from "./own-home.fixture.ts";

/** How long a page of an app that failed may take to tell what it shows. */
const DESCRIPTION_LIMIT: number = 5_000;
/** The answer that ends what still runs. */
const STOP_AND_QUIT: string = "Stop the work and quit";
const WAIT: { readonly timeout: number; readonly interval: number } = { timeout: 40_000, interval: 100 };

/** The built app with a home and a data folder of its own, driven with the keyboard and the mouse as a person does. */
export class TerminalApp {
  private static readonly prompt: RegExp = /[$%#>]$/u;

  public readonly work: string;
  private readonly base: string;
  public readonly home: OwnHome;
  private readonly personal: Readonly<Record<string, string>>;
  private application: ElectronApplication | undefined;
  /** The app's process, which its application tells no more once it has ended. */
  private program: ChildProcess | undefined;
  private window: Page | undefined;

  private constructor(base: string, home: OwnHome, personal: Readonly<Record<string, string>>) {
    this.base = base;
    this.home = home;
    this.personal = personal;
    this.work = path.join(home.folder, "a folder with spaces, whose path is longer than one row of the terminal in the app's window");
  }

  public get page(): Page {
    if (Object.isUndefined(this.window))
      throw new Error("The app isn't started.");
    return this.window;
  }

  /** The tabs of terminals, and of nothing else, such as Settings. */
  public get terminalTabs(): Locator {
    return this.page.locator("[data-tab-key^='document/terminal.document']");
  }

  public get terminal(): Locator {
    return this.page.locator(".xterm").filter({ visible: true }).last();
  }

  /** `personal` holds variables of the person who runs the tests, which the app must not follow into that person's home. */
  public static async createAsync(personal: Readonly<Record<string, string>> = {}): Promise<TerminalApp> {
    // A short name: macOS starts no shell when the path of the app's socket in this folder has more than 103 characters. The space is there as in many a real path.
    const base: string = await mkdtemp(path.join(await realpath(tmpdir()), "t "));
    const app: TerminalApp = new TerminalApp(base, await OwnHome.createAsync(path.join(base, "home")), personal);
    await app.markAsync(app.home.folder, "home-here");
    return app;
  }

  /** Runs a test's steps on an app of its own, of which nothing is left afterwards, wherever the steps fail. Returns the app, which has ended. */
  public static async useAsync(steps: (app: TerminalApp) => Promise<void>, personal: Readonly<Record<string, string>> = {}): Promise<TerminalApp> {
    const app: TerminalApp = await TerminalApp.createAsync(personal);
    try {
      await steps(app);
    }
    finally {
      await app.disposeAsync();
    }
    return app;
  }

  /** Makes a folder with one file in it, whose name tells which folder a shell is in, whatever its path looks like on the screen. */
  public async markAsync(folder: string, mark: string): Promise<void> {
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, mark), String.empty);
  }

  /** Waits until the shell in front lists a folder's file. */
  public async waitForMarkAsync(mark: string): Promise<void> {
    await this.typeAsync("ls");
    await expect.poll(async () => await this.readTextAsync(), WAIT).toMatch(new RegExp(`(?:^|\\s)${mark}(?:\\s|$)`, "u"));
    await this.waitForPromptAsync();
  }

  public async startAsync(): Promise<void> {
    await this.launchAsync();
    await this.waitForWindowAsync();
    try {
      await this.waitForPromptAsync();
    }
    catch (error) {
      throw new Error(`The app started without a terminal at its prompt. ${await this.describeAsync()}`, { cause: error });
    }
  }

  /** Starts the app while the person's home folder is missing, so no terminal can open. A file is in its place, so no program makes it anew. */
  public async startWithoutHomeAsync(): Promise<void> {
    await writeFile(this.lateHome, String.empty);
    await this.launchAsync({ HOME: this.lateHome, USERPROFILE: this.lateHome });
    await this.waitForWindowAsync();
    await expect.poll(async () => await this.readLogsAsync(), WAIT).toContain("The window opened without a terminal");
  }

  /** Gives the app that was started without it its home folder. */
  public async makeHomeAsync(): Promise<void> {
    await rm(this.lateHome);
    await this.markAsync(this.lateHome, "late-here");
  }

  private get lateHome(): string {
    return path.join(this.base, "late-home");
  }

  /** Starts the app's processes and waits for no window. */
  public async launchAsync(home: Readonly<Record<string, string>> = {}): Promise<void> {
    const root: string = path.resolve("app");
    this.window = undefined;
    this.application = await _electron.launch({
      executablePath: readFileSync(path.join(root, "_build", "development-app", "path.txt"), "utf8").trim(),
      cwd: root,
      env: { ...this.home.environmentFrom({ ...process.env, ...this.personal }), ...home },
      args: [
        path.join(root, "_build", "development-package"), `--data-dir=${path.join(this.base, "data")}`, `--device-dir=${path.join(this.base, "device")}`,
        "--disable-gpu", "--disable-software-rasterizer",
        ...(process.platform === "linux" ? ["--open-sites-without-sandbox", "--password-store=basic"] : []),
        ...(process.platform === "darwin" ? ["--use-mock-keychain"] : [])
      ]
    });
    this.program = this.application.process();
  }

  private async waitForWindowAsync(): Promise<void> {
    this.window = await this.started().firstWindow({ timeout: WAIT.timeout });
  }

  /** Opens another window, as a person does with the key, and goes on in it. Returns the window before. */
  public async openWindowAsync(): Promise<Page> {
    const before: Page = this.page;
    const opened: Promise<Page> = this.started().waitForEvent("window", { timeout: WAIT.timeout });
    await before.keyboard.press("ControlOrMeta+Shift+N");
    this.window = await opened;
    await this.waitForPromptAsync();
    return before;
  }

  /** Goes on in another of the app's windows. */
  public show(window: Page): void {
    this.window = window;
  }

  /** Closes the window as its button does, while another stays open. */
  public async closeWindowAsync(): Promise<void> {
    const closed: Promise<unknown> = this.page.waitForEvent("close", { timeout: WAIT.timeout });
    const window: Awaited<ReturnType<ElectronApplication["browserWindow"]>> = await this.started().browserWindow(this.page);
    await window.evaluate(t => { t.close(); });
    await closed;
  }

  /** Loads the window's page again, and waits for its terminal. */
  public async reloadAsync(): Promise<void> {
    await this.page.reload();
    await this.waitForPromptAsync();
  }

  /** Closes the tab in front. */
  public async closeTabAsync(): Promise<void> {
    const count: number = await this.terminalTabs.count();
    const tab: Locator = this.terminalTabs.first();
    await tab.hover();
    await tab.getByRole("button", { name: /^Close/u }).click();
    await expect.poll(async () => await this.terminalTabs.count(), WAIT).toBe(count - 1);
  }

  /** Types a line into the terminal and waits until the shell is back at its prompt. */
  public async runAsync(line: string): Promise<void> {
    await this.typeAsync(line);
    // A long line goes on in the next row, wherever that breaks it.
    const typed: string = TerminalApp.withoutBlanks(line);
    try {
      await expect.poll(async () => TerminalApp.withoutBlanks(await this.readTextAsync()).includes(typed), WAIT).toBe(true);
      await this.waitForPromptAsync();
    }
    catch (error) {
      throw new Error(`The terminal didn't run "${line}". ${await this.describeAsync()}`, { cause: error });
    }
  }

  /** Types a line into the terminal, and doesn't wait for what it starts. */
  public async typeAsync(line: string): Promise<void> {
    await this.terminal.click();
    await this.page.keyboard.type(line);
    await this.page.keyboard.press("Enter");
  }

  public async waitForPromptAsync(): Promise<void> {
    await this.terminal.waitFor({ timeout: WAIT.timeout });
    await expect.poll(async () => (await this.readTextAsync()).trimEnd(), WAIT).toMatch(TerminalApp.prompt);
  }

  /** Waits for a terminal that was just opened, which makes `count` of them, and for its shell's prompt. */
  public async waitForNewTerminalAsync(count: number): Promise<void> {
    await expect.poll(async () => await this.page.locator(".xterm").count(), WAIT).toBe(count);
    // The tab before stays on the screen until the new one is there.
    await expect.poll(async () => await this.page.locator(".xterm").filter({ visible: true }).count(), WAIT).toBe(1);
    await this.waitForPromptAsync();
  }

  /** Shows a tab and waits for its shell's prompt. */
  public async showTabAsync(index: number): Promise<void> {
    const tab: Locator = this.page.getByRole("tab").nth(index);
    if (await tab.getAttribute("aria-selected") !== "true") {
      const before: Awaited<ReturnType<Locator["elementHandle"]>> = await this.terminal.elementHandle({ timeout: WAIT.timeout });
      await tab.click();
      // The tab before stays on the screen until this one is there.
      await before?.waitForElementState("hidden", { timeout: WAIT.timeout });
    }
    await this.waitForPromptAsync();
  }

  /** Turns Restore terminals at start off, or on again, in Settings, which it closes again: the app would start with Settings in front. */
  public async turnRestoreAsync(isOn: boolean): Promise<void> {
    await this.page.keyboard.press("ControlOrMeta+Comma");
    await this.page.getByRole("treeitem", { name: "Terminal", exact: true }).click();
    const restore: Locator = this.page.getByRole("checkbox", { name: /^Whether a window opens again the terminals/u });
    await restore.click();
    await expect.poll(async () => await restore.isChecked(), WAIT).toBe(isOn);
    const tab: Locator = this.page.getByRole("tab", { name: /Settings/u });
    await tab.hover();
    await tab.getByRole("button", { name: /^Close/u }).click();
    await expect.poll(async () => await tab.count(), WAIT).toBe(0);
    await this.waitForPromptAsync();
  }

  public async readTextAsync(): Promise<string> {
    return (await this.terminal.locator(".xterm-rows").innerText()).replaceAll("\u00a0", " ");
  }

  /** As administrator on Windows, the app keeps its data in a folder of its own beside the person's. */
  private get dataFolder(): string {
    const elevated: string = path.join(this.base, "data-elevated");
    return existsSync(elevated) ? elevated : path.join(this.base, "data");
  }

  /** The folder the app was started on, which it didn't make itself. */
  public get baseFolder(): string {
    return this.base;
  }

  /** Where the module's database and the rest of its own data are. */
  public get moduleFolder(): string {
    return path.join(this.dataFolder, "modules", "terminal");
  }

  /** Quits as the menu does. */
  public async quitAsync(answers: readonly string[]): Promise<void> {
    const application: ElectronApplication = this.started();
    const ended: Promise<void> = this.waitForEndAsync();
    // The app may be gone before it answers.
    void application.evaluate(({ app }) => { app.quit(); }).catch(() => undefined);
    for (const answer of answers)
      await this.answerOf(answer).click();
    await ended;
    this.application = undefined;
    this.program = undefined;
  }

  /** Quits the app when it still runs, and removes its folder. Whatever goes wrong with that, nothing the app started is left running. */
  public async disposeAsync(limit: number = WAIT.timeout): Promise<void> {
    const application: ElectronApplication | undefined = this.application;
    try {
      // Without a window there is nobody to answer what the app asks before it quits.
      if (!Object.isUndefined(application) && !Object.isUndefined(this.window))
        await this.quitWhateverItAsksAsync(application, limit);
    }
    finally {
      this.application = undefined;
      try {
        await AppProcesses.endAsync(this.runningId, this.dataFolder);
      }
      finally {
        await rm(this.base, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
      }
    }
  }

  /** The ids of the app and its runtime. */
  public async readProcessIdsAsync(): Promise<readonly number[]> {
    const runtime: number | null = (await AppProcesses.findRuntimeAsync(this.dataFolder))?.processId ?? null;
    return [this.runningId, runtime].filter(t => !Object.isNull(t));
  }

  /** Makes the app's main process answer nothing any more, as one that hangs. */
  public hang(): void {
    void this.started().evaluate(() => {
      for (;;);
    }).catch(() => undefined);
  }

  // A plain exit leaves the runtime running on Windows, which holds the folder; so it quits as a person does.
  private async quitWhateverItAsksAsync(application: ElectronApplication, limit: number): Promise<void> {
    const ended: Promise<void> = this.waitForEndAsync(limit);
    void application.evaluate(({ app }) => { app.quit(); }).catch(() => undefined);
    for (const answer of [this.closeOfOther, this.answerOf(STOP_AND_QUIT)])
      void answer.click({ timeout: WAIT.timeout }).catch(() => undefined);
    await ended;
  }

  /** The app's process id while it runs, so that it can't be another program's by then. */
  private get runningId(): number | null {
    const program: ChildProcess | undefined = this.program;
    return TerminalApp.isRunning(program) ? program.pid ?? null : null;
  }

  private static isRunning(program: ChildProcess | undefined): program is ChildProcess {
    return !Object.isUndefined(program) && Object.isNull(program.exitCode) && Object.isNull(program.signalCode);
  }

  private static withoutBlanks(text: string): string {
    return text.replaceAll(/\s/gu, String.empty);
  }

  /** An answer to what the app asks before it quits. */
  private answerOf(name: string): Locator {
    return this.page.getByRole("dialog").getByRole("button", { name, exact: true }).last();
  }

  /** What closes another dialog that is still open. Each dialog has a Close, and in what the app asks or says about quitting it keeps the app open. */
  private get closeOfOther(): Locator {
    return this.page.getByRole("dialog")
      .filter({ hasNotText: "can't quit yet", hasNot: this.page.getByRole("button", { name: STOP_AND_QUIT, exact: true }) })
      .getByRole("button", { name: "Close", exact: true })
      .last();
  }

  /** Waits until the app has ended after its quit, and says what it shows when it doesn't end. */
  private async waitForEndAsync(limit: number = WAIT.timeout): Promise<void> {
    const program: ChildProcess | undefined = this.program;
    if (!TerminalApp.isRunning(program))
      return;
    try {
      await once(program, "exit", { signal: AbortSignal.timeout(limit) });
    }
    catch (error) {
      throw new Error(`The app didn't end after it was quit. ${await this.describeAsync()}`, { cause: error });
    }
  }

  /** What a person would see, for a failure on a machine nobody looks at. A page that hangs or goes away tells nothing. */
  private async describeAsync(): Promise<string> {
    const shown: readonly string[] = await Promise.all(this.started().windows().map(async t => await Promise.race([
      t.evaluate(() => `${document.visibilityState}, ${innerWidth}x${innerHeight}, ${document.querySelectorAll(".xterm").length} terminals, the focus in ${document.activeElement?.className}: ${document.body.innerText.slice(0, 600)}`)
        .catch(() => "A page that went away."),
      once(AbortSignal.timeout(DESCRIPTION_LIMIT), "abort").then(() => "A page that doesn't answer.")
    ])));
    return [...shown, await this.readLogsAsync()].join("\n");
  }

  /** The end of each of the app's logs. */
  private async readLogsAsync(): Promise<string> {
    const logs: string = path.join(this.dataFolder, "logs");
    const names: readonly string[] = await readdir(logs).catch(() => []);
    const lines: readonly string[] = await Promise.all(names.map(async t => (await readFile(path.join(logs, t), "utf8").catch(() => String.empty)).slice(-1_500)));
    return lines.join("\n");
  }

  private started(): ElectronApplication {
    if (Object.isUndefined(this.application))
      throw new Error("The app isn't started.");
    return this.application;
  }
}
