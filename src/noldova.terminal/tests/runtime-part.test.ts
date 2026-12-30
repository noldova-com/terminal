/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";
import { chmod, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { release, tmpdir } from "node:os";

import { ArgumentException } from "@noldova/context.exceptions";
import { ShellClients } from "@noldova/desktop.protocol";
import { type IMethodHandler, PermissionDecision, RequestContext, ToolFailure, ToolFailureCode, ToolResult, type ToolSession } from "@noldova/desktop.runtime";
import { RuntimeTerminalOwners, TerminalNames } from "@noldova/terminal.protocol";
import { afterEach, describe, it, type MockInstance, vi } from "vitest";

import { RuntimePart, SystemRequirement, UnsupportedSystemException } from "../src/api/index.ts";
import { HostEndedException } from "../src/exceptions/host-ended.exception.ts";
import { SystemShortfall } from "../src/models/system-shortfall.ts";
import { AgentTerminals } from "../src/services/agent-terminals.ts";
import { DatabaseSteps } from "../src/services/database-steps.ts";
import { InheritedEnvironment } from "../src/services/inherited-environment.ts";
import { MacEnvironment } from "../src/services/mac-environment.ts";
import { ShellEnvironment } from "../src/services/shell-environment.ts";
import { SystemRequirements } from "../src/services/system-requirements.ts";
import { TerminalHistoryFolder } from "../src/services/terminal-history-folder.ts";
import { TerminalOwnerService } from "../src/services/terminal-owner.service.ts";
import { FakePermissionRequests } from "./fixtures/fake-permission-requests.fixture.ts";
import { FakeModuleLog, FakeRuntimePartContext } from "./fixtures/fake-runtime-part-context.fixture.ts";
import { ModuleDeclarations } from "./fixtures/module-declarations.fixture.ts";
import { type IModuleFile, type ISettingsFile, ModuleFiles } from "./fixtures/module-files.fixture.ts";
import { RuntimePartContexts } from "./fixtures/runtime-part-contexts.fixture.ts";
import { createBindings, SCOPE } from "./fixtures/tool-call-contexts.fixture.ts";

describe("RuntimePart", () => {
  const contexts: RuntimePartContexts = new RuntimePartContexts();

  afterEach(async () => {
    vi.restoreAllMocks();
    await contexts.endAsync();
  });

  it("registers every terminal method and declares every terminal event", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    const part: RuntimePart = new RuntimePart();

    await part.activateAsync(context);

    assert.deepEqual([...context.methods.keys()], [
      "terminal.machineList", "terminal.machineUser", "terminal.machineSave", "terminal.machineRemove", "terminal.machineSection", "terminal.shells", "terminal.open", "terminal.close", "terminal.restart", "terminal.elevate", "terminal.sessions", "terminal.attach",
      "terminal.input", "terminal.resize", "terminal.ack", "terminal.visibility", "terminal.detach", "terminal.lines",
      "terminal.restore", "terminal.closeOwner", "terminal.launch", "terminal.run", "terminal.runOutput", "terminal.windowStarted",
      "terminal.showOwner", "terminal.rename", "terminal.complete", "terminal.findCommands", "terminal.describe",
      "terminal.commandChanges", "terminal.changeDiff", "terminal.write", "terminal.undo", "terminal.changeFolder",
      "terminal.commandOutput", "terminal.findCommand", "terminal.clearText", "terminal.commandList", "terminal.currentFolder", "terminal.machinesOpen", "terminal.machineSettings", "terminal.aiState", "terminal.aiGet", "terminal.aiStopGetting", "terminal.aiRemove", "terminal.aiAsk", "terminal.diskRoom", "terminal.inputStates", "terminal.inputShared", "terminal.enterLine"
    ]);
    assert.deepEqual([...context.events.keys()], [
      "terminal.output", "terminal.exited", "terminal.restarted", "terminal.titleChanged", "terminal.cwdChanged", "terminal.detached", "terminal.closed",
      "terminal.opened", "terminal.launchCommandEnded", "terminal.runOpened", "terminal.runEnded", "terminal.renamed", "terminal.moved",
      "terminal.commandAdded", "terminal.commandRecorded", "terminal.commandStarted", "terminal.outputStarted", "terminal.outputPrinted", "terminal.commandEnded",
      "terminal.promptStarted", "terminal.screenChanged", "terminal.shellsChanged", "terminal.aiChanged", "terminal.diskRoomChanged"
    ]);
    await part.deactivateAsync();
  });

  it("declares in module.json exactly the methods it registers, the events it declares and the tools it registers, its pseudo-terminals, and withdraws the tools at deactivation", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    const part: RuntimePart = new RuntimePart();
    await part.activateAsync(context);

    assert.equal(ModuleDeclarations.moduleFieldOf("pseudoTerminals"), true);

    assert.deepEqual(ModuleDeclarations.contributedOf("methods"), [...context.methods.keys()]);
    assert.deepEqual([...context.events.keys()].sort(), [...ModuleDeclarations.contributedOf("events")].sort());
    assert.deepEqual([...context.events.keys()].sort(), [...TerminalNames.events, "terminal.aiChanged", "terminal.diskRoomChanged"].sort());
    assert.deepEqual(context.tools.openSession(SCOPE, createBindings()).listTools().map(t => t.name), ModuleDeclarations.contributedOf("tools"));
    await part.deactivateAsync();
    assert.deepEqual(context.tools.openSession(SCOPE, createBindings()).listTools(), []);
  });

  it("asks the app's answerer through Noldova Desktop before a tool acts, acts on none it denies, and lists terminals without asking", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    const permissions: FakePermissionRequests = new FakePermissionRequests();
    context.registry.permissions.registerAnswerer("app", permissions, new FakeModuleLog());
    permissions.answerNext(PermissionDecision.Denied);
    const part: RuntimePart = new RuntimePart();
    await part.activateAsync(context);
    const session: ToolSession = context.tools.openSession(SCOPE, createBindings());

    const listed: ToolResult | ToolFailure = await session.callAsync("terminal_list", {});
    const opened: ToolResult | ToolFailure = await session.callAsync("terminal_open", {});

    assert.deepEqual(listed instanceof ToolResult ? listed.structured : listed, { terminals: [] });
    assert.deepEqual(opened instanceof ToolFailure ? [opened.code, opened.moduleCode] : opened, [ToolFailureCode.Denied, null]);
    assert.deepEqual(permissions.questions.map(t => [t.module, t.session, t.request.action]), [["terminal", "session-1", "terminal.open"]]);
    await part.deactivateAsync();
  });

  it("declares Font size in settings.json: 12 pixels by default, from 8 to 32 in steps of 1, for this device, on the Terminal page", () => {
    assert.deepEqual(ModuleDeclarations.settingOf("terminal.fontSize"), {
      name: "terminal.fontSize",
      title: "Font size",
      description: "The size of the text in every terminal, in pixels. No text size under Appearance changes it.",
      type: { kind: "Number", minimum: 8, maximum: 32, step: 1 },
      default: 12,
      locality: "Device",
      scopes: [],
      page: "Terminal",
      group: "Terminal"
    });
  });

  it("declares Window commands in settings.json: none by default, a list of names, shared, on the Terminal page, only in an app that names it", () => {
    const declaration: ISettingsFile = ModuleFiles.readSettings();
    const module: IModuleFile = ModuleFiles.readModule();

    assert.deepEqual([declaration.settings.find(t => t.name === "terminal.windowCommands"), module.contributes.settings.includes("terminal.windowCommands")], [{
      name: "terminal.windowCommands",
      title: "Window commands",
      description: "Commands, by name, whose keys go to the window rather than the shell while a terminal has the focus, such as an app's command that maximizes its dock. None by default.",
      type: { kind: "List", maxLength: 200 },
      default: [],
      locality: "Shared",
      scopes: [],
      page: "Terminal",
      group: "Terminal",
      shownWith: "SettingDefault"
    }, true]);
  });

  it("declares Suggest earlier commands in settings.json: on by default, shared, since the runtime reads it, on the Terminal page", () => {

    assert.deepEqual(ModuleDeclarations.settingOf("terminal.suggestions"), {
      name: "terminal.suggestions",
      title: "Suggest earlier commands",
      description: "Whether a terminal shows the rest of an earlier command in grey as you type at a bash, zsh or PowerShell prompt. \u2192 or End at the line's end takes it.",
      type: { kind: "Boolean" },
      default: true,
      locality: "Shared",
      scopes: [],
      page: "Terminal",
      group: "Terminal"
    });
    assert.ok(ModuleDeclarations.contributedOf("settings").includes("terminal.suggestions"));
  });

  it("declares Color typed commands in settings.json: on by default, shared, on the Terminal page", () => {

    assert.deepEqual(ModuleDeclarations.settingOf("terminal.commandColors"), {
      name: "terminal.commandColors",
      title: "Color typed commands",
      description: "Whether a terminal colors the command you type at a bash, zsh or PowerShell prompt: its name, options, strings, paths, variables, operators, keywords and comments. Text the shell colors itself keeps its own colors.",
      type: { kind: "Boolean" },
      default: true,
      locality: "Shared",
      scopes: [],
      page: "Terminal",
      group: "Terminal"
    });
    assert.ok(ModuleDeclarations.contributedOf("settings").includes("terminal.commandColors"));
  });

  it("declares Use Noldova's date and time format in the shell in settings.json: off by default, shared, on the Terminal page", () => {

    assert.deepEqual(ModuleDeclarations.settingOf("terminal.shellDateFormat"), {
      name: "terminal.shellDateFormat",
      title: "Use Noldova's date and time format in the shell",
      description: "New PowerShell tabs show dates, as in ls and Get-Date, in your date and time formats, and so does ls -l in bash and zsh on Linux. It doesn't cover cmd's dir, ls on macOS, or programs that format dates themselves. Scripts that read dates as text, such as with [datetime]::Parse, may read them differently than in other terminals. Tabs already open keep their format.",
      type: { kind: "Boolean" },
      default: false,
      locality: "Shared",
      scopes: [],
      page: "Terminal",
      group: "Terminal"
    });
    assert.ok(ModuleDeclarations.contributedOf("settings").includes("terminal.shellDateFormat"));
  });

  it("declares Complete with a list in settings.json: on by default, shared, on the Terminal page", () => {

    assert.deepEqual(ModuleDeclarations.settingOf("terminal.completionList"), {
      name: "terminal.completionList",
      title: "Complete with a list",
      description: "Whether Tab at a bash, zsh or PowerShell prompt opens a list of what can follow: files, folders, commands, branches, scripts and a command's options. Turned off, Tab goes to the shell, which completes as it does on its own.",
      type: { kind: "Boolean" },
      default: true,
      locality: "Shared",
      scopes: [],
      page: "Terminal",
      group: "Terminal"
    });
    assert.ok(ModuleDeclarations.contributedOf("settings").includes("terminal.completionList"));
  });

  it("declares Open clicked links in settings.json: in the person's own browser by default, shared, on the Terminal page", () => {

    assert.deepEqual(ModuleDeclarations.settingOf("terminal.linkClick"), {
      name: "terminal.linkClick",
      title: "Open clicked links",
      description: "Where a link you Ctrl+click in a terminal opens, Cmd+click on macOS. Sign-in links that tools print need your own browser, where you're signed in.",
      type: { kind: "Choice", options: [{ value: "System", title: "In your browser" }, { value: "InApp", title: "In the app's browser" }] },
      default: "System",
      locality: "Shared",
      scopes: [],
      page: "Terminal",
      group: "Terminal",
      shownWith: "BrowserModule"
    });
    assert.ok(ModuleDeclarations.contributedOf("settings").includes("terminal.linkClick"));
  });

  it("declares Restore terminals at start in settings.json: on by default, shared, on the Terminal page", () => {
    const declaration: ISettingsFile = ModuleFiles.readSettings();
    const module: IModuleFile = ModuleFiles.readModule();

    assert.deepEqual(declaration.settings.find(t => t.name === "terminal.restoreTerminals"), {
      name: "terminal.restoreTerminals",
      title: "Restore terminals at start",
      description: "Whether a window opens again the terminals you left open when the app last closed, and their tabs after a reload.",
      type: { kind: "Boolean" },
      default: true,
      locality: "Shared",
      scopes: [],
      page: "Terminal",
      group: "Terminal"
    });
    assert.ok(module.contributes.settings.includes("terminal.restoreTerminals"));
  });

  it("declares Keep shells running in settings.json: off by default, on this device only, on the Terminal page", () => {
    const declaration: ISettingsFile = ModuleFiles.readSettings();
    const module: IModuleFile = ModuleFiles.readModule();

    assert.deepEqual(declaration.settings.find(t => t.name === "terminal.keepShells"), {
      name: "terminal.keepShells",
      title: "Keep shells running through a restart",
      description: "While the app or its window restarts, each terminal's shell keeps running, and its tab comes back with what's on its screen. Quitting the app ends them.",
      type: { kind: "Boolean" },
      default: false,
      locality: "Device",
      scopes: [],
      page: "Terminal",
      group: "Terminal"
    });
    assert.ok(module.contributes.settings.includes("terminal.keepShells"));
  });

  it("keeps nothing in the module's folder with the module's own settings, and makes a private folder once one of them asks for it", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    for (const { name, default: value } of ModuleFiles.readSettings().settings)
      context.settings.values.set(name, value);
    const part: RuntimePart = new RuntimePart();

    await part.activateAsync(context);
    const before: readonly string[] = await readdir(context.moduleFolder);
    context.settings.change("terminal.keepOutput", true);
    await vi.waitFor(async () => assert.deepEqual(await readdir(context.moduleFolder), ["output"]));

    assert.deepEqual(before, []);
    await part.deactivateAsync();
  });

  it.skipIf(process.platform === "win32")("closes the module's folder, where its database is, to the computer's other users", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    await chmod(context.moduleFolder, 0o755);
    const part: RuntimePart = new RuntimePart();

    await part.activateAsync(context);

    assert.equal((await stat(context.moduleFolder)).mode & 0o777, 0o700);
    await part.deactivateAsync();
  });

  it.each([true, false])("keeps the period of undo's commands at a start with undo on, and begins a new one with it off: %s", async isOn => {
    const context: FakeRuntimePartContext = contexts.create();
    const folder: string = path.join(context.moduleFolder, "undo-commands");
    const file: string = path.join(folder, "period");
    const id: string = "11111111-1111-4111-8111-111111111111";
    const kept: string = JSON.stringify({ id, takesOlder: false, cutoff: "2026-01-01T00:00:00.000Z", days: 14 });
    await mkdir(folder, { recursive: true });
    await writeFile(file, kept);
    context.settings.values.set("terminal.undoChanges", isOn);
    const part: RuntimePart = new RuntimePart();

    await part.activateAsync(context);
    const now: string = await readFile(file, "utf8");
    await part.deactivateAsync();

    assert.equal((JSON.parse(now) as { id: string }).id === id, isOn);
  });

  it("lets go, as it starts, of the shells an earlier run kept that no kept terminal names", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    context.lastingKeys.push("stray");
    const part: RuntimePart = new RuntimePart();

    await part.activateAsync(context);

    await vi.waitFor(() => assert.deepEqual(context.forgottenKeys, ["stray"]));
    await part.deactivateAsync();
  });

  it("keeps the person's terminals in the module's database for the next run", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    const part: RuntimePart = new RuntimePart();
    await part.activateAsync(context);
    const handler: IMethodHandler | undefined = context.methods.get("terminal.restore");

    assert.equal(part.migrations, DatabaseSteps.all);
    assert.ok(!Object.isUndefined(handler));
    assert.equal(await handler.handleAsync(new RequestContext(ShellClients.mainProcess, { size: { cols: 80, rows: 24 }, shellId: null, storedLimit: 104_857_600 }, new AbortController().signal, 1, 1)), null);
    assert.deepEqual(context.database.statements, []);
    await part.deactivateAsync();
  });

  it("publishes the owners service, which forgets an owner's kept terminals with no window open", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    context.database.run("INSERT INTO terminals (session_id, shell_id, folder, is_panel_terminal, owner, position) VALUES ('s1', 'bash', '/work', 0, 'example.chat/42', 1)");
    context.database.run("INSERT INTO terminals (session_id, shell_id, folder, is_panel_terminal, owner, position) VALUES ('s2', 'bash', '/work', 0, NULL, 2)");
    const part: RuntimePart = new RuntimePart();
    await part.activateAsync(context);
    const service: object | undefined = context.services.get("terminal.owners");

    assert.deepEqual([...context.services.keys()], ["terminal.owners"]);
    assert.ok(service instanceof TerminalOwnerService);
    await service.closeAsync("example.chat/42");
    await assert.rejects(service.closeAsync(" "), (error: unknown) => error instanceof ArgumentException && error.parameterName === "owner");

    assert.deepEqual(context.database.readAll("SELECT session_id FROM terminals").map(t => t["session_id"]), ["s2"]);
    assert.deepEqual(context.events.get("terminal.closed")?.published, []);
    await part.deactivateAsync();
    await assert.rejects(service.closeAsync("example.chat/42"), (error: unknown) => error instanceof HostEndedException);
  });

  it("publishes the owners service as the RuntimeTerminalOwners contract an app's runtime part checks it against, from the copy of terminal-protocol both load", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    const part: RuntimePart = new RuntimePart();
    await part.activateAsync(context);
    const service: object | undefined = context.services.get("terminal.owners");
    const read = <T extends object>(name: string, type: abstract new (...args: never[]) => T): T => {
      const published: object | undefined = context.services.get(name);
      assert.ok(published instanceof type, `${name} is not a ${type.name}`);
      return published;
    };

    assert.ok(service instanceof RuntimeTerminalOwners);
    const owners: RuntimeTerminalOwners = read("terminal.owners", RuntimeTerminalOwners);
    owners.bindAgentSession("session-1", "example.chat/42");
    owners.unbindAgentSession("session-1");
    await owners.closeAsync("example.chat/42");

    assert.equal(owners, service);
    await part.deactivateAsync();
  });

  it("ends the agents' terminals, which waits for their log files, at deactivation, once", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    const ended: MockInstance<AgentTerminals["endAllAsync"]> = vi.spyOn(AgentTerminals.prototype, "endAllAsync");
    const part: RuntimePart = new RuntimePart();
    await part.activateAsync(context);

    await part.deactivateAsync();
    await part.deactivateAsync();

    assert.equal(ended.mock.calls.length, 1);
  });

  it("answers a method through its handler", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    const part: RuntimePart = new RuntimePart();
    await part.activateAsync(context);
    const handler: IMethodHandler | undefined = context.methods.get("terminal.sessions");

    assert.ok(!Object.isUndefined(handler));
    assert.deepEqual(await handler.handleAsync(new RequestContext("test", null, new AbortController().signal, 1)), { sessions: [] });
    await part.deactivateAsync();
  });

  it("hears Noldova Desktop's closures of windows and connections", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    const part: RuntimePart = new RuntimePart();
    await part.activateAsync(context);

    await context.closeClientAsync(1, 1);
    await context.closeClientAsync(1, null);

    assert.equal(context.activeCallsOf("onClientClosed").length, 1);
    await part.deactivateAsync();
  });

  it("checks this system's minimums, and reads the shells' environment for this process's platform, variables and locale", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    const shortfall: MockInstance<typeof SystemRequirements.findShortfall> = vi.spyOn(SystemRequirements, "findShortfall");
    const environment: MockInstance<typeof ShellEnvironment.create> = vi.spyOn(ShellEnvironment, "create");
    const part: RuntimePart = new RuntimePart();

    await part.activateAsync(context);
    await part.deactivateAsync();

    assert.deepEqual(shortfall.mock.calls.map(t => [t[0], t[1], Object.isObject(t[2])]), [[process.platform, release(), true]]);
    assert.deepEqual(environment.mock.calls.map(t => [t[0], t[1], t[3], t[4], t[5]]),
      [[process.platform, process.env, context.log, Intl.DateTimeFormat().resolvedOptions().locale, MacEnvironment.hasSystemLocaleAsync]]);
  });

  it("refuses to start on a system below its minimums, and logs why", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    vi.spyOn(SystemRequirements, "findShortfall").mockReturnValue(new SystemShortfall(SystemRequirement.Glibc, "2.27"));
    const part: RuntimePart = new RuntimePart();
    const message: string = "The terminal module needs glibc 2.28 or later for its pseudo-terminal library; this system has glibc 2.27.";

    await assert.rejects(part.activateAsync(context), (error: unknown) => {
      assert.ok(error instanceof UnsupportedSystemException);
      assert.deepEqual([error.requirement, error.found, error.message], [SystemRequirement.Glibc, "2.27", message]);
      return true;
    });

    assert.deepEqual(context.log.callsOf("write"), [[message]]);
    assert.equal(context.methods.size, 0);
    await part.deactivateAsync();
  });

  it("starts the shells' environment, whose programs start through the part's context, when it activates and ends it when it deactivates", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    const environment: InheritedEnvironment = new InheritedEnvironment({});
    const start: MockInstance<() => void> = vi.spyOn(environment, "start");
    const end: MockInstance<() => void> = vi.spyOn(environment, "end");
    const { promise: exited, resolve: onExit } = Promise.withResolvers<string>();
    vi.spyOn(ShellEnvironment, "create").mockImplementation((_platform, _variables, tools) => {
      assert.equal(tools.temporaryFolder, tmpdir());
      tools.starter.start(process.execPath, ["-e", "process.exit(0);"], { onLine: () => undefined, onExit });
      return environment;
    });
    const part: RuntimePart = new RuntimePart();

    await part.activateAsync(context);
    assert.deepEqual([start.mock.calls.length, end.mock.calls.length], [1, 0]);
    await exited;
    await part.deactivateAsync();

    assert.deepEqual([start.mock.calls.length, end.mock.calls.length], [1, 1]);
    assert.deepEqual(context.requests.map(t => t.program).filter(t => t === process.execPath), [process.execPath]);
  });

  it("makes the stored lines' folder when it activates, before any terminal opens, and removes it when it deactivates", async () => {
    const start: MockInstance<() => void> = vi.spyOn(TerminalHistoryFolder.prototype, "start");
    const remove: MockInstance<() => Promise<void>> = vi.spyOn(TerminalHistoryFolder.prototype, "removeAsync");
    const part: RuntimePart = new RuntimePart();

    await part.activateAsync(contexts.create());
    const counts: readonly number[] = [start.mock.calls.length, remove.mock.calls.length];
    await part.deactivateAsync();

    assert.deepEqual([counts, remove.mock.calls.length], [[1, 0], 1]);
  });

  it("ends the shells' environment and removes the stored lines' folder when its activation fails after starting them", async () => {
    const context: FakeRuntimePartContext = contexts.create();
    context.answer("declareEvent", () => {
      throw new Error("No events here.");
    });
    const environment: InheritedEnvironment = new InheritedEnvironment({});
    const start: MockInstance<() => void> = vi.spyOn(environment, "start");
    const end: MockInstance<() => void> = vi.spyOn(environment, "end");
    const remove: MockInstance<() => Promise<void>> = vi.spyOn(TerminalHistoryFolder.prototype, "removeAsync");
    vi.spyOn(ShellEnvironment, "create").mockReturnValue(environment);
    const part: RuntimePart = new RuntimePart();

    await assert.rejects(part.activateAsync(context), { message: "No events here." });

    assert.deepEqual([start.mock.calls.length, end.mock.calls.length, remove.mock.calls.length], [1, 1, 1]);
    assert.deepEqual([...context.methods.keys()], []);
    await part.deactivateAsync();
    assert.equal(end.mock.calls.length, 1);
  });

  it("deactivates when it was never activated, and twice", async () => {
    const part: RuntimePart = new RuntimePart();

    await part.deactivateAsync();
    await part.activateAsync(contexts.create());
    await part.deactivateAsync();
    await part.deactivateAsync();
  });
});
