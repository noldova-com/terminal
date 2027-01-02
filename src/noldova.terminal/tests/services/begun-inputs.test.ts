/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { Resources as ProtocolResources, TerminalShellKind, TerminalSize } from "@noldova/terminal.protocol";
import { afterAll, describe, it } from "vitest";

import { HostedTerminal } from "../../src/models/hosted-terminal.ts";
import { RequestClient } from "../../src/models/request-client.ts";
import { Shell } from "../../src/models/shell.ts";
import { Resources } from "../../src/resources.ts";
import { BegunInputs } from "../../src/services/begun-inputs.ts";
import { ShellInput } from "../../src/services/shell-input.ts";
import { TerminalSession } from "../../src/services/terminal-session.ts";
import { FakePtyProcess } from "../fixtures/fake-pty-process.fixture.ts";
import { SessionRecorder } from "../fixtures/session-recorder.fixture.ts";

describe("BegunInputs", () => {
  const session: TerminalSession = new TerminalSession("s1", "bash", new TerminalSize(80, 24), new FakePtyProcess(), "n1", null, null,
    ProtocolResources.defaultStoredLimit, new SessionRecorder(), Resources.maximumAgentTextLength, TerminalShellKind.Other, false);
  const terminal: HostedTerminal = new HostedTerminal(session, new Shell("bash", "Bash", TerminalShellKind.Bash, "/bin/bash", [], false), "/work", null, false, null, 1);
  const begin = (): ShellInput => new ShellInput(terminal);

  afterAll(async () => session.disposeAsync());

  for (const [name, connection, window, left] of [
    ["a closed window's", 1, 1, ["b", "ab", "ab"]],
    ["all windows' of a closed connection", 1, null, ["b", "b", "ab"]]
  ] as const)
    it(`forgets ${name} begun inputs and keeps the others'`, () => {
      const inputs: BegunInputs = new BegunInputs();
      const clients: readonly RequestClient[] = [new RequestClient(1, 1, true), new RequestClient(1, 2, true), new RequestClient(2, 1, true)];
      for (const client of clients)
        assert.equal(inputs.take("s1", client, "a", true, begin), null);

      inputs.forget(connection, window);

      const ended: readonly (string | null | undefined)[] = clients.map(t => inputs.take("s1", t, "b", false, begin)?.data);
      assert.deepEqual(ended, left);
    });

  it("keeps the shell its first part was for, and begins anew after its last", () => {
    const inputs: BegunInputs = new BegunInputs();
    const client: RequestClient = new RequestClient(1, null, false);
    const first: ShellInput = begin();
    inputs.take("s1", client, "a", true, () => first);

    const whole: ShellInput | undefined = inputs.take("s1", client, "b", false, begin)?.input;
    const next: ShellInput | undefined = inputs.take("s1", client, "c", false, begin)?.input;

    assert.deepEqual([whole === first, next === first], [true, false]);
  });
});
