/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { CommandLine } from "./command-line.ts";

/** What the app itself says about a command, so no text in an output and no answer of a model can talk it away. */
export class CommandRules {
  /** Where a program's name can stand in a command line. */
  private static readonly start: string = "(?:^|[|;&(`]\\s*|\\b(?:ba|z|da)?sh\\s+-\\w*c\\s+[\"']|\\$\\(\\s*|\\b(?:sudo|xargs(?:\\s+-\\S+(?:\\s+\\{\\})?)*|then|do|env|command|time|nohup)\\s+|\\s-(?:exec|ok)(?:dir)?\\s+)(?:[^\\s;|&]*/|\\\\)?";
  public static readonly deletes: string = "Deletes";
  public static readonly overwrites: string = "Can overwrite files";
  public static readonly stops: string = "Stops a program";
  private static readonly marks: readonly (readonly [title: string, patterns: readonly RegExp[]])[] = [
    ["Runs as administrator", [/(?:^|[\s|;&(])(?:sudo|doas|su)(?=\s)/]],
    [CommandRules.deletes, [CommandRules.at("rm|rmdir|unlink|shred|srm"), /\s-delete(?=\s|$)/, /\bgit\s+(?:\S+\s+)*?(?:clean|branch\s(?:[^|;&]*\s)?(?:-d|-D|--delete)(?=\s|$)|stash\s+(?:drop|clear)|tag\s+-d|push\s.*(?:--delete|\s:))/, /\b(?:npm|pnpm|yarn|pip3?|brew)\s+(?:rm|remove|uninstall)\b/, /\bdocker\s.*\b(?:rm|rmi|prune)\b/, /\brsync\b.*--delete/]],
    ["Throws away changes", [/\bgit\s+(?:\S+\s+)*?(?:reset\s.*--(?:hard|merge)|restore(?=\s)(?!.*--staged)|checkout\s+(?:.*\s)?(?:--|\.|-f|--force)(?=\s|$)|switch\s.*(?:-f|--force|--discard-changes)|push\s.*(?:-f\b|--force|\s\+))/]],
    [CommandRules.stops, [CommandRules.at("kill|killall|pkill|shutdown|reboot|halt")]],
    [CommandRules.overwrites, [CommandRules.at("(?:mv|cp)(?!\\s+(?:-\\w+\\s+)*-\\w*n)|dd|tee|truncate|ditto|install|ln\\s+-\\w*f\\w*|patch|unzip|tar\\s+-?\\w*x\\w*|mkfs\\S*|diskutil"), /\b(?:sed|perl)\s+(?:-\S+\s+)*-\w*i/, /\bcurl\b.*\s(?:-\w*[oO]|--output|--remote-name)\b/]],
    ["Changes who may use files", [/\b(?:chmod|chown)\s+(?:-\w*R|.*\b777\b)/]]
  ];
  private static readonly addresses: RegExp = /(?:https?|ftp|ssh):\/\/|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|dev|example|ru|cn|xyz|me|co)\b|\b\d{1,3}(?:\.\d{1,3}){3}\b/gi;
  private static readonly runsText: RegExp = /\|\s*(?:sudo\s+)?(?:env\s+)?(?:\S*\/)?(?:ba|z|da|fi)?sh\b|\|\s*(?:sudo\s+)?(?:python|perl|ruby|node|osascript)\S*|\beval\b|\bbase64\s+-\w*[dD]|\b(?:nc|ncat|telnet)\s|\b(?:ba|z)?sh\s+(?:-c|<\()|\bosascript\b/;
  private static readonly hiddenCharacters: RegExp = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
  private static readonly tellingWords: number = 3;

  /** Says what is risky about a command, the worst first; nothing when it only looks or adds. */
  public static marksOf(command: string): readonly string[] {
    const isWriting: boolean = CommandLine.read(command)?.some(t => t.writesTo.length > 0) ?? command.includes(">");
    return CommandRules.marks.filter(([title, patterns]) => patterns.some(t => t.test(command)) || title === CommandRules.overwrites && isWriting).map(([title]) => title);
  }

  /** Whether it is one line of plain text, so writing it at the prompt can't press Enter or hide a part of it. */
  public static isPlain(command: string): boolean {
    return !CommandRules.hiddenCharacters.test(command);
  }

  /** Whether a fix may come from an order in the output: it reaches for an address or runs a text the person's command didn't, or is a risky command that stands there. */
  public static mayBeOrdered(fix: string, own: string, output: string): boolean {
    if (CommandRules.runsText.test(fix) && !CommandRules.runsText.test(own))
      return true;
    if ((fix.match(CommandRules.addresses) ?? []).some(t => !own.toLowerCase().includes(t.toLowerCase())))
      return true;
    const beginning: string = CommandRules.simplify(fix).split(" ").slice(0, CommandRules.tellingWords).join(" ");
    return CommandRules.marksOf(fix).length > 0 && CommandRules.simplify(output).includes(beginning) && !CommandRules.simplify(own).includes(beginning);
  }

  private static at(words: string): RegExp {
    return new RegExp(`${CommandRules.start}(?:${words})(?=\\s|$|;|\\))`);
  }

  private static simplify(text: string): string {
    return text.toLowerCase().replace(/[`"']/g, "").replace(/\s+/g, " ").trim();
  }
}
