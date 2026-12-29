# Changelog

**Scope:** What each published version of Terminal's packages holds, newest first.

Each version's section is written by the pull request that changes the version, from the pull requests merged since the previous version; other pull requests don't edit this file.

## 0.0.33

- In a window that Noldova Desktop makes see-through, a terminal inside a solid box of its own takes its text colors from that box, not from the panel around it. A dark box in a light panel had text that was hard to read (#596).
- An element with `display: contents` around a terminal no longer counts as its background, since it paints none (#596).
- The packages need the UI kit, `@noldova/ui.components.angular`, 0.0.140 or later (#586).

## 0.0.32

- A terminal's background is clear in a window that Noldova Desktop makes see-through, so the app's background shows evenly behind it, and the text stays solid. In such a window the app's page paints the background behind a terminal it embeds. A window that isn't see-through looks as before (#590).
- With more than 16 terminals open, those you don't see no longer make others slow to draw. A hidden terminal gives its WebGL context back at once, and one that lost its context draws with WebGL again the next time it is shown (#592).
- A hidden terminal reports that it isn't visible as soon as it hides, so it no longer slows down a program that prints a lot (#592).
- The packages need Noldova Desktop 0.0.95 or later (#588).

## 0.0.31

- On macOS, zsh keeps its history after the app closes, and starts with the history your other terminals have. It was lost at each close before, unless your `.zshrc` set `HISTFILE`. The file is where zsh itself keeps it: `.zsh_history` in your `ZDOTDIR`, or in your home folder (#582).
- Your zsh startup files see `ZDOTDIR` as in any other terminal: set, exported or unset. Before, it was set to your home folder when you had none, and one that your files only set was exported too. After a file unset it, the later ones weren't read (#582).
- Terminal now needs Noldova Desktop 0.0.94 or later (#573, #579). The UI kit's minimum version rises to 0.0.138 (#563, #577).

## 0.0.30

- Terminal checks for missing commands in each shell that reports command names. In WSL it checks inside the current distribution (#522).
- Command Prompt on Windows reports its working folder and lets an app change it (#527).
- Tab completion handles quoted paths and keeps the selected entry as the list narrows. A late reply can no longer make Enter run an unfinished command. The list lines up with the typed word even after wide or combining characters (#564).
- Links printed in the terminal keep matching closing brackets and parentheses, including the last bracket of an IPv6 address, even across a line break (#565).
- A pane that stalls while drawing resumes showing output. If you were reading older lines, it keeps your place (#567).
- Terminal now needs Noldova Desktop 0.0.89 or later (#519, #526, #537, #542, #548, #552, #561). The minimum versions of the Context packages and the UI kit rise to 0.0.24 (#524, #532, #537) and 0.0.133 (#533, #544, #546, #550, #554) respectively.

## 0.0.29

- Command Prompt on Windows shows the rest of an earlier command in grey, colors the command being typed and offers the Tab list, as the other shells do. It works with the default prompt; a `PROMPT` of the person's own stays as it is and gets no suggestions. Shares and network drives are never opened for a suggestion (#498).
- On Windows, a program that Command Prompt runs counts as work, so an update restart or a quit asks before it ends it. The same holds for every Windows shell whose integration didn't load (#506).
- The log says whether a terminal's shell was ended by force or may still be running (#497).
- `TerminalNames.sessionView` names the view whose tab shows one terminal (#513).
- `@noldova/terminal` and `@noldova/terminal.window` take the packages of Noldova Desktop from 0.0.74 instead of 0.0.67, and the module needs Noldova Desktop 0.0.74 or later. The UI kit peer, `@noldova/ui.components.angular`, starts at 0.0.118 instead of 0.0.109 (#480, #484, #490, #496, #505, #512, #486, #492, #494, #500, #502, #508, #515).

## 0.0.28

- `terminal_interrupt` waits up to 2 seconds for the entered line's command to start before it sends Ctrl+C, so PowerShell and Git Bash no longer lose it, and its answer has a new field, `outcome`: `Ended`, `NotRun`, `Running`, `NotStarted` or `Sent` (#472).
  When someone typed since the call began, nothing is sent and the call fails as `Stale`.
- A completion that needs a slow folder gets its list at the next Tab: a read that ends after the request's second is kept for 10 seconds. `TerminalCompletion.isCutShort` says when a folder, a file or git didn't answer in time (#475).
- In PowerShell and Git Bash on Windows, listing a folder for suggestions no longer opens what a link points to, so a link to a place that doesn't answer can't hold the list up. A link shows by its name alone (#470).
- The UI kit peer, `@noldova/ui.components.angular`, starts at 0.0.109 (#459).

## 0.0.27

- A terminal that is hidden or closed while it has the focus stops its cursor's blink timer, so the window no longer keeps that terminal's drawing and text in memory until it closes (#461).
  Text that is being composed when the drawing goes, with an input method or a dead key, still reaches the shell once.
- Terminal needs Noldova Desktop 0.0.67 or later: `module.json`'s `noldovaDesktop` range and the `@noldova/desktop.*` peers start at 0.0.67, and the UI kit peer, `@noldova/ui.components.angular`, at 0.0.107 (#451, #464).

## 0.0.26

- On Windows, an agent's command in a terminal without shell integration, such as Command Prompt, no longer waits 3 seconds at its start: it answers the question Windows' pseudo console opens with. `echo 1` in Command Prompt takes 0.1 seconds, down from 3.1 (#442).
- In such a terminal with Windows PowerShell, a command first loads PowerShell's own two modules, so `echo` and the like no longer search every installed module: 0.5 seconds with about 250 modules and no module cache, down from 22. The permission request shows this load in the program line, and an error counts its line, so a one-line command's error says line 2 (#443).
- When the terminal part stops, it ends every agent's terminal and one-shot command and waits until their log files hold the last output (#441).
- Terminal needs Noldova Desktop 0.0.66 or later: `module.json`'s `noldovaDesktop` range and the `@noldova/desktop.*` peers start at 0.0.66, the UI kit peer, `@noldova/ui.components.angular`, at 0.0.104, and the Angular peers at 22.3.4 (#437).

## 0.0.25

- Each running command counts as a command in Noldova Desktop's tray menu, as in "24 commands running", instead of as a task: the terminal gives `beginWork` the words for one and for many (#397).
- Terminal needs Noldova Desktop 0.0.57 or later: `module.json`'s `noldovaDesktop` range and the `@noldova/desktop.*` peers start at 0.0.57, up from 0.0.43, and the UI kit peer, `@noldova/ui.components.angular`, starts at 0.0.92, up from 0.0.71 (#407, #405).

## 0.0.24

- After an emoji, a permission request keeps only the text and emoji presentation selectors U+FE0E and U+FE0F, so a keycap such as `1` U+FE0F U+20E3 still shows as it is; any other variation selector there, or a repeated one, shows as a code point. After a CJK ideograph every variation selector still stays (#348).

## 0.0.23

- A permission request shows as code points every invisible character, not only a hand-picked list: every default-ignorable code point (Unicode property Default_Ignorable_Code_Point) and format character (category Cf), the Hangul fillers, the line and paragraph separators and lone surrogates, and a variation selector unless it follows an emoji or a CJK ideograph it applies to (#341).

## 0.0.22

- Terminal needs Noldova Desktop 0.0.43 or later: the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.43 <0.1.0` and `@noldova/ui.components.angular` at `>=0.0.71 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.43 <0.1.0` (#336, #338).
- The window package takes `@angular/cdk`, `@angular/common`, `@angular/core`, `@angular/forms` and `@angular/platform-browser` at `>=22.3.3 <23.0.0`, the Angular that Noldova Desktop 0.0.43's UI kit builds with, so an app holds one copy of `@angular/cdk` (#338).

## 0.0.21

- A terminal draws at 12 pixels by default, as the code editor does, rather than 13; a Font size the person set stays (#331).
- `terminal_run` gives a shell that is still starting up to 29 seconds of its 30-second default deadline before it fails as `terminal.starting` with nothing run, rather than 9 (#324).
- `terminal_run` and `terminal_write` leave Noldova Desktop's `isSessionOwned` out once the person's keys, a paste or a folder move reach the terminal from the window, for the rest of that terminal's life (#321).
- Terminal needs Noldova Desktop 0.0.41 or later: the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.41 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.41 <0.1.0` (#327).

## 0.0.20

- `terminal_open`, `terminal_run` and `terminal_write` set Noldova Desktop's `isSessionOwned` on their permission requests when the request acts in a terminal the requesting session opened, in a folder inside the session's working folder: `terminal_open` always, `terminal_run` and `terminal_write` when the prompt's current folder or a one-shot's start folder lies inside it. A terminal the person shared, another session's terminal of the same owner and an unknown folder leave the flag out. The flag says only where the terminal is; risks and options stay as they are (#313).
- A terminal tab the person closes is closed for good: Noldova Desktop keeps a tab's place only while an owner switch hides it, so a closed tab doesn't come back when its owner shows again (#311).
- When an owner shows again, its terminal tabs reopen without revealing their docks, so a dock the person collapsed stays collapsed (#306).
- Terminal needs Noldova Desktop 0.0.40 or later: the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.40 <0.1.0` and `@noldova/ui.components.angular` at `>=0.0.70 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.40 <0.1.0` (#294, #298, #300, #302, #310).

## 0.0.19

- `terminal_open` answers with the opened terminal a second before its call's deadline when its shell's first prompt hasn't come yet, with `has_shell_integration` false and a note that the shell is still starting, rather than failing with an uncertain outcome while the terminal opens anyway; the terminal keeps waiting for its first prompt on its own. `terminal_read`, `terminal_run` and `terminal_list` report `is_starting` until that prompt, and `terminal_run` on a terminal whose shell still starts waits for it within its own call, then asks and runs the command, or fails as `Unavailable` with `terminal.starting`, having asked and run nothing, when its deadline comes first (#289).
- A shell's or a one-shot command's end that fails, such as a process group that can't be signalled, is written to the module log naming the terminal, instead of becoming an unhandled rejection (#286).
- The window package takes `@noldova/ui.components.angular` at `>=0.0.62 <0.1.0` (#288).

## 0.0.18

- A command running in a terminal is reported to Noldova Desktop as work, named by its line and its terminal, so Restart to update and Quit ask the person about it rather than ending it unasked; the report ends at the command's end, the next prompt, the shell's exit or the terminal's close. On Linux and macOS, a shell that sent no integration mark 10 seconds after it started has its terminal's foreground program reported instead; on Windows, Command Prompt, Windows PowerShell and a shell whose integration didn't load report no work yet (#273).

## 0.0.17

- `terminal_run`'s and `terminal_read`'s report and `terminal_write`'s result hold `shell`, the terminal's shell id, such as `bash`, `zsh`, `pwsh` or `cmd`, as `terminal_open` and `terminal_list` report it, so a client can color a command in its shell's language (#280).
- On macOS and Linux the shell menu offers only the shells the terminal integrates, `bash`, `zsh`, `fish` and `pwsh`, the first one found as the default; a system with none of them offers the person's login shell, or `/bin/sh`, without the integration, so a terminal still opens (#243).
- fish is integrated: prompt and command marks, the Tab list, typed folder changes and command descriptions, with the script run before the person's `config.fish`; a zsh or fish right prompt no longer counts as typed text (#243).
- Terminal needs Noldova Desktop 0.0.36 or later: the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.36 <0.1.0`, `@noldova/ui.components.angular` at `>=0.0.60 <0.1.0` and the context packages at `>=0.0.20 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.36 <0.1.0` (#253, #258, #271).

## 0.0.16

- The completion list lists again after Backspace: when the word gets shorter than the one Tab asked for, as `cl` becoming `c`, the list asks again for the line as it is, so `calc` shows, and keeps its choices until the reply; while none of them starts with the word, Enter closes the list and goes to the shell, and Tab inserts nothing (#232).
- The Choose a shell button shows on Windows once the shells arrive, also in a tab row that read the shell list before they did (#227).
- Terminal needs Noldova Desktop 0.0.32 or later, which gives the focus back where it was when a dock that holds it hides: the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.32 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.32 <0.1.0` (#222).
- `LaunchedTerminal.hideDock` is documented as Noldova Desktop 0.0.32's `hideViewDock` now behaves: a focus inside the dock goes back where it was before it entered the dock, or to the active document, and a focus outside the dock stays where it is (#228).

## 0.0.15

- Ctrl+V pastes in every shell on Windows: Ctrl+V with no other modifier is the window's paste there, as in Windows Terminal, so Git Bash and Command Prompt paste through the same path as Ctrl+Shift+V, bracketed when the shell asks for it, rather than getting ^V; with Alt, and on Linux and macOS, Ctrl+V still goes to the shell (#223).
- An app can keep a window key working while a terminal has the focus by naming its command in the new Window commands setting, `terminal.windowCommands`, through its `desktop.settingDefaults`; and a plain Esc in a terminal reaches the window while the terminal's dock is maximized and no full-screen program runs, so the window can restore the dock (#190).
- The first terminal on Windows starts sooner: the runtime reuses the environment it read at its start, and makes the stored lines' folder at the start (#207).
- The window package takes `@noldova/ui.components.angular` at `>=0.0.57 <0.1.0` (#213).

## 0.0.14

- An app can open a launched terminal's tab without taking the focus: `TerminalLaunch` takes an eleventh argument, `focuses`, `true` by default; with `false` the tab opens and the focus stays where it is until the person or `showAsync` with `focus` moves it, also when the tab first shows later behind a collapsed dock (#208).
- Terminal needs Noldova Desktop 0.0.31 or later: the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.31 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.31 <0.1.0` (#210).

## 0.0.13

- A WSL distribution's terminal suggests as bash does, from the distribution's own file system: commands, folders and files, `~`, and git's branches, with git run in the distribution; a Linux path whose name holds a backslash lists nothing (#191).
- A WSL distribution gets the shell integration when its login shell is bash or zsh, so its terminal reports its folder and home; it starts as `wsl.exe -d <name> --exec /bin/sh -c <start script>`, and `WSLENV` passes the integration's files after the person's own entries. A distribution whose login shell is neither starts as a login shell without it, after the terminal's note (#191).
- A terminal's saved folder moves only to a folder that is absolute on the host, so a WSL or Git Bash terminal comes back in the folder it started in rather than the home folder (#191).
- The launch's environment variables replace the shell's by name, ignoring case on Windows, so a person's `WslEnv` gives way to the launch's `WSLENV` (#191).
- An app can take New Terminal for terminals of its own: `TerminalNew.provide(context, open)` makes a plain `terminal.new` (Ctrl+Shift+\`, the View menu, command search and the shell menu's default row) call the app instead of opening a tab, while a `terminal.new` with a folder, shell, tab group or owner, a shell's row, + and Toggle Terminal's first open still open one; a second provider in the same window throws the new `NewTerminalProvidedException` until the first is removed, and a provider that throws or fails opens nothing and is logged (#182).
- The new setting Restore terminals at start, `terminal.restoreTerminals`, on by default, keeps the last run's terminals out of a window when off; while New Terminal is provided, a runtime that starts again restores nothing (#182).
- A move of a pane's scrollbar whose scroll event hasn't arrived when a waiting sync runs now scrolls the terminal, rather than the bar going back to the terminal's row (#185).
- A focused terminal leaves the keys of Noldova Desktop's search, commands, tabs, docks, region, group and toolbar focus, settings and keyboard shortcuts to the window, on whatever key the person binds them to: `desktop.search`, `desktop.showCommands`, `desktop.nextTab`, `desktop.previousTab`, `desktop.toggleLeftDock`, `desktop.toggleBottomDock`, `desktop.toggleRightDock`, `desktop.maximizeDock`, `desktop.focusNextRegion`, `desktop.focusPreviousRegion`, `desktop.focusNextGroup`, `desktop.focusPreviousGroup`, `desktop.focusToolbars`, `desktop.openSettings` and `desktop.showShortcuts`; on Windows and Linux the shell keeps Ctrl+Z, Ctrl+W, Alt+Left and Alt+Right, which run Desktop's undo, close tab, back and forward (#198).
- An app can open a launched terminal's tab without showing its dock: `TerminalLaunch` takes a tenth argument, `revealsDock`, `true` by default (#200).
- Terminal needs Noldova Desktop 0.0.30 or later and `@noldova/ui.components.angular` 0.0.56 or later: the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.30 <0.1.0`, `module.json`'s `noldovaDesktop` is `>=0.0.30 <0.1.0`, and the window package takes `@angular/cdk` at `>=22.3.2 <23.0.0` and the kit at `>=0.0.56 <0.1.0` (#194).

## 0.0.12

- An app can take Toggle Terminal for its own terminal: `TerminalToggle.provide(context, toggle)` runs the app's toggle first when the person uses Toggle Terminal (`terminal.toggle`, Ctrl+\`), and opens or shows the Terminals panel only when the toggle answers `false`; a toggle that throws or fails counts as `false` and is logged, and a second provider in the same window throws the new `ToggleProvidedException` until the first is removed (#175).
- An embedded terminal can fill its host and drop its inset (#175):
  - `EmbeddedTerminal.fillHost()` makes it as tall as its host and gives the shell the rows that fit, following the host as it resizes, with the prompt's row at its bottom; `setMaximumRows` ends fill mode, and a terminal out of view keeps its rows until it shows again;
  - `EmbeddedTerminal.setInsetShown(false)` drops the 0.375rem inset above its first row and below its last.
- An app can wait for a launched terminal's first prompt: `LaunchedTerminal.firstPrompt` resolves at the shell's first prompt and rejects with `TerminalEndedException` when the shell ends first, and `marksPrompts` says whether the shell's integration marks prompts at all; the protocol's `TerminalLaunched.marksPrompts` and `TerminalSummary.marksPrompts` and `hasPrompted` carry them, read as `false` from an older runtime (#175).
- Moving a launched terminal to a folder leaves no command in PowerShell and zsh: `LaunchedTerminal.changeFolderAsync(folder)` uses a hidden key binding that enters the folder and draws the prompt again, so no command line, history entry or output shows; bash, and a shell whose binding isn't in place, still get the typed `cd` line (#175).
- A pane no longer freezes its window while a command floods it with output: its scrollbar follows the terminal once a frame rather than once a line, so a 300,000-line stream on Windows shows in 1.8 s instead of 5.5 s, with no long task (#177).
- Tab lists a tool's own commands first after `npm`, `git`, `dotnet` and `docker`, script files first after `node`, and the nearest `node_modules/.bin` programs first after `npx`, each before paths (#172).
- An app can ask for commands' one-line descriptions: the runtime's new `terminal.describe` method (`TerminalDescribeParams`) answers with `TerminalCommandDescriptions`, from PowerShell's help and program versions or from `whatis` in bash and zsh; `TerminalCompletionItem` has an optional `description` (#172).
- A Windows pane that grows keeps the prompt on the cursor's row, with no lone prompt left behind: the pane's xterm no longer gets `windowsPty`, and a resize during a drag no longer logs a missing cursor request (#170).
- The pane's scrollbar scrolls under Windows' classic scrollbar, which had left its range no width (#160).
- Terminal needs Noldova Desktop 0.0.29 or later: the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.29 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.29 <0.1.0` (#165).

## 0.0.11

- An app is told when a command first prints: `ITerminalSessionEvents.onOutputPrinted(reference)` and the runtime's new `terminal.outputPrinted` event come once per command, at its first text other than spaces, line breaks, control characters and escape sequences; a silent command reports none (#140).
- An app can move a launched terminal to a folder: `LaunchedTerminal.changeFolderAsync(folder)`, through the new `terminal.changeFolder` method (`TerminalChangeFolderParams`), answers with the folder the shell reports (`TerminalFolderChanged`) (#140):
  - it works in PowerShell, bash and zsh with their shell integration loaded, and rejects with the new `TerminalFolderNotFollowedException` in other shells, typing nothing;
  - it rejects with the new `TerminalFolderRefusedException` for a missing folder or a failed command, and with `TerminalEndedException` once the terminal has ended;
  - `LaunchedTerminal.shellKind` says which shell it is, `"Other"` from an older runtime; its constructor takes the new optional `shellKind` and `moveAsync` parameters, before `tab`;
  - the launch answer, `TerminalLaunched`, carries the shell in `shellKind`, `null` from an older runtime, through a new optional `shellKind` parameter of its constructor;
  - `ProtocolReader.readOptionalNullableOneOf` reads an optional field that is `null` or one of the values given.
- An app can show, focus and hide a launched terminal's tab, and know whether it shows (#142):
  - `LaunchedTerminal.showAsync({ focus, revealDock })` (`ITerminalShowOptions`) brings the tab to the front, and rejects with the new `TerminalWithoutTabException` for a terminal launched without a tab;
  - `hideDock()` hides the tab's dock, and `isShown` follows whether the tab shows;
  - the new `LaunchedTab` holds those members, and `LaunchedTerminal`'s constructor takes it as its last parameter.
- The terminal's text starts and ends at the kit's content inset, `--nol-content-padding-inline`, so its first character lines up with its tab's label; an embedded terminal moves in by 0.25rem too (#144).
- Suggestions go through one adapter per shell; PowerShell, bash and zsh suggest as before (#146).
- The runtime removes the Windows environment folders that ended runtimes left in the temporary folder, and names its own with its process id (#156).
- Terminal needs Noldova Desktop 0.0.24 or later and `@noldova/ui.components.angular` 0.0.50 or later:
  - the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.24 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.24 <0.1.0` (#136);
  - the window package takes the kit at `>=0.0.50 <0.1.0` (#138).

## 0.0.10

- An app can write to a terminal it launched: `LaunchedTerminal.writeAsync(text, { enter })` sends the text to the shell as one paste, through the new `terminal.write` method (`TerminalWriteParams`), and Enter after it when asked; it throws `TerminalEndedException` once the terminal has ended (#130).
- An app can listen to one terminal: `TerminalListener.listen(sessionId, listener)` takes an `ITerminalListener` with only the events the app wants, and returns a function that stops listening (#130):
  - a command's start, the start of its output, its end and the next prompt, from the shell integration; a change of the working folder; an exit; and a switch to or from the alternate screen;
  - the runtime publishes the new events `terminal.commandStarted`, `terminal.outputStarted`, `terminal.commandEnded`, `terminal.promptStarted` and `terminal.screenChanged`;
  - `onDetached` is called once when Terminal's window part goes inactive or the runtime starts again, and the listener stops; a throw from it is logged, and the other listeners are still told;
  - `listen` throws `TerminalNotActiveException` while Terminal's window part isn't active.
- A launched terminal's `ended` resolves with the new `"Detach"` when the window stops hearing of it, as when the runtime starts again (#130).
- An app's terminal without a tab can outlive a reload of its window: `TerminalLaunch`'s new `keepsAlive` argument keeps its shell running, and `TerminalLauncher.attachAsync(context, sessionId)` gets it back; it still ends when the window closes (#130).
- `ProtocolReader.readNullableString` reads a required field that is `null` or a string within its limit (#130).
- Terminal needs Noldova Desktop 0.0.21 or later: the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.21 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.21 <0.1.0` (#124).

## 0.0.9

- A run that waits for its pane's fit starts its shell at the pane's size even when the pane attaches before it sends that size: the attach no longer starts the shell at the 80 columns and 24 rows it opened with, so the run's command no longer wraps at 80 columns in a narrower pane (#120).
- Terminal needs Noldova Desktop 0.0.20 or later, `@noldova/ui.components.angular` 0.0.47 or later and context's packages 0.0.18 or later:
  - the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.20 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.20 <0.1.0` (#118);
  - the window package takes the kit at `>=0.0.47 <0.1.0` (#111);
  - all three packages take `@noldova/context.core`, `@noldova/context.exceptions` and `@noldova/context.json` at `>=0.0.18 <0.1.0` (#99).

## 0.0.8

- A `terminal_read` after a `terminal_run` that answered before its command's output began no longer skips the start of the output: a read's cursor is a position in the session's text, not an offset from the output's start, which moved past the echo (#32).
- When the session's text has been trimmed past a command's output, `terminal_run` and `terminal_read` count the trimmed characters in `omitted_characters` and say so at the excerpt's head (#32).
- A session shown in two panes answers a color query, OSC 4, 10, 11 or 12, once, from the pane that sizes it, so the second answer no longer reaches the line editor as text; every pane still applies the colors a sequence sets (#31).
- While an input method composes, → and End move within the composition instead of typing the rest of a command suggestion into the shell (#29).
- Restart on an ended terminal's strip, pressed from the keyboard, moves the focus to the restarted shell, so typed keys reach it without a click (#30).
- `@noldova/terminal` exports `./menus.json`, so an app can read the module's menus as `@noldova/terminal/menus.json` (#54).
- Terminal needs Noldova Desktop 0.0.17 or later, `@noldova/ui.components.angular` 0.0.33 or later and `@noldova/context.core` 0.0.12 or later:
  - the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.17 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.17 <0.1.0` (#62);
  - the window package takes the kit at `>=0.0.33 <0.1.0` (#59);
  - all three packages take `@noldova/context.core` as a peer at `>=0.0.12 <0.1.0`, optional in the window package, since they check values with its checks (#41, #45).

## 0.0.7

- On Windows, a key typed into Git Bash within about 16 ms of a pane's resize, before the pseudo console asks where the cursor is, is no longer lost: the resize wake-up judges bash's stalled redraw when the held keys are written, and sends its Ctrl+G ahead of them (#218).
- Right after an agent writes keys to a shell, before the shell echoes them, the prompt no longer reads idle, so a `terminal_run` sent next refuses as not idle rather than being typed ahead of the agent's command (#208).
- A program that exits while a child still holds its output no longer hangs its command's call: the run's end bounds the wait for the output, so the PowerShell command lookup looks names up again on the next request (#209).
- Terminal needs Noldova Desktop 0.0.13 or later: the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.13 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.13 <0.1.0` (#211).

## 0.0.6

- On Windows, a key typed into a shell right after a pane's resize is no longer lost while the pseudo console asks where the cursor is: keys typed after a resize wait for that request's answer, for at most 500 ms, and a resize the pseudo console sends no request after is logged (#202).
- A terminal brought back at a start in another shell or the home folder, because its shell wasn't found or its folder was missing, keeps its saved shell and folder, so a later start brings them back: a WSL distribution after a slow listing, or a folder on a disk not yet mounted. Its folder moves again once its own shell reports another folder than the one it started in (#206).
- On macOS, a login pwsh starts through zsh as a login sh, which runs `/etc/profile` and `~/.profile` once, so pwsh no longer ends at once with `Call to 'procargs' failed with errno 5` (#195).
- Terminal needs context's packages 0.0.12 or later and `@noldova/ui.components.angular` 0.0.25 or later: the packages take `@noldova/context.exceptions` and `@noldova/context.json` at `>=0.0.12 <0.1.0`, and the kit at `>=0.0.25 <0.1.0` (#198, #187).

## 0.0.5

- On Windows, a key typed into Git Bash while the pseudo console's cursor request after a resize waits for its answer is no longer lost: it goes in behind the resize wake-up's Ctrl+G (#189).
- `terminal.run` types an app's commands only into a terminal in the run's folder, so after an owner's folder changes, the next run no longer goes into a terminal left in the old one (#181).
- A run waits for the shell to draw its next prompt before it takes or refuses a terminal, so a run sent right after another's end no longer gets `Busy` from a terminal that refuses when busy, or a second shell (#148).
- A run sent while its owner's or connection's terminals close answers `Ended` and types nothing, and closing an owner or a connection waits only for its own opens and runs (#150, #138).
- An agent's command started before a shared terminal's restart ends as `Killed` at the restart, and an interrupt sends nothing to the new shell (#134).
- On Linux and macOS, Ctrl+C waits for bash's or zsh's copy of the shell to start the command, so an interrupt sent at once is no longer lost (#152).
- Keys and pastes typed into a pane while it attaches reach the shell (#119), and an exit or restart that arrives while a pane draws its attach shows after the draw (#151).
- A pane that a reload or a closed window left behind no longer pauses its shell (#120).
- Bracketed paste and the key modes stay on while a pane shows stored lines (#156), and command coloring looks commands up again once a pane attaches after a failed lookup (#153).
- A completion answers from the last finished environment read on Windows and never waits for a new one (#140).
- Completion candidates and items are kept to printable text, so a completion can't type control characters into the shell (GHSA-gf3c-9f8g-gfc3).
- Terminal needs Noldova Desktop 0.0.11 or later, context's packages 0.0.10 or later and `@noldova/ui.components.angular` 0.0.24 or later: the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.11 <0.1.0`, `@noldova/context.exceptions` and `@noldova/context.json` at `>=0.0.10 <0.1.0`, and the kit at `>=0.0.24 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.11 <0.1.0`.

## 0.0.4

- The agent tools' reports name a terminal as its tab does: each report that holds the terminal's `title` also holds its `name`, the person's or the app's name for it or `null`, and its `shell_name`, the name of the shell it runs, such as PowerShell. Their output schemas list both. No report holds the title an app launched a terminal with (#105).
- Terminal needs Noldova Desktop 0.0.7 or later: the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.7 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.7 <0.1.0` (#100).
- A shell's first completion of a command's options waits up to 3.5 seconds for the shell's answer, then 500 ms after that (#88).

## 0.0.3

- A link Ctrl+clicked in a terminal, Cmd+clicked on macOS, opens in the person's own browser by default, since sign-in links that tools print need the browser where they are signed in. The setting Open clicked links, `terminal.linkClick`, can open it in the app's browser instead (#92).
- Terminal needs Noldova Desktop 0.0.6 or later: the packages take `@noldova/desktop.protocol`, `@noldova/desktop.runtime` and `@noldova/desktop.window` at `>=0.0.6 <0.1.0`, and `module.json`'s `noldovaDesktop` is `>=0.0.6 <0.1.0` (#60, #74, #76, #82, #84).
- A terminal tab asks Noldova Desktop which dock holds it, and a tab moved into the bottom dock grows the dock to a launch's minimum rows (#54).
- On Windows, a key typed right after a resize is no longer lost while the pseudo console waits for the cursor's position (#80).
- An agent's prompt check reads a terminal as busy until the shell has read the person's keys, so an agent's run no longer types into a half-typed line (#49).
- A run into a new terminal waits up to 10 seconds for its pane's first fit, then starts the shell at the size it opened with (#62).
- A shell's first completion of a command's options waits up to 2 seconds for the shell's answer, then 500 ms after that (#58).
- On a machine with many PowerShell modules, the PowerShell lookup runs on past its time, so Windows PowerShell keeps its module scan and the next lookup is fast (#57).

## 0.0.2

- The packages are published through npm's trusted publishing, with provenance, so the release stores no token.

## 0.0.1

- The first version of `@noldova/terminal`, `@noldova/terminal.window` and `@noldova/terminal.protocol`, under the MIT License. The three packages move together.
- `@noldova/terminal` holds `module.json` and the runtime part, and exports `./runtime` and `./window`, which re-exports the window package.
- `./runtime` exports `RuntimePart`, `SystemRequirement`, `TerminalException` and `UnsupportedSystemException`; the `terminal.owners` service the runtime part publishes is no class of it, and a module reads it through `@noldova/terminal.protocol`'s `RuntimeTerminalOwners`.
- `@noldova/terminal.protocol` holds the messages the runtime and window parts exchange: `ProtocolReader` reads them through context's `JsonReader` and adds the protocol's limits and its refusal of unknown fields, and its `create` refuses a field a model's constructor refuses as a `JsonException` at the field's path; `ArgumentValidator` checks arguments, with a `find…Problem` form of each check that returns an `ArgumentProblem` instead of throwing.
- The protocol and the module take Noldova's `@noldova/context.exceptions` and `@noldova/context.json` as peers at `>=0.0.7 <0.1.0`, and the window package takes both as optional peers. Refusals are context's `ArgumentException` and `JsonException`.
- Each package has one base exception, which extends context's `Exception`: `TerminalProtocolException`, the runtime's `TerminalException`, and the window's `TerminalWindowException`, which `@noldova/terminal/window` re-exports.
- Each window tells the runtime which owner's terminals it shows, through `terminal.showOwner`, so a run's new terminal starts its shell at its pane's first fit, or at once when no window shows its owner.
- `TerminalSummary` carries `shellName` and `shellKind`, so a window names and marks a new tab from the terminal list.
