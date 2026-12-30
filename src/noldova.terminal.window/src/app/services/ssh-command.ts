/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

/** Where an ssh command signs in, and what of it a saved machine doesn't keep. */
export type SshTarget = { readonly address: string; readonly port: number | null; readonly userName: string | null; readonly leftOut: readonly string[] };

/** Reads the machine out of an ssh command line. */
export class SshCommand {
  private static readonly program: RegExp = /(?:^|\/)ssh$/u;
  private static readonly word: RegExp = /(?:[^\s"'\\]|\\.|"[^"]*"|'[^']*')+/gu;
  private static readonly quotes: RegExp = /["']/gu;
  private static readonly valued: string = "BbcDEeFIiJLlmOoPpQRSWw";
  private static readonly unsafe: RegExp = /[|&;<>()$`\n]/u;

  /** Null when the line starts no ssh, or more than one simple command. */
  public static read(line: string): SshTarget | null {
    return SshCommand.unsafe.test(line) ? null : SshCommand.readWords((line.match(SshCommand.word) ?? []).map(t => t.replace(SshCommand.quotes, "")));
  }

  /** Reads what the system says of a running ssh: its arguments with spaces between them, which no shell reads any more. */
  public static readRunning(line: string): SshTarget | null {
    return SshCommand.readWords(line.split(" ").filter(t => t !== ""));
  }

  private static readWords([program = "", ...words]: readonly string[]): SshTarget | null {
    if (!SshCommand.program.test(program))
      return null;
    let destination: string | null = null;
    let port: string | null = null;
    let user: string | null = null;
    const leftOut: string[] = [];
    for (let i: number = 0; i < words.length; i++) {
      const word: string = words[i]!;
      if (word === "--")
        continue;
      if (!word.startsWith("-") || word.length === 1) {
        if (!Object.isNull(destination)) {
          leftOut.push(words.slice(i).join(" "));
          break;
        }
        destination = word;
        continue;
      }
      const at: number = [...word].findIndex((t, index) => index > 0 && SshCommand.valued.includes(t));
      if (at < 0) {
        leftOut.push(word);
        continue;
      }
      if (at > 1)
        leftOut.push(word.slice(0, at));
      const value: string = word.length > at + 1 ? word.slice(at + 1) : words[++i] ?? "";
      if (word[at] === "p")
        port ??= value;
      else if (word[at] === "l")
        user ??= value;
      else
        leftOut.push(`-${word[at]} ${value}`);
    }
    if (Object.isNull(destination))
      return null;
    const address: RegExpExecArray | null = /^(?:ssh:\/\/)?(?:(.*)@)?([^@]+?)(\/?)$/su.exec(destination);
    if (Object.isNull(address))
      return null;
    let host: string = address[2]!;
    if (destination.startsWith("ssh://")) {
      const parts: RegExpExecArray | null = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/u.exec(host);
      host = (parts?.[1] ?? host).replace(/^\[|\]$/gu, "");
      port ??= parts?.[2] ?? null;
    }
    const wanted: number = Number(port);
    return { address: host, port: Number.isInteger(wanted) && wanted > 0 && wanted !== 22 ? wanted : null, userName: user ?? address[1] ?? null, leftOut };
  }
}
