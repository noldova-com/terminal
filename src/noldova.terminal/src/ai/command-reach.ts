/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { readdir, stat } from "node:fs/promises";
import path from "node:path";

import { CommandLine, type CommandStep, type CommandWord } from "./command-line.ts";
import { FileSearch, type Found, type FoundFile } from "./file-search.ts";

/** What a command does to files: how many it takes, and what is wrong with where they go. */
export type Reach = { readonly takes: string; readonly isDeletion: boolean; readonly problems: readonly string[] };

type Landing = { readonly makes: boolean; readonly files: readonly FoundFile[]; readonly isMaybe: boolean; readonly problems: readonly string[] };

type Work = { readonly verb: string; readonly isDeletion: boolean; readonly found: Found; readonly words: readonly CommandWord[]; readonly isOneByOne: boolean };

/** Counts the files a deleting, moving or copying command takes with a wildcard, a search or a loop. It only reads folders; what it can't tell for sure, it leaves out. */
export class CommandReach {
  private static readonly verbs: ReadonlyMap<string, string> = new Map([["rm", "Deletes"], ["mv", "Moves"], ["cp", "Copies"], ["trash", "Moves to the Trash"]]);
  /** Steps of a pipe that hand all names on. */
  private static readonly passing: ReadonlySet<string> = new Set(["sort", "cat"]);

  private static readonly creates: string = "Creates the folder ";
  public static readonly replaces: string = "Replaces";
  private static readonly readers: ReadonlySet<string> = new Set("cat diff sort uniq head tail wc cp mv rm less open chmod unzip cd sed awk split".split(" "));
  /** These make no files but the ones they name. */
  private static readonly plain: ReadonlySet<string> = new Set([...CommandReach.readers, ..."mkdir touch ls echo printf grep find xargs date du ps kill test [ [[ tr cut tee true".split(" ")].filter(t => t !== "unzip" && t !== "split"));
  /** Their first word isn't a file. */
  private static readonly scripted: ReadonlySet<string> = new Set(["sed", "awk", "chmod"]);

