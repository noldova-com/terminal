import "@noldova/context.core";

import { execFileSync } from "node:child_process";
import timers from "node:timers/promises";

import { type PseudoTerminal, PseudoTerminalRequest } from "@noldova/desktop.runtime";
import * as nodePty from "node-pty";
import { describe, it } from "vitest";

import { SupervisedTerminals } from "../fixtures/supervised-terminals.fixture.ts";

const say = (text: string): void => void process.stderr.write(`PROOF ${text}\n`);
const environment: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((t): t is [string, string] => typeof t[1] === "string"));

describe("WSLPROOF", () => {
  it.each([
    ["wsl.exe login", ["-d", "Proof"]],
    ["wsl.exe exec sh", ["-d", "Proof", "--exec", "/bin/sh", "-i"]]
  ])("reads what %s runs", async (name, args) => {
    const terminals: SupervisedTerminals = await SupervisedTerminals.createAsync();
    let output: string = "";
    try {
      const terminal: PseudoTerminal = await terminals.startAsync(new PseudoTerminalRequest(nodePty, `${process.env["SystemRoot"]}\\System32\\wsl.exe`, args, "C:\\", 120, 30, environment));
      terminal.onOutput(t => void (output += t));
      const readAsync = async (when: string): Promise<void> => {
        for (let i: number = 0; i < 4; i++) {
          const read = await terminal.readForegroundProcessAsync();
          say(`${name}, ${when}: ${JSON.stringify(read === null ? null : { group: read.group, program: read.program, commandLine: read.commandLine })}`);
          await timers.setTimeout(700);
        }
      };
      await timers.setTimeout(6_000);
      await readAsync("at the prompt");
      say(execFileSync("pwsh.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Where-Object Name -match 'wsl|OpenConsole|conhost' | ForEach-Object { \"$($_.ProcessId) <- $($_.ParentProcessId) $($_.Name) $($_.CommandLine)\" }"], { encoding: "utf8" }));
      terminal.write("sleep 6\r");
      await timers.setTimeout(1_000);
      await readAsync("sleep in Linux");
      await timers.setTimeout(3_500);
      terminal.write("/mnt/c/Windows/System32/PING.EXE -n 8 127.0.0.1\r");
      await timers.setTimeout(1_000);
      await readAsync("ping.exe from Linux");
      await timers.setTimeout(6_000);
      await readAsync("back at the prompt");
      say(`${name} output ${JSON.stringify(output.slice(-900))}`);
    }
    finally {
      await terminals.endAsync();
    }
  }, 90_000);
});
