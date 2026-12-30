/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { WorkTracker } from "@noldova/desktop.runtime";
import { FakeRuntimePartContext } from "@noldova/desktop.runtime/testing";

import type { IPtySpawner } from "../../src/interfaces/i-pty-spawner.ts";
import { TerminalEvents } from "../../src/models/terminal-events.ts";
import { Resources } from "../../src/resources.ts";
import { CommandDescriber } from "../../src/services/command-describer.ts";
import { CommandPromptFolders } from "../../src/services/command-prompt-folders.ts";
import { CompletionSource } from "../../src/services/completion-source.ts";
import { InheritedEnvironment } from "../../src/services/inherited-environment.ts";
import { LatestEnvironment } from "../../src/services/latest-environment.ts";
import { DatabaseSteps } from "../../src/services/database-steps.ts";
import { SavedTerminals } from "../../src/services/saved-terminals.ts";
import { ShellIntegration } from "../../src/services/shell-integration.ts";
import { ShellLocator } from "../../src/services/shell-locator.ts";
import { SshHosts } from "../../src/services/ssh-hosts.ts";
import { TerminalHistoryFolder } from "../../src/services/terminal-history-folder.ts";
import { TerminalHost } from "../../src/services/terminal-host.ts";
import { FakeCommandRunner } from "./fake-command-runner.fixture.ts";
import { FakeDriveReader } from "./fake-drive-reader.fixture.ts";
import { FakeFileSystemReader } from "./fake-file-system-reader.fixture.ts";
import { FakeFileSystemWriter } from "./fake-file-system-writer.fixture.ts";
import { FakeProcessSignaller } from "./fake-process-signaller.fixture.ts";
import type { FakePtyProcess } from "./fake-pty-process.fixture.ts";
import { FakePtySpawner } from "./fake-pty-spawner.fixture.ts";
import { FakeEventChannel, FakeModuleLog, FakeModuleSettings } from "./fake-runtime-part-context.fixture.ts";
import { MemoryModuleDatabase } from "./memory-module-database.fixture.ts";

export class AgentHostFixture {
  private static readonly created: AgentHostFixture[] = [];
  public readonly spawner: FakePtySpawner = new FakePtySpawner();
  public readonly fileSystem: FakeFileSystemReader = new FakeFileSystemReader();
  public readonly writer: FakeFileSystemWriter = new FakeFileSystemWriter();
  public readonly historyWriter: FakeFileSystemWriter = new FakeFileSystemWriter();
  public readonly signaller: FakeProcessSignaller = new FakeProcessSignaller();
  public readonly log: FakeModuleLog = new FakeModuleLog();
  public readonly exited: FakeEventChannel = new FakeEventChannel();
  public readonly commandAdded: FakeEventChannel = new FakeEventChannel();
  public readonly work: WorkTracker = new WorkTracker(() => undefined);
  public readonly context: FakeRuntimePartContext = new FakeRuntimePartContext();
  public readonly settings: FakeModuleSettings = new FakeModuleSettings();
  public readonly host: TerminalHost;

  public constructor(platform: string = "linux", spawner: IPtySpawner | null = null) {
    this.fileSystem.files.set("/etc/shells", "/bin/bash\n/usr/bin/fish\n");
    this.fileSystem.files.set("/bin/bash", String.empty);
    this.fileSystem.files.set("/usr/bin/fish", String.empty);
    this.fileSystem.folders.add("/work");
    this.context.settings.answer("read", t => this.settings.read(t));
    this.context.answer("beginWork", (description, kind) => this.work.begin(description, undefined, kind));
    this.host = new TerminalHost(
      spawner ?? this.spawner,
      this.fileSystem,
      new ShellIntegration(this.writer, "/tmp", this.log, null, this.settings, "linux"),
      new TerminalHistoryFolder(this.historyWriter, this.fileSystem, this.signaller, "/tmp", 400, this.log),
      new ShellLocator("linux", "x64", { SHELL: "/bin/bash" }, null, this.fileSystem, new FakeCommandRunner(), this.log,
        new SshHosts(this.fileSystem, "/home/agent", this.log)),
      platform,
      "6.8.0",
      new LatestEnvironment(new InheritedEnvironment({ SHELL: "/bin/bash" }), { SHELL: "/bin/bash" }),
      "/home/a",
      this.log,
      new TerminalEvents(new FakeEventChannel(), this.exited, new FakeEventChannel(), new FakeEventChannel(), new FakeEventChannel(), new FakeEventChannel(),
        new FakeEventChannel(), new FakeEventChannel(), new FakeEventChannel(), new FakeEventChannel(), new FakeEventChannel(), new FakeEventChannel(),
        new FakeEventChannel(), this.commandAdded, new FakeEventChannel(), new FakeEventChannel(), new FakeEventChannel(), new FakeEventChannel(), new FakeEventChannel(),
        new FakeEventChannel(), new FakeEventChannel(), new FakeEventChannel()),
      new SavedTerminals(new MemoryModuleDatabase(DatabaseSteps.all), this.log),
      new CompletionSource(this.fileSystem, new FakeCommandRunner(), "linux", "/home/a", this.log, new FakeDriveReader()),
      null,
      new CommandDescriber(new FakeCommandRunner(), this.log),
      this.context,
      new CommandPromptFolders(this.fileSystem, new FakeDriveReader(), new FakeCommandRunner(), undefined));
    AgentHostFixture.created.push(this);
  }

  public static async endLeftAsync(): Promise<void> {
    for (const fixture of AgentHostFixture.created.splice(0)) {
      for (const process of fixture.spawner.spawned)
        process.exitIfRunning();
      await fixture.host.endAllAsync();
    }
  }

  public get process(): FakePtyProcess {
    const process: FakePtyProcess | undefined = this.spawner.spawned.at(-1);
    assert.ok(!Object.isUndefined(process), "Nothing was spawned.");
    return process;
  }

  public async withoutIntegrationAsync<T>(openAsync: () => Promise<T>): Promise<T> {
    this.writer.writeFailure = "The nonce file could not be written.";
    this.writer.writeFailurePath = Resources.nonceFilePrefix;
    try {
      return await openAsync();
    }
    finally {
      this.writer.writeFailure = null;
    }
  }

  public mark(kind: string, value?: string): string {
    return this.markFor(this.process, kind, value);
  }

  public markFor(process: FakePtyProcess, kind: string, value?: string): string {
    const nonce: string = this.writer.nonceFor(this.spawner.environments[this.spawner.spawned.indexOf(process)]);
    return `\u001b]6973;${kind};${nonce}${Object.isUndefined(value) ? String.empty : `;${value}`}\u0007`;
  }
}