  /** Puts "mkdir -p" in front when a move or copy fails only because its folder isn't there, and the person named that folder in this one. A folder with a nearly equal name stops it: then it's probably a slip. */
  public static async withFolderAsync(command: string, asked: string, folder: string, shell: string): Promise<string> {
    const steps: readonly CommandStep[] = CommandLine.read(command) ?? [];
    const works: readonly (readonly CommandWord[])[] = steps.map(t => t.words[0]?.text === "find" ? CommandLine.startedByFind(t) : CommandLine.started(t)).filter(t => ["mv", "cp"].includes(t[0]?.text ?? ""));
    const [work] = works, names: readonly CommandWord[] = work?.slice(1).filter(t => !t.text.startsWith("-")) ?? [], target: CommandWord | undefined = names.at(-1);
    const name: string = target?.text.replace(/^\.\//, "").replace(/\/$/, "") ?? "";
    if (works.length !== 1 || target === undefined || names.length < 2 || !target.isPlain || target.isWide || !/^[^/~.\-{][^/{}]*$/.test(name) || steps.some(t => ["cd", "pushd", "mkdir"].includes(t.words[0]?.text ?? "")))
      return command;
    const escaped: string = name.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
    const isNamed: boolean = new RegExp(`(?:^|[^\\p{L}\\d_.-])${escaped}(?![\\p{L}\\d_-]|\\.[\\p{L}\\d])`, "u").test(asked);
    // Without these, the last name can be the new name of a file.
    const isFolder: boolean = target.text.endsWith("/") || names.length > 2 || names[0]?.isWide === true || new RegExp(`\\bfolder (?:called |named )?["']?${escaped}|${escaped}["']? folder\\b`).test(asked);
    if (!isNamed || !isFolder || await stat(path.join(folder, name)).then(() => true, () => false) || await CommandReach.nearAsync(folder, name) !== null)
      return command;
    const better: string = `mkdir -p ${/^[\w.-]+$/.test(name) ? name : `'${name.replaceAll("'", "'\\''")}'`} && ${command}`;
    const [problems, reach]: readonly [readonly string[], Reach | null] = await Promise.all([CommandReach.namesAsync(better, folder, shell), CommandReach.ofAsync(better, folder)]);
    return problems.length === 0 && reach !== null && reach.takes.startsWith(CommandReach.creates) ? better : command;
  }

  /** A folder here whose name differs in a letter or two. */
  private static async nearAsync(folder: string, name: string): Promise<string | null> {
    const most: number = name.length < 8 ? 1 : 2, wanted: string = name.toLowerCase();
    const entries: readonly { readonly name: string; isDirectory(): boolean }[] = await readdir(folder, { withFileTypes: true }).catch(() => []);
    return entries.find(t => t.isDirectory() && Math.abs(t.name.length - name.length) <= most && CommandReach.distance(t.name.toLowerCase(), wanted) <= most)?.name ?? null;
  }

  /** How many letters have to be added, taken away or changed. */
  private static distance(from: string, to: string): number {
    let row: readonly number[] = Array.from({ length: to.length + 1 }, (_, t) => t);
    for (const [index, letter] of [...from].entries()) {
      const next: number[] = [index + 1];
      for (let at: number = 1; at <= to.length; at++)
        next.push(Math.min((next[at - 1] ?? 0) + 1, (row[at] ?? 0) + 1, (row[at - 1] ?? 0) + (letter === to[at - 1] ? 0 : 1)));
      row = next;
    }
    return row.at(-1) ?? 0;
  }

  private static async noFolderAsync(folder: string, name: string): Promise<string> {
    const near: string | null = name.includes("/") ? null : await CommandReach.nearAsync(folder, name);
    return `here is no folder ${name}${near === null ? "" : `, but one named ${near}`}`;
  }

  /** What is wrong with the names in a line: files and folders that aren't there, and files that are replaced. A name that stands in the line before may have been made there. */
  public static async namesAsync(command: string, folder: string, shell: string): Promise<readonly string[]> {
    const steps: readonly CommandStep[] = CommandLine.read(command) ?? [];
    const missing: string[] = [], replaced: string[] = [], unfit: string[] = [], known: Set<string> = new Set();
    let isMoved: boolean = false;
    for (const { words, writesTo, loop } of steps) {
      const program: string = words[0]?.text ?? "", rest: readonly CommandWord[] = words.slice(1);
      const named: CommandWord[] = rest.filter((t, index) => t.text !== "" && !t.text.startsWith("-") && !(!["cp", "mv", "rm"].includes(program) && /^-[nckbtdaSl]$/.test(rest[index - 1]?.text ?? "")));
      if (CommandReach.scripted.has(program))
        named.shift();
      if (program === "cp" || program === "mv") {
        const target: CommandWord | undefined = named.pop();
        if (!isMoved && loop === null && target !== undefined && named.length > 0 && target.isPlain && !target.isWide && ![...named, target].some(t => /[{}]/.test(t.pattern)) && named.every(t => !t.isWide)) {
          const isMade: boolean = known.has(path.normalize(`${target.text}/`)), goal: string = path.resolve(folder, target.text);
          const isFolder: boolean | null = await stat(goal).then(t => t.isDirectory(), () => null);
          if (isFolder === false && !rest.some(t => /^-\w*n/.test(t.text)))
            replaced.push(target.text);
          else if (isFolder === null && !isMade && (target.text.endsWith("/") && program === "mv" || named.length > 1))
            missing.push(`T${await CommandReach.noFolderAsync(folder, target.text.replace(/\/$/, ""))}, so this fails`);
        }
      }
      const into: CommandWord | undefined = program === "tar" ? rest[rest.findIndex(t => t.text === "-C") + 1] : undefined;
      const files: readonly CommandWord[] = program === "tar" ? into !== undefined && rest.some(t => t.text === "-C") ? [into] : [] : CommandReach.readers.has(program) ? named : [];
      if (!isMoved)
        for (const word of files.filter(t => t.isPlain && !t.isWide && !t.text.startsWith("!") && !/[{}=]/.test(t.pattern) && !known.has(path.normalize(`${t.text}/`))))
          if ((await FileSearch.ofWordsAsync([word], folder))?.files.length === 0)
            missing.push(`There is no ${word.text} here`);
      if (!isMoved && shell === "zsh")
        for (const word of [...rest, ...loop?.items ?? []].filter(t => t.isPlain && t.isWide && !known.has("*")))
          if ((await FileSearch.ofWordsAsync([word], folder))?.files.length === 0)
            unfit.push(word.text);
      isMoved ||= program === "cd" || program === "pushd";
      for (const word of [...words, ...writesTo])
        known.add(path.normalize(`${word.text}/`));
      // What another program makes can't be known before.
      if (!CommandReach.plain.has(program))
        break;
      if (writesTo.length > 0)
        known.add("*");
    }
    for (const { text } of steps.flatMap(t => t.writesTo).filter(t => t.isPlain))
      if (!isMoved && await stat(path.resolve(folder, text)).then(t => t.isFile() && t.size > 0, () => false))
        replaced.push(text);
    return [...replaced.length > 0 ? [`${CommandReach.replaces} ${[...new Set(replaced)].join(" and ")}`] : [], ...missing, ...unfit.length > 0 ? [`Nothing here fits ${unfit.join(" or ")}, so zsh doesn't start it`] : []];
  }

  /** Gives null for a command that takes no files, names each one, or can't be told. */
  public static async ofAsync(command: string, folder: string): Promise<Reach | null> {
    const steps: readonly CommandStep[] = CommandLine.read(command) ?? [];
    // A folder change moves the ground under all that follows.
    if (steps.some(t => ["cd", "pushd"].includes(t.words[0]?.text ?? "")))
      return null;
    const works: Work[] = [];
    let workAt: number = 0;
    for (const [index, step] of steps.entries()) {
      const work: Work | null | undefined = await CommandReach.workOfAsync(steps, step, index, folder);
      if (work === undefined)
        return null;
      if (work !== null) {
        works.push(work);
        workAt = index;
      }
    }
    const [work] = works;
    if (work === undefined || works.length > 1)
      return null;
    const target: CommandWord | undefined = work.isDeletion || work.verb === "Moves to the Trash" ? undefined : work.words.filter(t => !t.text.startsWith("-")).at(-1);
    const isTold: boolean = target?.isPlain === true && !target.text.includes("{}");
    const goal: string | null = isTold && target !== undefined ? path.resolve(folder, target.text) : null;
    const takesFolders: boolean = work.words.length === 0 || work.verb === "Moves" || work.verb === "Moves to the Trash" || work.words.some(t => /^-\w*[rRda]/.test(t.text));
    const all: readonly FoundFile[] = work.found.files.filter(t => t.path !== goal && path.dirname(t.path) !== goal && (takesFolders || !t.isFolder));
    const verb: string = work.verb === "Moves" && target !== undefined && !isTold ? "Renames" : work.verb;
    const landing: Landing = goal === null || target === undefined ? { makes: false, files: all, isMaybe: work.words.some(t => /^-\w*n/.test(t.text)), problems: CommandReach.renamed(steps, all[0], target) }
      : await CommandReach.landAsync(steps.slice(0, workAt), work, all, target, goal, folder);
    const { files, problems } = landing;
    const isMaybe: boolean = landing.isMaybe || steps.some(t => t.loop !== null && ["[", "[[", "test"].includes(t.words[0]?.text ?? ""));
    if (files.length === 0)
      return work.found.isCut ? null : { takes: `${verb} nothing: ${all.length === 0 ? "no file here fits" : problems.join(", ")}`, isDeletion: work.isDeletion, problems: [] };
    const below: number = files.filter(t => path.dirname(t.path) !== folder).length;
    const isSearch: boolean = steps.some(t => t.words[0]?.text === "find" || t.words.some(u => u.pattern.includes("**")));
    // More than were found, and fewer than that, is no number.
    if (work.found.isCut && isMaybe)
      return null;
    const start: string = landing.makes && target !== undefined ? `${CommandReach.creates}${path.normalize(target.text).replace(/\/$/, "")} and ${verb.toLowerCase()}` : verb;
    return { takes: `${start} ${work.found.isCut ? "more than " : isMaybe ? "up to " : ""}${CommandReach.count(files)}${isSearch && below > 0 ? below === files.length ? " from the folders below" : `, ${below} of them from the folders below` : ""}`,
      isDeletion: work.isDeletion, problems };
  }

  /** Null for a step that takes no files, undefined for one that does in a way that can't be told. */
  private static async workOfAsync(steps: readonly CommandStep[], step: CommandStep, index: number, folder: string): Promise<Work | null | undefined> {
    const words: readonly CommandWord[] = step.words, program: string = words[0]?.text ?? "";
    if (program === "find") {
      const at: number = words.findIndex(t => /^-(?:delete|exec|ok)$/.test(t.text));
      const isDelete: boolean = words[at]?.text === "-delete", verb: string | undefined = isDelete ? "Deletes" : CommandReach.verbs.get(words[at + 1]?.text ?? "");
      if (at < 0 || verb === undefined)
        return at >= 0 && /^(?:sh|bash|zsh|sudo)$/.test(words[at + 1]?.text ?? "") ? undefined : null;
      const found: Found | null = await FileSearch.ofFindAsync(words, folder), end: number = words.findIndex((t, position) => position > at && /^[;+]$/.test(t.text));
      return found === null ? undefined : { verb, isDeletion: verb === "Deletes", found, words: isDelete ? [] : words.slice(at + 2, end < 0 ? undefined : end), isOneByOne: words[end]?.text === ";" };
    }
    const started: readonly CommandWord[] = CommandLine.started(step), verb: string | undefined = CommandReach.verbs.get(started[0]?.text ?? "");
    if (verb === undefined)
      return null;
    const isDeletion: boolean = verb === "Deletes";
    if (program === "xargs") {
      const found: Found | null = await CommandReach.pipedAsync(steps, index, folder);
      return found === null ? undefined : { verb, isDeletion, found, words: started.slice(1), isOneByOne: words.some(t => /^-[InL]/.test(t.text)) };
    }
    const named: readonly CommandWord[] = words.slice(1).filter(t => !t.text.startsWith("-")), taken: readonly CommandWord[] = verb === "Moves" || verb === "Copies" ? named.slice(0, -1) : named;
    if (step.loop !== null) {
      const { name, items } = step.loop, isLoops: boolean = taken.length === 1 && [`$${name}`, `\${${name}}`].includes(taken[0]?.text ?? "");
      const found: Found | null = isLoops ? await FileSearch.ofWordsAsync(items, folder) : null;
      return found === null ? undefined : { verb, isDeletion, found, words: words.slice(1), isOneByOne: true };
    }
    const isMade: boolean = steps.slice(0, index).some(t => t.words[0]?.text === "mkdir" && t.words.some(u => path.normalize(`${u.text}/`) === path.normalize(`${named.at(-1)?.text}/`)));
    if (!taken.some(t => t.isWide || /\{.*,.*\}/.test(t.pattern)) && (isDeletion || !isMade))
      return taken.every(t => t.isPlain) ? null : undefined;
    const found: Found | null = await FileSearch.ofWordsAsync(taken, folder);
    return found === null ? undefined : { verb, isDeletion, found, words: words.slice(1), isOneByOne: false };
  }

  /** The names that come through a pipe from "find" or "ls", when nothing on the way picks some by a rule of its own. */
  private static async pipedAsync(steps: readonly CommandStep[], index: number, folder: string): Promise<Found | null> {
    let from: number = index;
    while (from > 0 && steps[from]?.before === "|")
      from--;
    const source: readonly CommandWord[] = steps[from]?.words ?? [];
    let found: Found | null = null;
    if (source[0]?.text === "find" && !source.some(t => /^-(?:delete|exec|ok)/.test(t.text)))
      found = await FileSearch.ofFindAsync(source, folder);
    else if (source[0]?.text === "ls" || source[0]?.text === "printf") {
      const named: readonly CommandWord[] = source.slice(source[0].text === "ls" ? 1 : 2).filter(t => !t.text.startsWith("-"));
      const isInside: boolean = source[0].text === "ls" && !source.some(t => /^-\w*d/.test(t.text)) && named.some(t => t.text.endsWith("/"));
      found = isInside || source.some(t => /^-\w*[alR]/.test(t.text)) ? null
        : await FileSearch.ofWordsAsync(named.length > 0 ? named : [{ text: "*", pattern: "*", isPlain: true, isWide: true }], folder);
    }
    for (const { words: [program, ...options] } of steps.slice(from + 1, index)) {
      const text: string = options.map(t => t.text).join(" "), amount: RegExpExecArray | null = /^(?:-n ?|-)(\+?)(\d+)$/.exec(text);
      if (found === null)
        return null;
      if ((program?.text === "head" || program?.text === "tail") && amount !== null) {
        const number: number = Number(amount[2]);
        // Which ones come first is the pipe's order; for the count only their number matters, so only plain files can be cut.
        if (found.isCut || found.files.some(t => t.isFolder))
          return null;
        found = { files: amount[1] === "+" && program.text === "tail" ? found.files.slice(Math.max(0, number - 1)) : found.files.slice(0, number), isCut: false };
      }
      else if (!CommandReach.passing.has(program?.text ?? "") && !(program?.text === "awk" && /^\{ ?print \$(?:0|1|NF) ?\}$/.test(text)))
        return null;
    }
    return found;
  }

  /** Shows the first new name where it can be told: a wrong one is seen at once. */
  private static renamed(steps: readonly CommandStep[], file: FoundFile | undefined, target: CommandWord | undefined): readonly string[] {
    if (file === undefined || target === undefined)
      return [];
    const old: string = path.basename(file.path), name: string = steps.find(t => t.loop !== null)?.loop?.name ?? "";
    const written: string = target.text.replaceAll("{}", old).replace(/\$\{(\w+)(?:(%)([^}*?[]+)|\/\/([^}/*?[]+)\/([^}]*))?\}|\$(\w+)/g, (all, long: string | undefined, cut: string | undefined, end: string, from: string | undefined, to: string, short: string | undefined) =>
      (long ?? short) !== name ? all : cut !== undefined ? old.endsWith(end) ? old.slice(0, -end.length) : old : from !== undefined ? old.replaceAll(from, to) : old);
    return /[$`]/.test(written) ? [] : [`${old} becomes ${path.basename(written)}`];
  }

  /** Which files really get to the folder they are sent to, and what happens to others there. */
  private static async landAsync(earlier: readonly CommandStep[], work: Work, files: readonly FoundFile[], target: CommandWord, goal: string, folder: string): Promise<Landing> {
    const name: string = target.text.replace(/(?<=.)\/$/, ""), keeps: boolean = work.words.some(t => /^-\w*n/.test(t.text));
    const isMade: boolean = earlier.some(({ words }) => words[0]?.text === "mkdir" && words.some(t => path.normalize(`${t.text}/`) === path.normalize(`${target.text}/`)));
    const isThere: boolean = await stat(goal).then(t => t.isDirectory(), () => false), isFolder: boolean = isMade || isThere, makes: boolean = isMade && !isThere;
    if (!isFolder && files.length === 1 && !target.text.endsWith("/"))
      return { makes, files, isMaybe: keeps, problems: [] };
    const none: string = isFolder ? "" : await CommandReach.noFolderAsync(folder, name);
    if (!isFolder && work.isOneByOne && !target.text.endsWith("/"))
      return { makes, files, isMaybe: keeps, problems: [keeps ? `T${none}, so only one file gets that name` : `T${none}, so each file replaces the one before and only the last is left`] };
    if (!isFolder)
      return { makes, files: [], isMaybe: false, problems: [`t${none}`] };
    const nameOf = (file: FoundFile): string => path.basename(file.path).toLowerCase();
    const there: ReadonlyMap<string, boolean> = new Map((await Promise.all([...new Set(files.map(nameOf))].map(async (t): Promise<readonly [string, boolean | null]> =>
      [t, await stat(path.join(goal, t)).then(u => u.isDirectory(), () => null)]))).filter((t): t is readonly [string, boolean] => t[1] !== null));
    const different: number = new Set(files.map(nameOf)).size, same: number = files.length - different;
    if (keeps) {
      const seen: Set<string> = new Set();
      const landed: readonly FoundFile[] = files.filter(t => !there.has(nameOf(t)) && seen.size < seen.add(nameOf(t)).size), left: number = files.length - landed.length;
      return { makes, files: landed, isMaybe: false, problems: left === 0 ? [] : landed.length === 0 ? ["all these names are taken there"] : [`Leaves ${left} here, because the name is taken in ${name}`] };
    }
    // A folder doesn't replace another one: that fails, or fills it up.
    const isMaybe: boolean = files.some(t => t.isFolder && there.has(nameOf(t))) || [...there.values()].includes(true);
    return { makes, files, isMaybe, problems: [...there.size > 0 && !isMaybe ? [`Replaces ${there.size} that ${there.size === 1 ? "is" : "are"} already in ${name}`] : [],
      ...same > 0 ? [`${same} ${same === 1 ? "is" : "are"} lost, because other files have the same name`] : []] };
  }

  private static count(files: readonly FoundFile[]): string {
    const folders: number = files.filter(t => t.isFolder).length, plain: number = files.length - folders;
    const parts: readonly string[] = [...plain > 0 ? [`${plain} ${plain === 1 ? "file" : "files"}`] : [], ...folders > 0 ? [`${folders} ${folders === 1 ? "folder" : "folders"}`] : []];
    return parts.join(" and ");
  }
}
