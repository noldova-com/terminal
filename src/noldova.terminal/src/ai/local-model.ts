/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

import { PinnedDownload, type PinnedFile } from "./pinned-download.ts";

type Engine = { readonly program: ChildProcess; readonly folder: string; readonly socket: string };

export type ModelMessage = { readonly role: "system" | "user" | "assistant"; readonly content: string };

/**
 * The model on this Mac. Its engine has no network, is reached by a socket in a folder only this person can open, and writes no log.
 * It starts with the first question, and ends when nobody asked for a while.
 */
export class LocalModel {
  private static readonly engine: PinnedFile = {
    address: "https://github.com/ggml-org/llama.cpp/releases/download/b13368/llama-b13368-bin-macos-arm64.tar.gz",
    sha256: "615d610946ca893197d29d6fe4fced29db4a65aafc06c6883617902cdf8b066c",
    bytes: 17_629_551
  };
  private static readonly model: PinnedFile = {
    address: "https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF/resolve/8d43d974efc48399cb58957ad49c8b26bf5a109c/Qwen3.5-4B-Q4_K_M.gguf",
    sha256: "217002fa8008ef4fc6d548353a3aebef055a96e6ff8e0e2c0953ef8254a89c14",
    bytes: 3_032_091_584
  };
  /** A sandbox of macOS without a network: no connection, no question for an address, and no link that another app would open. */
  private static readonly box: string = "(version 1)(allow default)(deny network* (remote ip))(deny network* (local ip))"
    + "(deny network-outbound (literal \"/private/var/run/mDNSResponder\"))(deny mach-lookup (global-name \"com.apple.dnssd.service\"))(deny lsopen)";
  /** Ends the engine when the app ends, however that happens: its end closes the input. */
  private static readonly keeper: string = "\"$@\" </dev/null & engine=$!; trap 'kill $engine 2>/dev/null; exit' TERM; cat >/dev/null; kill $engine 2>/dev/null";
  private static readonly idleMilliseconds: number = 5 * 60_000;
  private static readonly startMilliseconds: number = 60_000;
  private static readonly tryMilliseconds: number = 50;
  private static readonly thinkingTokens: number = 300;
  private static readonly answerTokens: number = 250;
  private readonly folder: string;
  private readonly engineFolder: string;
  private readonly modelFile: string;
  private running: Engine | null = null;
  private starting: Promise<Engine> | null = null;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private isEnded: boolean = false;

  public constructor(folder: string) {
    this.folder = folder;
    this.engineFolder = path.join(folder, "llama-b13368");
    this.modelFile = path.join(folder, "qwen3.5-4b-q4_k_m-8d43d97.gguf");
  }

  public static canRun(): boolean {
    return process.platform === "darwin" && process.arch === "arm64";
  }

  public static get bytes(): number {
    return LocalModel.engine.bytes + LocalModel.model.bytes;
  }

  public async isThereAsync(): Promise<boolean> {
    return LocalModel.canRun() && await PinnedDownload.isThereAsync(this.engineFolder) && await PinnedDownload.isThereAsync(this.modelFile);
  }

  public async getAsync(tell: (bytes: number) => void, signal: AbortSignal): Promise<void> {
    if (!await PinnedDownload.isThereAsync(this.engineFolder))
      await PinnedDownload.getArchiveAsync(LocalModel.engine, this.engineFolder, tell, signal);
    if (!await PinnedDownload.isThereAsync(this.modelFile))
      await PinnedDownload.getFileAsync(LocalModel.model, this.modelFile, t => tell(LocalModel.engine.bytes + t), signal);
  }

  public async removeAsync(): Promise<void> {
    this.stop();
    await rm(this.folder, { recursive: true, force: true });
  }

