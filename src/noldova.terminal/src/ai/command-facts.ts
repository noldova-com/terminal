/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";

import { CommandLine, type CommandStep, type CommandWord } from "./command-line.ts";
import { PinnedDownload } from "./pinned-download.ts";

/** What a command does differently from what it seems to do, known from its commands and options. The model isn't asked, and nothing runs. */
export class CommandFacts {
  private static readonly manuals: readonly string[] = ["/usr/share/man", "/Library/Developer/CommandLineTools/usr/share/man", "/Applications/Xcode.app/Contents/Developer/usr/share/man"];
  /** Where a program from elsewhere stands before the one of macOS; its options are its own. */
  private static readonly otherPrograms: readonly string[] = ["/opt/homebrew/bin", "/usr/local/bin"];
  private static readonly deaf: ReadonlySet<string> = new Set("kill killall pkill rm rmdir mv cp mkdir touch open chmod chown echo ls trash".split(" "));
  private static readonly mainNames: readonly string[] = ["main", "master"];
  private static readonly brokenSizes: string = "Sorts sizes as text, so 9K comes after 10M";

  public static async ofAsync(command: string, shell: string, isHere: boolean): Promise<readonly string[]> {
    const steps: readonly CommandStep[] | null = CommandLine.read(command);
    if (steps === null)
      return ["A quote or bracket isn't closed, so this doesn't run"];
    const facts: readonly (string | null)[] = [
      ...shell === "zsh" ? CommandFacts.zshFacts(command) : [],
      ...steps.flatMap(({ words }) => words[0]?.text === "find" ? CommandFacts.findFacts(words) : []),
      ...steps.map((step, index) => CommandFacts.pipeFact(steps, step, index)),
      CommandFacts.branchFact(steps),
      ...steps.flatMap(t => CommandFacts.writeFacts(steps, t)),
      ...isHere && process.platform === "darwin" ? (await Promise.all(steps.flatMap(t => [CommandLine.started(t), CommandLine.startedByFind(t)]).map(t => CommandFacts.macFactsAsync(t)))).flat() : []
    ];
    return [...new Set(facts.filter(t => t !== null))];
  }

