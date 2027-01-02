# Adding the terminal module to an app

This guide says how an app on Noldova Desktop adds the terminal module and what it needs.
[ARCHITECTURE.md](ARCHITECTURE.md) describes the module's parts.

## Where it stands

- The module ships as the npm package `@noldova/terminal`, with `module.json` and its runtime part.
  It pins its window part's package, `@noldova/terminal.window`, and its protocol's, `@noldova/terminal.protocol`, at its own version ([ARCHITECTURE.md](ARCHITECTURE.md#the-package)).
- What works today, and CI checks on Linux x64, Windows x64 and macOS arm64 and, on pushes to `main`, on macOS x64: the three packed packages install into an app, and the runtime part activates from the installed files and opens a terminal.
- The shells start and end through Noldova Desktop's pseudo-terminals, with the module's own node-pty, so an app's runtime records them and ends what they leave running ([ARCHITECTURE.md](ARCHITECTURE.md#ending-a-shell)).
- The agent tools register with Noldova Desktop's tool registry, and raise their permission requests through Noldova Desktop's permission contract: an app answers them with its permissions module's answerer, and without one every request is denied and only `terminal_list` works ([ARCHITECTURE.md](ARCHITECTURE.md#the-permission-request)).

## Pinning and listing the module

An app pins the module's package exactly in its root `package.json` and lists it in `desktop.modules` as a module from a package, as Noldova Desktop's `documents/MODULES.md` ("Modules from packages") says:

```json
{
  "dependencies": {
    "@noldova/terminal": "0.0.24"
  },
  "desktop": {
    "modules": [
      { "id": "terminal", "package": "@noldova/terminal" }
    ]
  }
}
```

- The module accepts Noldova Desktop from the version the root `package.json` pins, which it builds and tests with, up to 0.1.0, its `module.json`'s `noldovaDesktop`, so an app moves to a Noldova Desktop release that doesn't break modules without a Terminal release.
- The package takes `@noldova/desktop.runtime` and `@noldova/desktop.protocol` as peers at that range, which the app's own install of Noldova Desktop meets.
- The package and `@noldova/terminal.protocol` both take context's `@noldova/context.core`, `@noldova/context.exceptions` and `@noldova/context.json` as peers at `>=0.0.18 <0.1.0`: both check values with context.core's checks, and the protocol reads its messages through context's `JsonReader` and throws context's `ArgumentException` and `JsonException`, so an app catches those from context's packages.
  An app whose install pins an earlier context version moves it to 0.0.18 or later in the same change that takes this Terminal version.
- The window part's package takes the app's packages its compiled part imports as optional peers, from those `src/noldova.terminal.window/package.json` declares: Angular's `@angular/cdk`, `@angular/common`, `@angular/core`, `@angular/forms` and `@angular/platform-browser` from the Angular the part builds with to the next major, `>=22.3.2 <23.0.0`, `@noldova/desktop.protocol` and `@noldova/desktop.window` at `module.json`'s `noldovaDesktop`, `@noldova/ui.components.angular` from the kit version the root `package.json` pins to 0.1.0, and context's `@noldova/context.core`, since it checks values with context.core's checks, `@noldova/context.exceptions`, since its exceptions extend context's `Exception` and it throws context's `ArgumentException`, and `@noldova/context.json`, whose `JsonValue` it takes, each at `>=0.0.18 <0.1.0`.
  Packing keeps only the peers the compiled part's scripts and declarations import, so a package that is only a type in the scripts is named only where the declarations import it.
  The app's window workspace holds them, and Noldova Desktop's build installs the window part's package there.
  An app whose window workspace pins a kit below that range moves it into the range first, in the same change that takes this Terminal version or before it, since npm refuses the window part's package against an earlier pin; the window part draws its completion list with the kit's `nol-completion-list`, for one.
- The app's window workspace pins `@angular/common` and `@angular/forms` at 22.3.2 itself, as it pins its other Angular packages.
  `@angular/cdk` 22.3.2, which `@noldova/desktop.window` takes, accepts any 22 or 23 release of them, so without the pins npm installs the newest release of them, and once that is newer than the app's `@angular/core`, its own exact peer on `@angular/core` conflicts with the app's pin, and the install stops with ERESOLVE.
  The window part's peers can't settle this, since npm settles the cdk's range before them, and Noldova Desktop's own window package does the same installed alone; Noldova Desktop's `documents/BUILD.md` makes these pins the app's job.
- The packages come from npm.

## What the person's computer needs

| System | Minimum |
|---|---|
| Windows | Windows 10 version 1809, build 17763, on x64 |
| Linux | glibc 2.28, on x64 |
| macOS | Intel or Apple silicon |

On a system below its minimum, the runtime part doesn't start: it writes the reason to the module's log and its activation fails with that reason.

The module runs elevated and not elevated on Windows.

## Its native dependency

The runtime part runs shells through `node-pty` at an exact version, which ships prebuilt binaries for all six targets.

- An app's install doesn't need node-pty's install scripts: `npm install --ignore-scripts` leaves a working module, and CI installs it that way.
  With scripts on, node-pty's `install` script checks that a prebuild exists for the target and compiles from source only when none does, and its `postinstall` copies the Windows pseudo console's files next to a local build.
- A packaged app keeps node-pty's files unpacked, since a native addon and its helper programs can't load from inside an archive: Noldova Desktop's packaging unpacks every native file of the target, node-pty's `conpty.dll` and `OpenConsole.exe` on Windows and its `spawn-helper` on macOS among them; it leaves out the prebuilds and ConPTY builds of other targets, but a native file of another platform that a package ships stays, such as node-pty's macOS `spawn-helper` in a Linux package, as its BUILD.md, Layout, says.

## Activating the runtime part

Noldova Desktop activates the runtime part with its context, and the app doesn't call it itself.

```ts
import { RuntimePart } from "@noldova/terminal/runtime";

const part = new RuntimePart();
await part.activateAsync(context);
// ...
await part.deactivateAsync();
```

- Activation registers the `terminal.*` methods, declares the `terminal.*` events that `module.json` lists, and publishes the service `terminal.owners` ([Terminals tied to the app's own things](#terminals-tied-to-the-apps-own-things)).
- Deactivation ends every shell, and calling it again does nothing.
- The module's settings are on Settings' Terminal page: Default shell, `terminal.defaultShell`, for this device, where empty leaves the shell to the runtime's default, Output kept per terminal, `terminal.outputLimit`, in MB from 10 to 10,000, 100 by default, Font size, `terminal.fontSize`, for this device, in pixels from 8 to 32, 12 by default, which sizes every terminal; no text size under Appearance changes it, Suggest earlier commands, `terminal.suggestions`, on by default ([ARCHITECTURE.md](ARCHITECTURE.md#earlier-commands)), Color typed commands, `terminal.commandColors`, on by default ([ARCHITECTURE.md](ARCHITECTURE.md#command-colors)), Complete with a list, `terminal.completionList`, on by default ([ARCHITECTURE.md](ARCHITECTURE.md#completion-list)), Open clicked links, `terminal.linkClick`, In your browser by default, or In the app's browser, whatever the app's Links settings say, Restore terminals at start, `terminal.restoreTerminals`, on by default ([New Terminal and the app's own terminals](#new-terminal-and-the-apps-own-terminals)), and Window commands, `terminal.windowCommands`, none by default.
- An app keeps a window key working while a terminal has the focus by naming its command in Window commands, through its defaults, as `{ "desktop": { "settingDefaults": { "terminal.windowCommands": ["<module>.<command>"] } } }` in its root `package.json`, which Noldova Desktop reads from 0.0.30. A key that `findWindowCommand` maps to a named command goes to the window, on every system, so the person's own binding of that command decides the key; every other key keeps its routing.
  Default shell and Output kept per terminal apply to terminals opened afterwards; Suggest earlier commands applies at once in the window, and leaves PowerShell's own predictions to the person's profile.

## Where new terminals start

A new terminal starts in the person's home folder unless the app gives the folder.
The app's window part provides it with `TerminalStartFolder`, and the terminal asks for it each time it opens a terminal without a folder of its own, so the folder is never stale:

```ts
import { TerminalStartFolder } from "@noldova/terminal/window";

const unregister = TerminalStartFolder.provide(context, () => project.folder);
// ...
unregister();
```

- A window takes one provider, and a second `provide` throws until the first is removed.
- The provider gives an absolute folder, or `null` for the home folder.
  A blank, relative or over-long folder, or a provider that throws, opens the home folder instead, and the app's own log says so.
- `terminal.new` takes optional arguments, so the app's own menus can open a terminal somewhere specific: `{ folder, shellId, tabGroup, owner }`, where a given folder wins over the provider's, `shellId` is one of `terminal.shells`' ids and `tabGroup` the id of the tab group to open the tab in, as Noldova Desktop gives it to the tab row's buttons.
  A `null` or absent `folder` opens the start folder, a `null` or absent `shellId` the default shell, and a `null` or absent `tabGroup` the group Noldova Desktop chooses.
  In a window that shows its terminals as documents `tabGroup` has no effect ([below](#terminals-as-documents)).
  It refuses a relative folder, a blank shell or tab group, or another field.
- The runtime refuses a folder that is absolute only on another platform, such as `C:\work` on Linux or `/work` on Windows.
- A folder that no longer exists opens the terminal in the home folder: the module's log says so, and the terminal's first line says so in dim italics, above the shell's first prompt.

### Terminals as documents

An app whose window is its terminals shows them as documents with `TerminalStart`, in its window app's entry before the window starts:

```ts
import { TerminalStart } from "@noldova/terminal/window";

TerminalStart.openAsDocuments();
```

- Every terminal tab then opens in the document area, as the document `terminal.document`, rather than in the bottom dock; the tab keeps its title, glyph, tab row, rename and Restart.
- The window registers the document in place of the bottom view `terminal.session`, so a dock terminal tab that a saved layout still holds never shows.
- New Terminal's key is Cmd+T on macOS and Ctrl+Shift+T elsewhere, in place of Ctrl+Shift+\`.
  This document's other sections name the dock's key, Ctrl+Shift+\`.
- A terminal opened from a terminal document's tab row stands right after that document; `terminal.new`'s `tabGroup` has no effect.
- Toggle Terminal shows the terminal used last, or gives the focus back from it, and hides nothing.
- Once the window's first activation ends, it forgets the saved layout's terminal tabs whose terminals are gone and opens the reopened terminals the layout didn't hold.
  Unless the app already takes New Terminal, the last run's terminals come back or, with Restore terminals at start, `terminal.restoreTerminals`, off, are gone for good, and a reload keeps the terminals that run either way.
  While the app takes New Terminal, the window leaves the last run's terminals alone, whatever the setting says: it neither opens nor forgets them.
- Each window has its own terminals, those without an owner, and, unless the app already takes New Terminal, brings them back after a restart; a new window opens with a new one.
  Closing a window while another stays open ends its terminals, but one in which something may still run moves to another window, which opens its tab, also while the app takes New Terminal.
- A window in which no terminal has a tab then opens one, unless the app already takes New Terminal ([below](#new-terminal-and-the-apps-own-terminals)): the default shell in the start folder, for the app's new owner; one that can't open leaves the window without one, and the module's log says so.
- The function `openAsDocuments` returns takes the request back for the next activation; a window that already started keeps its documents.
- An app that never asks keeps its terminals in the bottom dock and opens none at start, as before.

### Features an app names

Some features show only in an app that asks for them, so an app that takes a new version looks and works as before.
The window app's entry names them before the window starts:

```ts
import { TerminalFeature, TerminalStart } from "@noldova/terminal/window";

TerminalStart.offer(TerminalFeature.Find);
```

- `Find` adds the commands Find in terminal, `terminal.find`, Find next and Find previous in terminal, `terminal.findNext` and `terminal.findPrevious`, and Clear terminal, `terminal.clear`.
  In a window that shows its terminals as documents they have keys: Cmd+F, Cmd+G, Cmd+Shift+G and Cmd+Shift+K on macOS, and Ctrl+Shift+F and Ctrl+Shift+K for find and clear elsewhere.
- Find searches the lines loaded in the window, not older ones that load once the person scrolls up, so "No matches" can be said of a terminal that holds the text further up.
- Clear terminal empties the terminal down to the line the cursor is on, also of the lines stored for scrolling up. It can't be taken back.
- The function `offer` returns takes its names back for the next activation; a window that already started keeps its features.

## Terminals tied to the app's own things

An app can tie a terminal to something of its own, such as a chat, with an owner: a string of 1 to 256 characters it chooses, starting with its module's id, such as `example.chat/42`.
A window shows the terminals without an owner and one owner's at a time; the others' tabs close, their shells keep running, and their output keeps being kept.
When an owner shows again, its tabs reopen where the person left them, in the dock or group they were in, and a dock the person collapsed stays collapsed.
The app's window part provides the window's owners, and shows its current owner after each activation, since a reload shows none:

```ts
import { TerminalOwners } from "@noldova/terminal/window";

const owners = TerminalOwners.provide(context, () => settings.chatTerminals ? `example.chat/${chat.id}` : null);
await owners.showAsync(`example.chat/${chat.id}`);
// The person switches to another chat:
await owners.showAsync(`example.chat/${other.id}`);
// The chat is deleted:
await owners.closeAsync(`example.chat/${chat.id}`);
// ...
await owners.removeAsync();
```

- A window takes one provider, and a second `provide` throws `OwnersProvidedException` until the first is removed.
- The function gives the owner a terminal from Terminal's own + and Toggle Terminal's first open take, or `null` for none; Terminal asks it at each open.
  A blank or over-long owner, or a function that throws, opens a terminal without an owner, and the app's own log says so.
  The function gives the owner the window shows: a terminal for another opens without a tab, so the person sees nothing open, and the app's own log says so.
- The shell menu's rows, Ctrl+Shift+\` and the View menu always open a terminal without an owner, unless the app takes New Terminal ([below](#new-terminal-and-the-apps-own-terminals)).
  The app's own entry opens one for an owner by running `terminal.new` with `{ owner, tabGroup }`; a terminal for an owner the window doesn't show opens without a tab until its owner shows.
- `showAsync(null)` hides every owned terminal.
- `closeAsync(owner)` ends the owner's terminals in every window, as closing their tabs does, and forgets them for the next run.
  The app's runtime part does the same with no window open through the runtime service `terminal.owners`, which needs `terminal` among its module's dependencies.
  It reads the service with `RuntimeTerminalOwners` from `@noldova/terminal.protocol`, a peer at Terminal's exact version, so its install needs neither `@noldova/terminal` nor the window package's Angular peers.
  The check holds only while the app and Terminal install one copy of the protocol package; with a second copy, such as one at another version, `getService` throws a `PackageCopiesException` that says so:

```ts
import { RuntimeTerminalOwners } from "@noldova/terminal.protocol";

await context.getService("terminal.owners", RuntimeTerminalOwners).closeAsync(`example.chat/${chat.id}`);
```

- An agent's terminal belongs to its chat when the app binds the agent session to the chat's owner as it opens the session, with the binding `terminal.owner` ([Agent permissions](#agent-permissions)), or before the agent runs with `bindAgentSession(agentSessionId, owner)` on the same service, which takes over the binding until `unbindAgentSession(agentSessionId)` unties it; that one goes when the session ends.
  The agent's terminals then show, hide and close with the chat, the person types into them and closes them, and they stay open after the agent's turn; every agent session bound to the same owner reaches them too, the chat's next one and one running at the same time.
  Closing the owner unbinds the sessions `bindAgentSession` bound, so an agent's terminal they open after the close has no owner and closes with its session; a session's `terminal.owner` binding stays for its life.
  So when the owner goes away, such as a deleted chat, the app ends the owner's agent sessions first and closes the owner after: an agent's open between the close and the session's end would make a terminal of the closed owner, which no window shows. Bind with `bindAgentSession` before the session's first call, since a binding made after the session ended stays until `unbindAgentSession`.

```ts
const owners = context.getService("terminal.owners", RuntimeTerminalOwners);
owners.bindAgentSession(agentSessionId, `example.chat/${chat.id}`);
```

- The app adds its own entries to the tab row's new-terminal menus with groups in Terminal's places `terminal.tabRow`, after + and the shell menu, and `terminal.shellMenu`, after the shells, as Noldova Desktop's `documents/MODULES.md` ("Menus and toolbars") describes; each item runs one of the app's own commands, which gets the row's `tabGroup`.

### Running commands in an owner's terminal

When the person runs commands from the app's own content, such as a shell code block in a chat's reply, the app runs them in a terminal of the owner with `runAsync(owner, command, folder, shellKinds)`.
It runs them only when the person asks, such as with a Run button, and shows the owner first:

```ts
import { TerminalOwners, TerminalShellKind } from "@noldova/terminal/window";

const owner = `example.chat/${chat.id}`;
if (TerminalOwners.canRun(block.text)) {
  await owners.showAsync(owner);
  const sessionId = await owners.runAsync(owner, block.text, chat.folder, [TerminalShellKind.Bash, TerminalShellKind.Zsh]);
}
```

- The runtime types the commands into the owner's newest free terminal of one of the kinds, and an empty list of kinds takes any.
  It takes only a terminal in the run's folder: the folder its shell last reported, with Git Bash's `/c/...` read as the Windows folder it names and a WSL distribution's as the folder in its own file system, `\\wsl.localhost\<name>\...`, so its `/mnt/c/...` isn't `C:\...`, or its start folder while its shell reported no absolute one, and none for a Git Bash report outside the drives such as `/usr/bin`, compared as the file system resolves both, within a second each or else as written, without a trailing separator and, on Windows, without case or the slashes' direction; a folder that no longer exists counts as the home folder a run for it starts in, and a run with a `null` folder takes any.
  A terminal is free when it is a person's terminal, not an agent's, its shell runs and has the shell integration, and it is at its prompt with nothing typed after it.
  A new prompt after a command can make a terminal free immediately; otherwise, recent typing can keep it busy for up to a second.
  A shell without the integration can't be told free, so each run there opens a new terminal.
  Command Prompt is such a shell by design, so each run with `[CommandPrompt]` opens a new terminal: telling an idle one from a busy one would need marks in its prompt, which would hand the programs it runs the integration's nonce ([ARCHITECTURE.md](ARCHITECTURE.md#running-an-apps-commands)).
- A run's end comes at its command's end, before the shell draws its next prompt. So when the owner's newest such terminal is still drawing its prompt, as right after the last run's end, the runtime waits up to 10 seconds for the prompt, holding the terminal as a run that is starting, and types there once it is free; the wait ends when the terminal closes. Otherwise, or when it isn't free after the wait, the run takes the newest free terminal. While the owner's terminals or the connection's are closing, a run that names none types nothing and answers `Ended` naming the newest of them. When there is none yet, as while the owner's only terminal is still opening, a run caught by its owner's close waits for the close to end and then runs as usual, in a new terminal, and a run whose own connection is closing fails at once and opens nothing, since no one is left to get its answer.
- With no free terminal, it opens one for the owner in the folder, or the app's start folder for `null`, else the home folder, which also stands in for a folder that no longer exists.
  The new terminal runs the Default shell setting's shell when it is of the kinds or the list is empty, else the first installed shell of the kinds, and the commands are typed once its shell is ready.
  With no shell of the kinds installed, nothing opens and nothing is typed, since a shell of another kind would read the commands differently: `runAsync` throws `RunShellKindsMissingException`, a `TerminalRunRefusedException` for `shellKinds`, with a message an app can show that names the kinds, such as "The commands weren't run, and nothing opened: no shell of the kinds they need is installed (Bash or Zsh)."
- The commands go in as a paste would type them: inside a bracketed paste when the shell asked for one, so several lines run as their paste would, then Enter once; blank lines at their start and line breaks at their end are dropped, so the first command stays on the prompt's line, which a pasted line break would leave empty in a shell that takes bracketed pastes.
  Their typing counts as the person's keys.
- They go in only if nothing was typed into the terminal since the run picked it, and, for a shell with the integration, onto an empty prompt line, so keys the person typed meanwhile never run with them.
  A shell without bracketed paste, such as Command Prompt, takes a tab as completion, so commands holding a tab aren't typed there.
- `runAsync` resolves with the terminal's session id once the commands are typed; a new terminal's tab opens only after that, so the person can't type into it first.
- While the window shows the owner, the terminal's tab shows and its pane takes the focus, as a new terminal's does, unless the person moved the focus elsewhere meanwhile; a terminal of an owner the window doesn't show gets its tab when that owner shows.
- It throws a `TerminalRunRefusedException` before anything opens or is typed, naming in `parameter` the refused field, as one subclass per refusal: `RunArgumentRefusedException` for `owner`, `command`, `folder` or a kind such as `shellKinds.1`, with the validator's `reason`; `RunShellKindsMissingException` for `shellKinds` when no shell of the kinds is installed; or `RunPartInactiveException` for `context` while Terminal's window part isn't active.
- It throws `TerminalRunNotTypedException` once the terminal's tab shows, when the runtime picked or opened a terminal but typed nothing, with the terminal's `sessionId` and a `TerminalRunOutcome` as `reason`: `Input` for keys typed meanwhile or text on the prompt line, `Tab` for a tab without bracketed paste, `Ended` for a terminal that ended, closed or restarted first.
- `TerminalOwners.canRun(command)` says whether `runAsync` takes the commands: not blank, at most `TerminalOwners.maximumCommandLength`, 16,384 UTF-16 code units, no control character but line breaks and tabs, and no format or default-ignorable character (Unicode category Cf or property Default_Ignorable_Code_Point) outside an emoji, such as a bidirectional mark, a zero-width character, a variation selector or a tag character, which would make a code block read differently from what runs.
  Terminal never logs the commands, and a refusal never holds them.

### Running commands in a given terminal, and reading what a run printed

An app that shows a terminal itself, such as one under a chat's code blocks ([Showing a terminal in the app's own page](#showing-a-terminal-in-the-apps-own-page)), keeps running into that terminal with `startRunAsync(owner, command, folder, shellKinds, target)`, and reads back what each run printed with `readRunOutputAsync(run, maximumLines)`:

```ts
import { TerminalOwners, TerminalRunBusy, TerminalRunNotTypedException, TerminalRunOutcome, TerminalRunTarget } from "@noldova/terminal/window";

try {
  const run = await owners.startRunAsync(owner, block.text, chat.folder, kinds, new TerminalRunTarget(chat.sessionId, TerminalRunBusy.Refuse));
  block.run = run;
}
catch (error) {
  if (error instanceof TerminalRunNotTypedException && error.reason === TerminalRunOutcome.Busy)
    block.askStopOrNew = true;
}
// Once the next block's run starts:
const output = await owners.readRunOutputAsync(block.run);
```

- `startRunAsync` with a `null` target is `runAsync`, and gives the run instead of the session id.
- With a target, the commands go only into that terminal, which is a person's terminal of the owner, of one of the kinds, that the window reaches; for any other, alike whether it doesn't exist, closed or isn't the owner's, nothing is typed and the run throws `TerminalRunNotTypedException` with the reason `Ended`, so the app runs the commands in a new terminal.
  No tab opens or shows for it, since the app shows the terminal.
- A target still drawing its prompt, as right after the last run's end, is waited for first, up to 10 seconds, held as a run that is starting, and the wait ends when the terminal closes. A target whose owner's terminals or connection's are closing answers `Ended` at once and types nothing.
  A target whose shell is then busy, running a command or with text on its prompt line, gets nothing typed: with `TerminalRunBusy.Refuse` the run throws `TerminalRunNotTypedException` with the reason `Busy` at once, and with `TerminalRunBusy.Interrupt` Terminal waits up to two seconds for a command it can interrupt and, if it sends Ctrl+C, up to two more seconds for an empty prompt; it types once the terminal is free, and throws with `Busy` when it stays busy; a line that doesn't start, such as one the person is still typing, gets no Ctrl+C.
  A target that is still opening when the run comes, as while the window's tabs are brought back, gets nothing typed either and throws with `Busy`, once the tabs are back.
  A shell without the integration can't be told free, so a run into it is always busy.
  A run that comes while another run into the same target is still starting is busy too, so two Runs at once never type into each other's line.
- An app that shows the run's terminal in its own pane, as a chat does under its code blocks, passes `shown`, `startRunAsync(owner, command, folder, shellKinds, target, shown)`, so no tab opens or takes the focus, for a new terminal or a free one the run reuses, now or when the owner shows; the person's typing stays where it is.
  `shown` gets the terminal's session id before anything is typed, so the app attaches its pane then: a new terminal's shell starts at that pane's first fit and draws the commands at its width, or at 80 columns once the window closes or detaches the pane before it fits, or once the pane hasn't fit within 10 seconds.
  The terminal stays in the window's terminal list and the agents' tools, and its tab opens only when the person opens it.
  A window's runs with `shown` start one at a time.

  ```ts
  const run = await owners.startRunAsync(owner, block.text, chat.folder, kinds, null, sessionId => chat.showTerminal(sessionId));
  ```
- `TerminalRun` holds the terminal's `sessionId`, the run's `runId`, and `ended`, which resolves once with a `TerminalRunEnd` when the run's commands have ended, and never rejects:
  - `"Command"` when the shell's integration marked the end of the run's last command, with that command's `exitCode`, or `null` when the shell gave none, as a bash before 4.4 with `promptvars` off doesn't for a subshell such as `(exit 3)`; a Ctrl+C, from `Interrupt` or from the person, ends a command like any other.
  - `"NoIntegration"` when the shell has no integration to mark it, such as Command Prompt, or a WSL distribution whose login shell is neither bash nor zsh; it has already resolved when `startRunAsync` resolves, so an app never shows such a run as running.
    The integration marks that it loaded before the person's startup files run, so a slow profile only delays the run. A new terminal's shell that sent no such mark within 10 seconds, as when its integration failed to load, counts as having none: the run is typed then and ends this way, and the shell's later marks don't change it, though its commands may still run.
  - `"TerminalEnded"` when the terminal's shell exited or restarted, the terminal closed, or the runtime started again first.

  A run's `ended` has resolved before a later run the window starts into the same terminal resolves `startRunAsync`, since Terminal ends a run still waiting before it types the next.
  A run of several lines ends with its last line's command; in a shell that takes no bracketed paste, such as macOS's bash 3.2, a command that goes on over several lines marks one end for them all, so its run ends as the next run is typed or the terminal ends.

  ```ts
  const end = await run.ended;
  block.state = end.endedBy === "NoIntegration" ? "idle" : "ended";
  block.exitCode = end.exitCode;
  ```
- `readRunOutputAsync` gives the run's lines from the prompt where its commands were typed up to the prompt where the next run into the same terminal typed its own, or up to the cursor's line for the latest run, so the commands the person typed in between, and their output, are in it.
  It gives the last `maximumLines` of them, 2,000 unless asked, at most `TerminalOwners.maximumRunLines`, 5,000, each from its start, and `cutLines` counts the earlier ones cut by the limit or no longer on the terminal's screen and in its scrollback, the last 1,000 lines above the screen, such as older lines or ones the shell erased, as `clear` does.
  Each `TerminalLine` has its `text` and its `runs` of colors and styles: a color is `TerminalOwners.defaultColor`, a palette index from 0 to 255, or an RGB color `0xRRGGBB` offset by `TerminalOwners.rgbColor`, and a style is a sum of `TerminalTextStyle` flags.
- It throws `TerminalRunNotFoundException` for a run whose output Terminal can't give, or whose ids it refuses: one its terminal no longer keeps, as it keeps the latest 100 runs of each, one whose shell ended or restarted, or one whose terminal Terminal no longer has, such as after its runtime started again; so an app reads a run's output as soon as it wants to keep it, such as when the next run starts.
  Other `maximumLines` throw a `RunLinesRefusedException`, which names the number and the limit.
- Only the app reads a run's output, and only from the person's terminals: no agent's tool reads it.

### Showing a terminal in the app's own page

An app can show a live terminal inside its own page, such as under the code block whose commands ran in it, with `EmbeddedTerminal`:

```ts
import { EmbeddedTerminal } from "@noldova/terminal/window";

const embedded = EmbeddedTerminal.open(sessionId, environmentInjector, 15);
host.append(embedded.element);
embedded.focus();
// Later, under another block:
otherHost.append(embedded.element);
// When the app no longer shows it:
embedded.dispose();
```

- It is Terminal's own pane for the session, with its keys, links, look and snapshot, so the person types into the shell there as in a terminal tab; the session stays open when the app disposes of its element.
- While Noldova Desktop makes the window see-through, the terminal's own background is clear, so the app's page paints the one behind it. The text's colors are chosen for the nearest solid background inside the panel, such as that of the app's own box around the terminal, else for the panel's, the kit's `--nol-view-surface`.
- Its shell gets the element's width in columns and the rows the app asks for, from 1 to 1,000; other rows throw an `EmbeddedRowsRefusedException`.
  The element is only as tall as the rows drawn so far, from the screen's top to the cursor's row, up to those rows, and its terminal scrolls once they fill; `rows` gives how many it shows.
  `setMaximumRows(rows)` changes them, such as when the app's page changes height; fewer rows than are drawn shrink the element, and its terminal scrolls inside.
  `fillHost()` makes the element as tall as its host instead, which needs a height of its own, such as a flex item's, and gives the shell the rows that fit there, following the host as it resizes, until the next `setMaximumRows`; the rows drawn end at the element's bottom, so the prompt's row stays there and earlier output shows above it.
  So a one-line terminal under the app's content opens with 1 row, grows with `setMaximumRows(12)` and fills its part with `fillHost()`, with the prompt's row at its bottom each time.
  `setInsetShown(false)` drops the element's inset, 0.375rem above its first row and below its last, so it is exactly as tall as its rows, such as a one-row terminal that centres its row in a line of the app's own height, and `setInsetShown(true)` brings it back.
  While a full-screen program, such as an editor, has the alternate screen, it shows all of them, and `isFullScreen` is `true`.
- `rowHeight` gives a row's height in CSS pixels, 0 until the pane has shown, and follows the pane as it draws or resizes, such as when the font size changes.
  The element is taller than its rows by its inset, so an app counts the rows its page has room for from `rowHeight`, never from the element's height divided by `rows`, which overstates a row; each change of `setMaximumRows` resizes the shell, and an idle shell, such as Git Bash on Windows, may redraw over the person's next key.
- It takes the focus only when the app calls `focus()`, and, called while its terminal still loads or while it is hidden, once it shows with its terminal; it never takes the focus as it opens, so typing elsewhere never goes into its shell.
- The app moves `element` between hosts as it likes, without the session reopening.
  `setShown(false)` stops its drawing, such as while the app keeps it out of its page, and `setShown(true)` draws it again; an element the app takes out of its page without `setShown(false)` still counts as shown, so it keeps sizing the shell, and a terminal tab of the session draws at its size until the person focuses the tab.
- `hasEnded` turns `true` when the session's shell ends; the element keeps its last screen and takes no typing.
- One shell has one size, so within a window one shown pane of the session sizes it, the element or a terminal tab or panel of the session: the one the person focused or typed in last, else the one opened last; a pane that opens takes the size from no pane the person has focused, even once the focus has left it, so the element opening, or opening again as the app shows its page again, never resizes a terminal the person typed in, and takes the size once the app calls `focus()`.
  The others draw at that size, clipped, or with blank space to their end; when a taller pane sizes it and more rows are drawn than the element shows, the element shows the last of them.
  A pane that shows again sizes the shell once it is focused, or once the sizing pane hides or goes, so a terminal tab never stays at the element's size after the element goes.
  Panes in different windows each size the shell when they change, as before.
- The injector is the app's `EnvironmentInjector`, which gives the window's services, such as its clipboard.
  It throws `TerminalNotActiveException` while Terminal's window part isn't active in the window.

### Toggle Terminal and the app's own terminal

An app that shows a terminal of its own in its page, such as a line under its content, can take Toggle Terminal, `terminal.toggle` (Ctrl+\`), for it with `TerminalToggle`:

```ts
import { TerminalToggle } from "@noldova/terminal/window";

const unregister = TerminalToggle.provide(context, () => {
  if (!line.isShown)
    return false;
  line.toggleFocus();
  return true;
});
// When the app stops showing its terminal:
unregister();
```

- Toggle Terminal runs the app's function first, at each press, and shows or opens a terminal in the Terminals panel only when it answers `false`.
  A function that throws, or whose promise fails, counts as `false`, and the app's log says why.
- A window takes one provider, as for `TerminalStartFolder`: a second throws `ToggleProvidedException` until the first one's `unregister` runs.
- New Terminal, `terminal.new` (Ctrl+Shift+\`), and the View menu's New Terminal open a terminal in a tab, unless the app takes New Terminal too, as below.

### New Terminal and the app's own terminals

An app that opens terminals of its own, such as with `TerminalLauncher`, can take New Terminal, `terminal.new` (Ctrl+Shift+\`), for them with `TerminalNew`:

```ts
import { TerminalNew } from "@noldova/terminal/window";

const unregister = TerminalNew.provide(context, async () => {
  await chat.openTerminalAsync();
});
// When the app stops opening its own terminals:
unregister();
```

- New Terminal's key, the View menu's New Terminal, command search and the shell menu's default row call the app's function, at each use, and open no tab.
  A function that throws, or whose promise fails, opens nothing, and the app's log says why.
- A `terminal.new` whose arguments give a folder, shell, tab group or owner, a shell menu row's `terminal.newWithShell`, + and Toggle Terminal's first open still open a terminal in a tab.
- While a provider is in place, the last run's terminals are left alone, at the window's start and when the runtime starts again, whatever the setting Restore terminals at start, `terminal.restoreTerminals`, says: they are neither opened nor forgotten.
  Without one at that moment, the setting decides: on, they come back; off, they are gone for good, and in the bottom dock the window also reopens no tabs for the terminals the runtime still has.
  In a window that shows its terminals as documents, the rules under [Terminals as documents](#terminals-as-documents) hold, and a terminal that another window hands over opens its tab in either case.
- The person turns the setting on and off on Settings' Terminal page; Noldova Desktop doesn't yet let an app set a module setting's default, so an app can't do it for them.
- A window takes one provider: a second throws `NewTerminalProvidedException` until the first one's `unregister` runs.
- Without a provider, New Terminal opens a terminal in a tab, as before.

## Terminals the app launches

An app can open a terminal of its own for the person, such as one to sign in to a tool: with variables laid over the shell's environment, a notice above the shell's first output, and a promise of how its shell ended.
Nothing runs without the person: the notice says what to run, and nothing is typed into the shell.

```ts
import { TerminalLaunch, TerminalLauncher, TerminalLaunchRefusedException } from "@noldova/terminal/window";

const launched = await TerminalLauncher.openAsync(context, new TerminalLaunch(project.folder, { AGENT_HOME: agentHome },
  "Run `agent login` to sign in, then close this terminal.", "Sign in"));
const end = await launched.ended;
// end.endedBy is "Exit", "Close" or "Detach", and end.exitCode the shell's exit code or null.
```

- `context` is the calling part's own; the app's module needs `terminal` among its dependencies.
  The terminal's own window part opens the tab, and refuses every launch while it isn't active.
- The folder is absolute, or `null` for the start folder the app provides, else the home folder.
  A folder that no longer exists is refused and never replaced with another, so nothing opens.
- The variables lie over the environment the shell starts from, and under the shell integration's own; on Windows a variable replaces the one whose name matches in any case.
  Each name is portable: a letter or `_`, then letters, digits or `_`, at most 256 characters, and no two names differ only in case.
  A launch takes at most 256 variables, each value at most 32,767 characters without a null character, and at most 131,072 characters of names and values in all, which leaves room for the environment they lie over within what a program's start takes on macOS and Linux.
- These names are the terminal's own, in any case, and are refused: `TERM` and `COLORTERM`, which say what the terminal draws; `ZDOTDIR`, which the zsh integration sets; and every name that starts with `NOLDOVA_TERMINAL_`, which the shell integration uses.
- The values are never logged, saved or restored.
  The runtime holds them in memory only while the terminal is open, so that a Restart from its tab starts the shell with them again.
- The notice is at most 4,096 characters, and its line breaks start new lines; the runtime shows it dim and italic, as its own lines, with control characters replaced.
- The title is the tab's, at most 200 characters, else the shell's name.
  It isn't stored, so after a reload the tab shows the shell's name.
- `launched.closeAsync()` ends the terminal as closing its tab does, as when the app stops what the terminal was for, such as a sign-in the person cancels: its tab closes, its shell ends, and `ended` resolves `Close`.
  It resolves once the tab has closed, and does nothing for a terminal that already ended; a second call while the first is under way waits for the first, and a terminal the person closed meanwhile counts as closed.
- The command, the launch's fifth argument, is typed into the shell and entered once the shell is ready, as if the person typed it: the tab shows it, and its output follows.
  It is one line of at most 16,384 characters, with no line break, tab or other control character.
  The shell runs it as the person's own command, so pass only a command the app means the person to run, such as a provider's official installer.
  A Restart doesn't type it again.
- `commandEnded` resolves once with the launch's command's exit code when that command ends, while the terminal stays open, so the app can act on a sign-in or an install as soon as it finishes; commands the person types after it don't count.
  It resolves `null` when the launch has no command, when the terminal ends first, when the shell has no integration (Command Prompt, a WSL distribution without bash or zsh) or never took the command, when the person typed into the terminal before the command went in, when a Restart comes first, or when the shell gave no code or marked no end for it, as a bash before 4.4 with `promptvars` off doesn't for a subshell such as `(exit 3)`; it never rejects, and `ended` is unchanged.

  ```ts
  const launched = await TerminalLauncher.openAsync(context, new TerminalLaunch(null, {}, null, "Sign in", "tool auth login"));
  const exitCode = await launched.commandEnded;
  if (exitCode === 0)
    await launched.closeAsync();
  ```
- `firstPrompt` resolves once, at the shell's first prompt, which marks the shell ready for `writeAsync`, so an app that types into the line waits for it; it hears a prompt that comes before the launch's answer, and it rejects with `TerminalEndedException` when the terminal ends first.
  `marksPrompts` tells whether the shell marks its prompts, which it does when the runtime started it with Terminal's integration: PowerShell, bash and zsh do, while Command Prompt, other shells and a shell whose integration couldn't be written don't, and for those `firstPrompt` never resolves, so the app waits on it only when `marksPrompts` is `true`.
  `TerminalListener`'s `onPromptStarted` tells every prompt after it.

  ```ts
  const launched = await TerminalLauncher.openAsync(context, new TerminalLaunch(null, {}, null, null, null, false));
  if (launched.marksPrompts)
    await launched.firstPrompt;
  await launched.writeAsync("git status");
  ```
- The launch's sixth argument, `opensTab`, is `false` for a terminal the app shows only in its own page, such as a sign-in under a provider's row: no tab opens, the app passes the launched terminal's `sessionId` to `EmbeddedTerminal.open`, and the terminal runs and ends as a tabbed one does, so `closeAsync` ends it.
  The runtime lists it without a tab, so a window that opens again doesn't give it one either.
  The runtime ends it when the window that launched it closes or reloads, as the app's connection closing ends every launched terminal, and the app closes it with `closeAsync` once it no longer shows it.
- The launch's ninth argument, `keepsAlive`, is `true` for a terminal without a tab that should outlive a reload of the window that launched it, such as a long sign-in the person shouldn't lose to a reload: the runtime keeps it then, and still ends it when that window closes, so nothing outlives the window.
  The app keeps the `sessionId`, for example in its page's state, and its next page calls `TerminalLauncher.attachAsync(context, sessionId)`, which gives a `LaunchedTerminal` for the same terminal: its `ended`, `writeAsync`, `closeAsync` and `marksPrompts` work as the launch's did, its `firstPrompt` resolves at once when the shell has already shown a prompt, and its `commandEnded` resolves with `null` at the end, since the launch's command belonged to the page before.
  `attachAsync` rejects with `TerminalEndedException` when no open terminal the app may reach has the session, such as one that ended during the reload, and with `LaunchPartInactiveException` while Terminal's window part isn't active.

  ```ts
  const launched = await TerminalLauncher.openAsync(context, new TerminalLaunch(null, {}, null, null, "agent login", false, null, [], true));
  // After a reload, with the kept sessionId:
  const again = await TerminalLauncher.attachAsync(context, launched.sessionId);
  ```
- The minimum rows, the launch's seventh argument, is a whole number from 1 to 100: the tab shows at least that many rows while the terminal is open, for a program that draws more than a short dock shows, such as a sign-in's list.
  As the tab first shows in the bottom dock, which the window part learns from Noldova Desktop's `viewDockOf`, also when the person moves the tab there later, the dock grows by what the terminal lacks, as far as the window allows, through Noldova Desktop's `growViewDock`; when the terminal ends or closes, the dock goes back to its size, unless the person resized it meanwhile.
  A tab in a side dock grows nothing, since Noldova Desktop grows a side dock's width, which gives the terminal no rows, and a tab in the middle area grows nothing either.
  A launch without a tab can't ask for minimum rows, since the embedded terminal takes its rows from `EmbeddedTerminal.open`.
- The shell kinds, the launch's eighth argument, limit the shell the terminal runs, as a run's kinds do: the Default shell setting's shell when it is of them, else the runtime's default when it is, else the first installed shell of them.
  An app whose program the person installed on the host asks for the host's own shells, such as `[TerminalShellKind.PowerShell, TerminalShellKind.CommandPrompt]` on Windows, so a WSL distribution set as the Default shell doesn't run its sign-in, where the program isn't found.
  With none of them installed, nothing opens and `openAsync` rejects; no kinds, the default, means any shell.
- The launch's tenth argument, `revealsDock`, is `false` for a tab that opens without showing its dock, such as a terminal an app starts while its dock stays minimized: the tab is added where it belongs, and the dock stays as it is until the person or `showAsync` shows it. It is `true` when left out, and a launch without a tab shows nothing either way.
- The launch's eleventh argument, `focuses`, is `false` for a tab that opens without taking the focus, such as a terminal an app starts with its window while the person works in its page: the tab opens and the focus stays where it is until the person or `showAsync` with `focus` moves it. It is `true` when left out, and a launch without a tab takes no focus either way.
- `openAsync` throws a `TerminalLaunchRefusedException` before anything opens when it refuses the folder, a variable, the notice, the title, the command, the minimum rows or a shell kind; its `parameter` names the field, such as `environment.TERM`, and neither it nor the message ever holds a variable's value.
  Each refusal is its own subclass: `LaunchArgumentRefusedException` for a field the validator refuses, with its `reason`; `LaunchTitleRefusedException`, `LaunchRowsRefusedException` and `LaunchRowsWithoutTabException` for the title and the minimum rows; `LaunchFolderMissingException`, with the `folder`, for a folder that no longer exists; and `LaunchPartInactiveException` while Terminal's window part isn't active.
  A launch the runtime fails rejects with the runtime's failure.
- `launched.writeAsync(text, { enter: true })` writes text to the terminal's shell as one paste, as a person pasting it would, with no `TerminalOwners` provided; without `enter`, the text waits at the prompt.
  When the shell has bracketed paste on, as bash, zsh, fish and PowerShell's PSReadLine do at their prompt, several lines arrive as one edit that runs only at Enter; otherwise each line break goes as Enter, and each line runs as it arrives.
  A paste marker in the text is dropped, so the text can't end the paste early; the text is at most 1,048,576 characters, and empty text with `enter` presses only Enter.
  It rejects with `TerminalEndedException` once the terminal ended or the runtime no longer has it, writing nothing, and with the runtime's failure otherwise.
  The shell runs what the app writes as the person's own command, so write only what the app means the person to run.

  ```ts
  const launched = await TerminalLauncher.openAsync(context, new TerminalLaunch(project.folder));
  await launched.writeAsync("npm test", { enter: true });
  ```
- `launched.shellKind` is the kind of shell the terminal runs, and `launched.changeFolderAsync(folder)` moves that shell to a folder.
  PowerShell and zsh move quietly, through a hidden key binding that enters the folder and draws the prompt again, so no command line, history entry or command's output shows; bash, fish, and a PowerShell or zsh whose last prompt reported the binding not in place, get the command typed as the person would: `Set-Location -LiteralPath '…'` for PowerShell and `cd -- '…'` for bash, zsh and fish, with the folder quoted for that shell, so spaces, quotes and any script's letters go as they are.
  Command Prompt gets `cd /d "…"` typed, and that line stays visible.
  It resolves, once the shell's next prompt reports its folder, with that folder as the shell reports it.
  PowerShell, bash, zsh and fish follow folders, since their integration reports the folder, and Command Prompt does, since Windows tells its folder; for a WSL distribution, whose shell's folders are the distribution's own, other shells, and a PowerShell, bash, zsh or fish whose integration didn't load, and a Command Prompt with a `PROMPT` of the person's own, it rejects with `TerminalFolderNotFollowedException`, typing nothing, so an app checks `shellKind` first.
  PowerShell on Linux and macOS reads a backslash in a path as a separator, so it can't enter a folder whose name holds one, and the move is refused.
  It moves only a terminal that is free, as a run with `whenBusy: "Refuse"` checks it: while a command runs or the prompt is still drawing it rejects with `TerminalRunNotTypedException` whose `reason` is `Busy`, and while the prompt line holds text the person typed, with `Input`, typing nothing in both cases, so the line never lands in a running program or after a half-typed command.
  Command Prompt marks no prompt, so Terminal moves it only at an empty prompt it recognizes with certainty.
  It rejects with `Busy` in a nested `cmd`, and until the next command once it lost track, such as after a second line was typed while a command ran.
  It also rejects with `Busy` before the first command of a Developer Command Prompt, and of any Command Prompt where an `AutoRun` value is set.
  Once anything was typed, also when it was deleted again, it rejects until the next command, with `Input` before an Enter and with `Busy` after it.
  A batch file that sets the window's title and prints a line exactly as the prompt would is taken for the prompt: it reads the one `cd` line as its input, and none of the person's keys.
  Command Prompt's folder must be on a disk of this computer: one on the network is refused, also when a mapped drive, a `subst` drive or a link leads there.
  A folder with a `%`, `!` or `"`, a device name such as `aux`, or a name that ends in a dot or a space is refused too.
  It rejects with `TerminalFolderRefusedException` when the folder doesn't exist, typing nothing, when the shell's command failed or, for a quiet move, its prompt came back in the folder it was in, or when the shell's next prompt doesn't come within 30 seconds, as for a folder on a network share that doesn't answer, by when the line is already typed, so the shell may still enter the folder once the share answers, which `onCwdChanged` reports; with `TerminalEndedException` when the terminal ended, before or while it moves; and with an `ArgumentException` for a folder that isn't absolute on the runtime's system or holds a control character.

  ```ts
  if (["PowerShell", "CommandPrompt", "Bash", "Zsh"].includes(launched.shellKind))
    await launched.changeFolderAsync(project.folder);
  ```
- A launch with a tab opens it in front at once and expands a collapsed dock, as Noldova Desktop's `openView` does, and the focus stays where it is.
  `launched.showAsync()` brings the tab to the front of its group again and shows its dock, expanded; with `{ revealDock: false }` a hidden or collapsed dock stays as it is, as for a switch between the app's own tabs, and with `{ focus: true }` the terminal takes the focus once its tab shows, as for a full-screen program such as vim.
  `launched.hideDock()` hides the dock that holds the tab, as Noldova Desktop's `hideViewDock` does: the dock keeps its tabs, and a focus inside it goes back where it was before it entered the dock, or to the active document; a focus outside the dock stays where it is.
  `launched.isShown` is a signal that is `true` while the tab is in view: its dock is shown and expanded, and it is its group's front tab.
  `showAsync` rejects with `TerminalEndedException` once the terminal ended, since closing its tab ends it, and with `TerminalWithoutTabException` for a launch without a tab, whose `isShown` stays `false` and whose `hideDock` does nothing.

  ```ts
  if (launched.isShown())
    launched.hideDock();
  else
    await launched.showAsync({ focus: true });
  ```
- The terminal has a tab like the person's own, without an owner, and isn't the panel's; it isn't kept for the next run, so a new start of the app doesn't open it again.
- `ended` resolves once, at the terminal's end, and never rejects: `Exit` when the shell exited by itself, with its exit code; `Close` when the person closed the tab, whether or not its shell ended; `Detach`, with no exit code, when the runtime started again, which opens no launched terminal again.
  A Restart of a running shell doesn't end it: the tab stays, and the new shell takes the same variables. Only a Restart whose new shell fails to start ends it, with `Close`. A Restart after the shell exited starts it again, but `ended` has already resolved.

## Listening to a terminal's events

`TerminalListener.listen(sessionId, events)` tells an app the events of a terminal it reaches, such as one it launched, until it calls the function `listen` returns:

```ts
const launched = await TerminalLauncher.openAsync(context, new TerminalLaunch(project.folder));
const stop = TerminalListener.listen(launched.sessionId, {
  onCommandStarted: t => console.log("started", t.command),
  onCommandEnded: t => console.log("ended", t.exitCode),
  onScreenChanged: t => console.log(t.isAlternate ? "full screen" : "back")
});
await launched.writeAsync("npm test", { enter: true });
```

- The listener, an `ITerminalListener`, implements only the events it wants: `onCommandStarted` with the command line as the shell took it, whoever typed it; `onOutputStarted` when the command's output begins, whether or not it prints anything; `onOutputPrinted` once, when the command first prints; `onCommandEnded` with its exit code, or `null` when the shell gave none; `onPromptStarted` for each new prompt; `onCwdChanged` for each new working folder; `onScreenChanged` when a program switches to the alternate screen, as `vim`, `less` and `top` do, and back; and `onExited` when the terminal ends.
- Output, for `onOutputPrinted`, is any text a command prints other than spaces, line breaks, control characters and escape sequences, in the normal or the alternate screen: a command that only sets colors, moves the cursor, sets the title or switches screens prints nothing, and neither does the shell's own prompt.
  A bash before 4.4, such as macOS's own, has no `PS0` and marks the output start from its `DEBUG` trap, which misses a command line that starts with a subshell, such as `(make)`, so neither event comes for that line.
  Text that the command's later output overwrites with spaces after a carriage return counts as erased, however the output is split into reads, so zsh's mark for a line without an end, which it prints after every command and erases at once, prints nothing either; a line that holds only that mark, `%` or `#`, waits for what follows, so a command whose whole output is `%` without a line end doesn't report it.
- The command events come from the shell integration, so a shell without it, such as Command Prompt or a WSL distribution without bash or zsh, reports none of them; the screen, folder and exit events come from every shell that reports them.
  Windows tells Command Prompt's folder, so `onCwdChanged` comes for it too, but not for a folder on the network: the last folder on this computer stands then.
- A folder is where the shell was a moment ago, so check the folder itself before acting on it.
- No event tells that a program waits for an answer, such as an `ssh` password prompt or a `y/n` question: a program reading from the terminal looks the same as one that works.
  Over `ssh`, the remote shell marks no commands unless it has Terminal's integration, so only the local `ssh` command's start and its end arrive.
- Only events after `listen` arrive: nothing is replayed, so a page that attaches again after a reload hears nothing of what happened meanwhile.
- When Terminal's window part goes inactive or the runtime starts again, the listener's `onDetached` is called once and the listener stops, as a launched terminal's `ended` resolves as `Detach` then. The part may still be inactive then, so listen again only once it is active: `listen` throws `TerminalNotActiveException` before that. A listener that throws from `onDetached` is logged, and the others are still told.
- `listen` throws `TerminalNotActiveException` while Terminal's window part isn't active in the window; an event the window can't read is logged and skipped.

## Agent permissions

Each command an agent runs raises a permission request through the runtime's permission contract.
The app binds to each agent session, as it opens it, the session's working folder as `terminal.folder`, an absolute path, the terminals the person shared with it as `terminal.shared`, a list of terminal ids, and, when the session's terminals belong to something of the app's, their owner as `terminal.owner` ([Terminals tied to the app's own things](#terminals-tied-to-the-apps-own-things)):

```ts
const session = context.tools.openSession("example.chat", {
  "terminal.folder": workingFolder,
  "terminal.shared": sharedTerminalIds,
  "terminal.owner": `example.chat/${chat.id}`
});
```

The app owns the permission card and the policy that decides whether the person is asked; the module only says what each request would allow and at what risk, as [ARCHITECTURE.md](ARCHITECTURE.md#the-agent-tools) lists.