  /** Gives what the model wrote, without what it thought when it was let think a little first; only its first line where the rest isn't needed. */
  public async askAsync(messages: readonly ModelMessage[], thinks: boolean, signal: AbortSignal, isOneLine: boolean = false): Promise<string> {
    this.stopLater();
    const engine: Engine = await this.engineAsync();
    signal.throwIfAborted();
    const body: string = JSON.stringify({
      messages, temperature: 0, max_tokens: LocalModel.answerTokens + (thinks ? LocalModel.thinkingTokens : 0), ...thinks ? { thinking_budget_tokens: LocalModel.thinkingTokens } : {},
      chat_template_kwargs: { enable_thinking: thinks }, cache_prompt: true, ...isOneLine ? { stop: ["\n"] } : {}
    });
    try {
      const answer = JSON.parse(await LocalModel.sendAsync(engine.socket, "/v1/chat/completions", body, signal)) as
        { readonly choices: readonly { readonly message: { readonly content: string } }[] };
      return answer.choices[0]?.message.content ?? "";
    }
    catch (error) {
      // One that doesn't answer any more starts anew with the next question.
      if (!signal.aborted)
        this.end(engine);
      throw error;
    }
    finally {
      this.stopLater();
    }
  }

  public dispose(): void {
    this.isEnded = true;
    this.stop();
  }

  private engineAsync(): Promise<Engine> {
    if (this.starting === null && this.running !== null)
      return Promise.resolve(this.running);
    this.starting ??= this.startAsync().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async startAsync(): Promise<Engine> {
    if (!await this.isThereAsync())
      throw new Error("The model isn't downloaded.");
    // The temporary folder's path is short enough for a socket.
    const folder: string = await mkdtemp(path.join(tmpdir(), "nol-ai-"));
    if (this.isEnded) {
      await rm(folder, { recursive: true, force: true });
      throw new Error("The app is closing.");
    }
    const socket: string = path.join(folder, "model.sock");
    const program: ChildProcess = spawn("/bin/sh", ["-c", LocalModel.keeper, "terminal-ai", "/usr/bin/sandbox-exec", "-p", LocalModel.box,
      path.join(this.engineFolder, "llama-b13368", "llama-server"), "--model", this.modelFile, "--host", socket, "--ctx-size", "8192", "--parallel", "1",
      "--gpu-layers", "99", "--cache-ram", "0", "--log-disable", "--offline", "--no-webui", "--no-slots", "--jinja"],
      { env: { PATH: "/usr/bin:/bin", HOME: folder }, cwd: folder, stdio: ["pipe", "ignore", "ignore"] });
    program.stdin?.on("error", () => undefined);
    const engine: Engine = { program, folder, socket };
    this.running = engine;
    program.once("error", () => this.end(engine));
    program.once("exit", () => this.end(engine));
    const until: number = Date.now() + LocalModel.startMilliseconds;
    while (!await LocalModel.sendAsync(socket, "/health", null, AbortSignal.timeout(LocalModel.startMilliseconds)).then(() => true, () => false)) {
      if (this.running !== engine || Date.now() > until) {
        this.end(engine);
        throw new Error("The model didn't start.");
      }
      await new Promise(resolve => setTimeout(resolve, LocalModel.tryMilliseconds));
    }
    return engine;
  }

  private stopLater(): void {
    if (this.idle !== null)
      clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), LocalModel.idleMilliseconds);
    this.idle.unref();
  }

  private stop(): void {
    if (this.idle !== null)
      clearTimeout(this.idle);
    this.idle = null;
    if (this.running !== null)
      this.end(this.running);
  }

  private end(engine: Engine): void {
    if (this.running === engine)
      this.running = null;
    engine.program.stdin?.end();
    engine.program.kill();
    void rm(engine.folder, { recursive: true, force: true }).catch(() => undefined);
  }

  private static sendAsync(socketPath: string, address: string, body: string | null, signal: AbortSignal): Promise<string> {
    return new Promise((resolve, reject) => {
      const asked = request({ socketPath, path: address, method: body === null ? "GET" : "POST", signal,
        headers: body === null ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(body) } }, answer => {
        let text: string = "";
        answer.setEncoding("utf8").on("data", (t: string) => {
          text += t;
        }).on("error", reject).on("end", () => {
          if (answer.statusCode === 200)
            resolve(text);
          else
            reject(new Error(`The model answered ${answer.statusCode}.`));
        });
      });
      asked.on("error", reject);
      asked.end(body ?? undefined);
    });
  }
}
