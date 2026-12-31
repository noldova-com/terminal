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

const WAIT: { readonly timeout: number; readonly interval: number } = { timeout: 40_000, interval: 100 };

/** The built app with a home and a data folder of its own, driven with the keyboard and the mouse as a person does. */
export class TerminalApp {
  private static readonly prompt: RegExp = /[$%#>]$/u;

  public readonly work: string;
  private readonly base: string;
  private application: ElectronApplication | undefined;
  private window: Page | undefined;

  private constructor(base: string) {
    this.base = base;
    this.work = path.join(base, "home", "work");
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

  public static async createAsync(): Promise<TerminalApp> {
    // A short name: macOS starts no shell when the path of the app's socket in this folder has more than 103 characters.
    const app: TerminalApp = new TerminalApp(await mkdtemp(path.join(await realpath(tmpdir()), "t-")));
    await mkdir(app.work, { recursive: true });
    return app;
  }

  public async startAsync(): Promise<void> {
    await this.launchAsync(process.platform === "win32" ? {} : { HOME: path.join(this.base, "home") });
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
    await expect.poll(async () => await this.readLogsAsync(), WAIT).toContain("The window opened without a terminal");
  }

  /** Gives the app that was started without it its home folder. */
  public async makeHomeAsync(): Promise<void> {
    await rm(this.lateHome);
    await mkdir(this.lateHome);
  }

  private get lateHome(): string {
    return path.join(this.base, "late-home");
  }

  private async launchAsync(home: Readonly<Record<string, string>>): Promise<void> {
    const root: string = path.resolve("app");
    const environment: Record<string, string> = {};
    for (const [name, value] of Object.entries(process.env))
      if (!Object.isUndefined(value) && !/^(?:ELECTRON_RUN_AS_NODE|NODE_OPTIONS|HISTFILE|ZDOTDIR|VITEST.*)$/u.test(name))
        environment[name] = value;
    this.application = await _electron.launch({
      executablePath: readFileSync(path.join(root, "_build", "development-app", "path.txt"), "utf8").trim(),
      cwd: root,
      env: { ...environment, ...home },
      args: [
        path.join(root, "_build", "development-package"), `--data-dir=${path.join(this.base, "data")}`, `--device-dir=${path.join(this.base, "device")}`,
        "--disable-gpu", "--disable-software-rasterizer",
        ...(process.platform === "linux" ? ["--open-sites-without-sandbox", "--password-store=basic"] : []),
        ...(process.platform === "darwin" ? ["--use-mock-keychain"] : [])
      ]
    });
    this.window = await this.application.firstWindow();
  }

  /** Types a line into the terminal and waits until the shell is back at its prompt. */
  public async runAsync(line: string): Promise<void> {
    await this.typeAsync(line);
    await expect.poll(async () => (await this.readTextAsync()).includes(line), WAIT).toBe(true);
    await this.waitForPromptAsync();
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

  /** Turns Restore terminals at start off in Settings. */
  public async turnRestoreOffAsync(): Promise<void> {
    await this.page.keyboard.press("ControlOrMeta+Comma");
    await this.page.getByRole("treeitem", { name: "Terminal", exact: true }).click();
    const restore: Locator = this.page.getByRole("checkbox", { name: /^Whether a window opens again the terminals/u });
    await restore.click();
    await expect.poll(async () => await restore.isChecked(), WAIT).toBe(false);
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
    const ended: Promise<void> = this.waitForEndAsync(application);
    // The app may be gone before it answers.
    void application.evaluate(({ app }) => { app.quit(); }).catch(() => undefined);
    for (const answer of answers)
      await this.answerOf(answer).click();
    await ended;
    this.application = undefined;
  }

  public async disposeAsync(): Promise<void> {
    if (!Object.isUndefined(this.application)) {
      const ended: Promise<void> = this.waitForEndAsync(this.application);
      // A plain exit leaves the runtime running on Windows, which holds the folder; so it quits as a person does, whatever it asks.
      void this.application.evaluate(({ app }) => { app.quit(); }).catch(() => undefined);
      for (const answer of ["Close", "Stop the work and quit"])
        void this.answerOf(answer).click({ timeout: WAIT.timeout }).catch(() => undefined);
      await ended;
    }
    this.application = undefined;
    await rm(this.base, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }

  /** An answer to what the app asks before it quits. Its notice that it can't quit yet has a Close too, which would keep it open. */
  private answerOf(name: string): Locator {
    return this.page.getByRole("dialog").filter({ hasNotText: "can't quit yet" }).getByRole("button", { name, exact: true }).last();
  }

  /** Waits until the app has ended after its quit, and says what it shows when it doesn't end. */
  private async waitForEndAsync(application: ElectronApplication): Promise<void> {
    const program: ChildProcess = application.process();
    if (!Object.isNull(program.exitCode) || !Object.isNull(program.signalCode))
      return;
    try {
      await once(program, "exit", { signal: AbortSignal.timeout(WAIT.timeout) });
    }
    catch (error) {
      const shown: string = await this.describeAsync();
      program.kill();
      throw new Error(`The app didn't end after it was quit. ${shown}`, { cause: error });
    }
  }

  /** What a person would see, for a failure on a machine nobody looks at. */
  private async describeAsync(): Promise<string> {
    const windows: readonly Page[] = this.started().windows();
    const shown: readonly string[] = await Promise.all(windows.map(async t => await t.evaluate(() =>
      `${document.visibilityState}, ${innerWidth}x${innerHeight}, ${document.querySelectorAll(".xterm").length} terminals: ${document.body.innerText.slice(0, 600)}`)));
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
