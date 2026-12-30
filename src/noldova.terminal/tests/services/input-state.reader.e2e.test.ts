/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { spawn, type IPty } from "node-pty";
import { afterEach, describe, it, vi } from "vitest";

import { InputState } from "../../src/enums/input-state.ts";
import { InputStateReader } from "../../src/services/input-state.reader.ts";

const started: IPty[] = [];
const folders: string[] = [];
const waiting: { timeout: number; interval: number } = { timeout: 15_000, interval: 20 };

/** A program on a tty of its own, with what it has printed. */
function start(file: string, args: readonly string[]): { readonly pty: IPty; text: string } {
  const program: { readonly pty: IPty; text: string } = { pty: spawn(file, [...args], { cols: 80, rows: 24 }), text: "" };
  program.pty.onData(t => program.text += t);
  started.push(program.pty);
  return program;
}

async function stateOf(pty: IPty): Promise<string> {
  return (await new InputStateReader(process.platform).readAsync([{ pid: pty.pid, looksHidden: false, isSsh: false }])).map(t => t.state).join();
}

afterEach(async () => {
  for (const pty of started.splice(0))
    pty.kill();
  for (const folder of folders.splice(0))
    await rm(folder, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("InputStateReader on real ttys", () => {
  it("sees a passphrase prompt as soon as it shows, and its end once it's answered", async () => {
    const folder: string = await mkdtemp(path.join(tmpdir(), "terminal-input-state-"));
    folders.push(folder);
    const key: string = path.join(folder, "key");
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "made up words", "-f", key]);
    const program = start("/bin/sh", ["-c", "ssh-keygen -y -f \"$0\"; echo over; cat", key]);

    await vi.waitFor(() => assert.match(program.text, /passphrase/u), waiting);
    const asking: string = await stateOf(program.pty);
    program.pty.write("made up words\r");
    await vi.waitFor(() => assert.match(program.text, /over/u), waiting);

    assert.deepEqual([asking, await stateOf(program.pty), program.text.includes("made up")], [InputState.Hidden, InputState.Open, false]);
  });

  it("leaves a shell's prompt and a running command open", async () => {
    const shell = start("/bin/bash", ["--norc", "--noprofile", "-i"]);
    const command = start("/bin/sh", ["-c", "echo ready; cat"]);
    await vi.waitFor(() => assert.match(`${shell.text} ${command.text}`, /[$#] .*ready/su), waiting);

    assert.deepEqual([await stateOf(shell.pty), await stateOf(command.pty)], [InputState.Open, InputState.Open]);
  });

  it("keeps a connection that ssh is still opening apart", async () => {
    const sockets: Socket[] = [];
    const server: Server = createServer(t => sockets.push(t));
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const program = start("/bin/sh", ["-c", "ssh -F /dev/null -p \"$0\" 127.0.0.1; cat", String((server.address() as AddressInfo).port)]);
      await vi.waitFor(() => assert.equal(sockets.length, 1), waiting);

      assert.equal(await stateOf(program.pty), InputState.SigningIn);
    }
    finally {
      for (const socket of sockets)
        socket.destroy();
      server.close();
    }
  });
});