  /** Whether it only shows a changed text, while the file it reads stays as it is. */
  public static onlyShows(command: string): boolean {
    const steps: readonly CommandStep[] = CommandLine.read(command) ?? [];
    const last: CommandStep | undefined = steps.at(-1);
    if (last === undefined || steps.length > 1 || last.writesTo.length > 0)
      return false;
    const [program = "", ...rest] = last.words.map(t => t.text);
    return program === "grep" && rest.length > 2 && rest.some(t => /^-\w*v/.test(t)) || program === "sed" && !rest.some(t => /^-\w*[in]|^--in-place/.test(t)) || program === "awk" && rest.some(t => /^!\w+\[.*\]\+\+$|\bg?sub\(/.test(t)) || program === "uniq"
      || program === "sort" && rest.some(t => /^-\w*u/.test(t)) && !rest.some(t => t.startsWith("-o"));
  }

  private static zshFacts(command: string): readonly (string | null)[] {
    const open: string = command.replace(/'[^']*'|\\./g, "''");
    return [/(?:^|[\s"])![\w?]/.test(open) ? "zsh reads ! as a command from the history, so this fails or runs something else" : null,
      /(?:^|\s)!\(/.test(open) ? "zsh doesn't know !(…)" : null,
      /\$\{\w+(?:,,?|\^\^?)\}/.test(open) ? "zsh can't read ${name,,}, so this fails" : null];
  }

  private static findFacts(words: readonly CommandWord[]): readonly (string | null)[] {
    const texts: readonly string[] = words.map(t => t.text);
    const actionAt: number = texts.findIndex(t => /^-(?:delete|exec|execdir|ok|okdir|print0?)$/.test(t));
    const tests: readonly string[] = texts.slice(1, actionAt < 0 ? undefined : actionAt);
    const isOpen: boolean = tests.includes("-o") && !tests.includes("(");
    const parts: readonly string[] = tests.join(" ").split(" -o ");
    const conditionsOf = (part: string): number => part.match(/(?:^|\s)-(?!maxdepth|mindepth|depth)[a-z]+/g)?.length ?? 0;
    const last: string = (parts.at(-1) ?? "").trim();
    const isUneven: boolean = actionAt < 0 && parts.some(t => conditionsOf(t) !== conditionsOf(last));
    const isDeep: boolean = !tests.some((t, index) => t === "-maxdepth" && tests[index + 1] === "1");
    const action: string = texts.slice(Math.max(0, actionAt)).join(" ");
    const size: string | undefined = texts[texts.indexOf("-size") + 1];
    const left: string | undefined = /(?:!|-not) -(?:name|path) (\S+)/.exec(tests.join(" "))?.[1];
    const risky: boolean = actionAt >= 0 && /^-delete|^-(?:exec|ok)(?:dir)? (?:rm|mv)\b/.test(action);
    // Two of them, one for the folder and one for what is in it, leave the folder out.
    const isLeftOut: boolean = tests.includes("-prune") || tests.join(" ").includes(`${left}/*`);
    return [isOpen && actionAt >= 0 ? `Brackets are missing around -o: it takes everything that fits only "${last}"` : null,
      isOpen && isUneven ? "Brackets are missing around -o: the first conditions don't count for the other names" : null,
      left !== undefined && !/[*?.]/.test(left.replace(/^\.\//, "")) && risky && isDeep && !isLeftOut ? `What is inside ${left.replace(/^\.\//, "")} isn't kept` : null,
      texts.includes("-size") && size !== undefined && !/^[+-]?\d+[ckMGTP]?$/.test(size) ? `find doesn't know the size ${size}, so this fails` : null];
  }

  private static pipeFact(steps: readonly CommandStep[], step: CommandStep, index: number): string | null {
    const [program = "", ...rest] = step.words.map(t => t.text), previous: CommandStep | undefined = steps[index - 1];
    if (step.before !== "|" && step.before !== "|&" || previous === undefined)
      return program === "killall" || program === "pkill" ? `Stops every program that fits "${rest.filter(t => !t.startsWith("-")).join(" ")}"` : null;
    if (CommandFacts.deaf.has(program) && !rest.includes("/dev/stdin"))
      return `${program} doesn't take what comes from the command before it`;
    if (program === "awk" && rest.some(t => /^\{ ?print \$1 ?\}$/.test(t)) && steps.slice(index).some(t => CommandLine.started(t)[0]?.text === "kill")
      && steps.slice(0, index).some(({ words }) => words[0]?.text === "lsof" && !words.some(t => t.text.startsWith("-t")) || words[0]?.text === "ps" && /^-?(?:\w*u\w*|\w*f)$/.test(words[1]?.text ?? "")))
      return "Takes the first column, but the program's number is in the second";
    if (program === "awk" && rest.some(t => /[<>]=?\s*"\d/.test(t)))
      return "Compares sizes as text, so 9K counts as more than 10M";
    if (program === "sort") {
      const flags: string = rest.filter(t => /^-\w/.test(t)).join(""), isHuman: boolean = previous.words.some(t => /^-\w*h/.test(t.text)) && ["du", "ls", "df"].includes(previous.words[0]?.text ?? "");
      if (isHuman && !/h|--human/.test(flags))
        return CommandFacts.brokenSizes;
      if (previous.words[0]?.text === "du" && !/[hng]/.test(flags))
        return CommandFacts.brokenSizes;
    }
    if (program === "xargs" && CommandLine.started(step)[0]?.text === "kill" && steps.slice(0, index).some(t => ["pgrep", "ps"].includes(t.words[0]?.text ?? ""))
      && !steps.slice(0, index).some(t => ["head", "tail", "sed"].includes(t.words[0]?.text ?? "") || t.words.some(u => /^-\w*[no]$|NR/.test(u.text) && t.words[0]?.text !== "ps")))
      return "Stops every program it finds";
    return null;
  }

  /** The list of merged branches holds the main branch too, unless a grep takes it out; that is tried on its name. */
  private static branchFact(steps: readonly CommandStep[]): string | null {
    const from: number = steps.findIndex(({ words }) => words[0]?.text === "git" && words.some(t => t.text === "branch") && words.some(t => t.text.startsWith("--merged")));
    if (from < 0)
      return null;
    if (steps[from]?.words.some(t => /^(?:-d|-D|--delete)$/.test(t.text)) === true)
      return "git can't list and delete branches in one command, so this fails";
    const rest: readonly CommandStep[] = steps.slice(from + 1);
    if (!rest.some(({ words }) => words.some(t => t.text === "branch") && words.some(t => /^(?:-d|-D|--delete)$/.test(t.text))))
      return null;
    for (const { words: [program, ...options] } of rest) {
      if (program?.text === "grep" || program?.text === "egrep") {
        const flags: string = options.filter(t => /^-[a-zA-Z]+$/.test(t.text)).map(t => t.text).join("");
        const patterns: readonly string[] = options.filter(t => !t.text.startsWith("-")).map(t => t.text);
        const isExtended: boolean = program.text === "egrep" || /[EP]/.test(flags);
        const isLeft = (name: string): boolean => patterns.every(t => CommandFacts.matches(t, isExtended, flags, `  ${name}`) !== flags.includes("v"));
        if (!CommandFacts.mainNames.some(isLeft) || !isLeft("main"))
          return null;
      }
      else if (program?.text === "awk" || program?.text === "sed")
        if (options.some(t => /main|master/.test(t.text)))
          return null;
    }
    return "The list holds main itself, which is deleted too when you are on another branch";
  }

  private static matches(pattern: string, isExtended: boolean, flags: string, line: string): boolean {
    try {
      const source: string = isExtended ? pattern : pattern.replace(/\\([|()+?{}])|([|()+?{}])/g, (_, special: string | undefined, plain: string) => special ?? `\\${plain}`).replace(/^\*/, "\\*");
      return new RegExp(flags.includes("w") ? `\\b(?:${source})\\b` : flags.includes("x") ? `^(?:${source})$` : source, flags.includes("i") ? "i" : "").test(line);
    }
    catch {
      return false;
    }
  }

  private static writeFacts(steps: readonly CommandStep[], step: CommandStep): readonly string[] {
    const index: number = steps.indexOf(step);
    let first: number = index;
    while (first > 0 && steps[first]?.before === "|")
      first--;
    return step.writesTo.filter(t => t.isPlain && steps.slice(first, index + 1).some(u => u.words.slice(1).some(v => v.text === t.text)))
      .map(t => `Empties ${t.text} before it is read, so its text is lost`);
  }

  private static async macFactsAsync(words: readonly CommandWord[]): Promise<readonly string[]> {
    const [program = "", ...rest] = words.map(t => t.text);
    if (program === "sed") {
      const at: number = rest.findIndex(t => /^-[a-zA-Z]*i$/.test(t)), next: string | undefined = rest[at + 1];
      if (at >= 0 && next !== undefined && (next === "-e" || /^(?:[sy](\W)|[\d$/].*[dps/]$)/.test(next)))
        return ["On macOS sed -i needs '' after it, so this fails"];
    }
    if (program === "sed" && rest.some(t => /^(?:\d+|\$|\/.*\/)?[aic](?!\\)[^\w;},/]/.test(t)))
      return ["sed on this Mac wants a \\ and a new line after a, i or c, so this fails"];
    // Its manual names the option, but only to say what other systems do.
    if (program === "date" && rest.some(t => /^-\w*d$/.test(t)))
      return ["date has no option -d on this Mac"];
    if (program === "head" && rest.some((t, index) => /^-[nc]-\d/.test(t) || /^-\d/.test(t) && /^-[nc]$/.test(rest[index - 1] ?? "")))
      return ["head on this Mac can't leave out the last lines, so this fails"];
    const lateAt: number = rest.findLastIndex(t => t.startsWith("--exclude"));
    if (program === "tar" && rest.slice(1, Math.max(1, lateAt)).some((t, index, all) => !t.startsWith("-") && !/^-?(?:\w*f|C|T|X)$|^--exclude$/.test(index === 0 ? rest[0] ?? "" : all[index - 1] ?? "")))
      return ["tar takes --exclude only before the files, so this fails"];
    if (/^(?:ba)?sh$/.test(program) && rest.some(t => /\$\{\w+(?:,,?|\^\^?)\}/.test(t)))
      return ["sh on this Mac can't change capital letters with ${name^^}, so this fails"];
    const unknown: string | null = await CommandFacts.unknownOptionAsync(program, rest);
    return unknown === null ? [] : [`${program === "git" ? `git ${rest[0]}` : program} has no option ${unknown} on this Mac`];
  }

  /** Looks an option up in the manual that stands on this Mac. An option of a program from elsewhere, or without a manual, isn't judged. */
  private static async unknownOptionAsync(program: string, rest: readonly string[]): Promise<string | null> {
    if (!/^[\w.-]+$/.test(program) || ["test", "echo", "kill", "sh", "bash", "zsh"].includes(program) || (await Promise.all(CommandFacts.otherPrograms.map(t => PinnedDownload.isThereAsync(path.join(t, program))))).includes(true))
      return null;
    const isGit: boolean = program === "git", verb: string | undefined = isGit ? rest[0] : undefined;
    if (isGit && (verb === undefined || !/^[a-z-]+$/.test(verb)))
      return null;
    // What stands after these is another command, or belongs to it.
    const end: number = rest.findIndex(t => t === "--" || /^-(?:exec|ok)(?:dir)?$/.test(t));
    const options: readonly string[] = (end < 0 ? rest : rest.slice(0, end)).filter(t => /^--?[a-zA-Z]/.test(t)).map(t => t.replace(/=.*$/, ""));
    const manual: string | null = options.length === 0 ? null : await CommandFacts.manualAsync(isGit ? `git-${verb}` : program);
    if (manual === null)
      return null;
    const names: ReadonlySet<string> = new Set(manual.match(/(?<![\w-])--?[a-zA-Z][\w-]*/g) ?? []);
    const letters: string = [...names].filter(t => !t.startsWith("--")).map(t => t.slice(1)).join("");
    return options.find(t => !names.has(t) && (t.startsWith("--") ? !names.has(t.replace(/^--no-/, "--")) && !manual.includes(`[no-]${t.replace(/^--(?:no-)?/, "")}`)
      : !letters.includes(t[1] ?? "") || isGit && t.length === 2 || program === "find" && t.length > 2 || /^-[a-z]{8,}$/.test(t))) ?? null;
  }

  private static async manualAsync(name: string): Promise<string | null> {
    const places: readonly string[] = CommandFacts.manuals.flatMap(t => ["man1", "man8"].map(u => path.join(t, u, `${name}.${u.slice(-1)}`)));
    const found: readonly (string | null)[] = await Promise.all(places.map(t => readFile(t, "utf8").catch(() => null)));
    const manual: string | undefined = found.find(t => t !== null) ?? undefined, other: string | undefined = /^\.so man\d\/([\w.-]+)\.\d\s*$/.exec(manual ?? "")?.[1];
    if (other !== undefined && other !== name)
      return CommandFacts.manualAsync(other);
    // Both forms of a manual's source: \-\-name, and the macro "Fl name", in which a second Fl or a dash makes the long one.
    return manual === undefined || manual.length < 500 ? null : manual.replace(/\\f[A-Z]|\\f\(..|\\&/g, "").replace(/\\-/g, "-").replace(/\bFl Fl /g, " --").replace(/(\bFl .*?, )-(?=\w)/g, "$1--").replace(/\bFl -/g, " --").replace(/\bFl (?=\w)/g, " -").replace(/\bIc -/g, " -");
  }
}
