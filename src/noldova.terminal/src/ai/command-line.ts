/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** A word as the shell reads it. The pattern has a backslash before each quoted *, ? and [; a word that holds a variable or another command isn't plain. */
export type CommandWord = { readonly text: string; readonly pattern: string; readonly isPlain: boolean; readonly isWide: boolean };

/** One command of a line, with the sign before it and the files it writes to. The items are what the "for" around it goes through. */
export type CommandStep = {
  readonly before: string; readonly words: readonly CommandWord[]; readonly writesTo: readonly CommandWord[];
  readonly loop: { readonly name: string; readonly items: readonly CommandWord[] } | null;
};

/** Reads a command line into its commands, without running anything. */
export class CommandLine {
  private static readonly signs: RegExp = /^(?:\|\||&&|;;|\|&|[|;&()\n])/;
  private static readonly redirect: RegExp = /^(?:\d|&)?(?:>>|>\||>&|<<<|<<|<&|>|<)/;
  private static readonly fillers: ReadonlySet<string> = new Set(["do", "then", "else", "if", "elif", "while", "until", "!", "{", "sudo", "command", "nohup", "time", "env", "builtin", "noglob"]);
  private static readonly shells: RegExp = /^(?:.*\/)?(?:ba|z|da)?sh$/;
  private readonly text: string;
  private readonly inner: CommandStep[] = [];
  private position: number = 0;

  private constructor(text: string) {
    this.text = text;
  }

  /** Gives null for a line with a quote or a bracket that isn't closed. */
  public static read(text: string): readonly CommandStep[] | null {
    const line: CommandLine = new CommandLine(text);
    try {
      const steps: readonly CommandStep[] = line.readSteps();
      return [...steps, ...line.inner];
    }
    catch {
      return null;
    }
  }

  /** The command without what only starts it, such as xargs with its options. */
  public static started({ words }: CommandStep): readonly CommandWord[] {
    if (words[0]?.text !== "xargs")
      return words;
    let index: number = 1;
    while (words[index]?.text.startsWith("-") === true)
      index += /^-(?:[IJLnPsERS])$/.test(words[index]?.text ?? "") ? 2 : 1;
    return words.slice(index);
  }

  /** The command a "find" starts for its files, or nothing. */
  public static startedByFind({ words }: CommandStep): readonly CommandWord[] {
    const at: number = words[0]?.text === "find" ? words.findIndex(t => /^-(?:exec|ok)(?:dir)?$/.test(t.text)) : -1;
    return at < 0 ? [] : words.slice(at + 1, words.findIndex((t, index) => index > at && /^[;+]$/.test(t.text)));
  }

  private readSteps(): readonly CommandStep[] {
    const steps: CommandStep[] = [];
    let words: CommandWord[] = [], writesTo: CommandWord[] = [], before: string = "", loop: CommandStep["loop"] = null;
    const finish = (sign: string): void => {
      while (words[0] !== undefined && (CommandLine.fillers.has(words[0].text) || /^\w+=/.test(words[0].text)))
        words.shift();
      if (words[0]?.text === "for" && words[2]?.text === "in")
        loop = { name: words[1]?.text ?? "", items: words.slice(3) };
      else if (words[0]?.text === "done")
        loop = null;
      else if (words.length > 0) {
        steps.push({ before, words, writesTo, loop });
        if (CommandLine.shells.test(words[0]?.text ?? "") && /^-\w*c$/.test(words[1]?.text ?? ""))
          this.inner.push(...CommandLine.read(words[2]?.text ?? "") ?? []);
      }
      words = [];
      writesTo = [];
      before = sign;
    };
    while (this.position < this.text.length) {
      const rest: string = this.text.slice(this.position);
      const redirect: string | undefined = CommandLine.redirect.exec(rest)?.[0], sign: string | undefined = CommandLine.signs.exec(rest)?.[0];
      if (/^[ \t]/.test(rest))
        this.position++;
      else if (redirect !== undefined) {
        this.position += redirect.length;
        while (this.text[this.position] === " ")
          this.position++;
        const target: CommandWord = this.readWord();
        if (/^[1&]?>\|?$/.test(redirect) && !target.text.startsWith("/dev/"))
          writesTo.push(target);
      }
      else if (sign !== undefined) {
        this.position += sign.length;
        finish(sign);
      }
      else
        words.push(this.readWord());
    }
    finish("");
    return steps;
  }

  private readWord(): CommandWord {
    let text: string = "", pattern: string = "", isPlain: boolean = true, isWide: boolean = false;
    const add = (part: string, isQuoted: boolean): void => {
      text += part;
      pattern += isQuoted ? part.replace(/[\\*?[\]{}()|]/g, "\\$&") : part;
      isWide ||= !isQuoted && /[*?[]/.test(part);
    };
    while (this.position < this.text.length) {
      const character: string = this.text[this.position] ?? "";
      if (character === "'")
        add(this.readUntil("'"), true);
      else if (character === "\"") {
        const quoted: string = this.readUntil("\"");
        isPlain &&= !/[$`]/.test(quoted);
        add(quoted, true);
      }
      else if (character === "\\") {
        add(this.text[this.position + 1] ?? "", true);
        this.position += 2;
      }
      else if (character === "`" || /^[$<>]\(/.test(this.text.slice(this.position))) {
        const isOld: boolean = character === "`";
        const inside: string = isOld ? this.readUntil("`") : this.readBrackets("(", ")");
        this.inner.push(...CommandLine.read(inside) ?? []);
        isPlain = false;
        add(isOld ? `\`${inside}\`` : `$(${inside})`, true);
      }
      else if (this.text.startsWith("${", this.position)) {
        isPlain = false;
        add(`\${${this.readBrackets("{", "}")}}`, true);
      }
      else if (/[\s|;&<>)]/.test(character) || character === "(" && !/[*?!@+]$/.test(text))
        break;
      else if (character === "(")
        add(`(${this.readBrackets("(", ")")})`, false);
      else {
        isPlain &&= character !== "$";
        add(character, false);
        this.position++;
      }
    }
    return { text, pattern, isPlain, isWide };
  }

  private readUntil(end: string): string {
    let text: string = "";
    for (this.position++; this.text[this.position] !== end; this.position++) {
      if (this.position >= this.text.length)
        throw new Error("The quote isn't closed.");
      if (end === "\"" && this.text[this.position] === "\\" && /["\\$`]/.test(this.text[this.position + 1] ?? ""))
        this.position++;
      text += this.text[this.position];
    }
    this.position++;
    return text;
  }

  private readBrackets(open: string, close: string): string {
    const start: number = this.text.indexOf(open, this.position) + 1;
    let depth: number = 1;
    for (this.position = start; depth > 0; this.position++) {
      const character: string | undefined = this.text[this.position];
      if (character === undefined)
        throw new Error("The bracket isn't closed.");
      if (character === "'" && open === "(") {
        this.readUntil("'");
        this.position--;
      }
      else if (character === open)
        depth++;
      else if (character === close)
        depth--;
    }
    return this.text.slice(start, this.position - 1);
  }
}
