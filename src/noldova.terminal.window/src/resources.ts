/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { TerminalRunOutcome, TerminalShellKind, TerminalTextStyle, type TerminalCompletionKind } from "@noldova/terminal.protocol";
import type { IFunctionIdentifier } from "@xterm/xterm";

import type { CommandTokenKind } from "./app/enums/command-token-kind.ts";
import { AnsiColorToken } from "./app/models/ansi-color-token.ts";
import type { BroadcastNote } from "./app/models/broadcast-note.ts";
import { CompletionListInputs } from "./app/models/completion-list-inputs.ts";
import type { EnteredInput } from "./app/models/entered-input.ts";
import { StyleParameter } from "./app/models/style-parameter.ts";
import type { AnsiColor } from "./app/types/ansi-color.ts";

export class Resources {
  public static readonly followedShellKinds: readonly TerminalShellKind[] = [TerminalShellKind.PowerShell, TerminalShellKind.CommandPrompt, TerminalShellKind.Bash,
    TerminalShellKind.Zsh];
  public static readonly moduleId: string = "terminal";
  public static readonly commandPrefix: string = `${Resources.moduleId}.`;
  public static readonly desktopShellCommands: ReadonlySet<string> = new Set<string>([
    "desktop.search",
    "desktop.showCommands",
    "desktop.nextTab",
    "desktop.previousTab",
    "desktop.toggleLeftDock",
    "desktop.toggleBottomDock",
    "desktop.toggleRightDock",
    "desktop.maximizeDock",
    "desktop.focusNextRegion",
    "desktop.focusPreviousRegion",
    "desktop.focusNextGroup",
    "desktop.focusPreviousGroup",
    "desktop.focusToolbars",
    "desktop.openSettings",
    "desktop.showShortcuts"
  ]);
  public static readonly sessionDocument: string = "terminal.document";
  public static readonly panelView: string = "terminal.panel";
  public static readonly newCommand: string = "terminal.new";
  public static readonly panelTitle: string = "Terminal";
  public static readonly panelIcon: string = "terminal";
  public static readonly shellKindIcons: Readonly<Record<TerminalShellKind, string>> = {
    [TerminalShellKind.PowerShell]: "terminal",
    [TerminalShellKind.CommandPrompt]: "chevron_right",
    [TerminalShellKind.Bash]: "attach_money",
    [TerminalShellKind.Zsh]: "percent",
    [TerminalShellKind.Fish]: "set_meal",
    [TerminalShellKind.Wsl]: "deployed_code",
    [TerminalShellKind.Ssh]: "dns",
    [TerminalShellKind.Other]: "terminal"
  };
  public static readonly newTitle: string = "New Terminal";
  public static readonly newIcon: string = "add";
  public static readonly newKey: string = "Ctrl+Shift+Backquote";
  public static readonly newTabKey: string = "Mod+T";
  public static readonly newTabElsewhereKey: string = "Ctrl+Shift+T";
  public static readonly findCommand: string = "terminal.find";
  public static readonly findTitle: string = "Find in terminal";
  public static readonly findIcon: string = "search";
  public static readonly findKey: string = "Mod+F";
  public static readonly findElsewhereKey: string = "Ctrl+Shift+F";
  public static readonly findNextCommand: string = "terminal.findNext";
  public static readonly findNextTitle: string = "Find next in terminal";
  public static readonly findNextKey: string = "Mod+G";
  public static readonly findPreviousCommand: string = "terminal.findPrevious";
  public static readonly findPreviousTitle: string = "Find previous in terminal";
  public static readonly findPreviousKey: string = "Mod+Shift+G";
  public static readonly clearCommand: string = "terminal.clear";
  public static readonly clearTitle: string = "Clear terminal";
  public static readonly clearIcon: string = "clear_all";
  public static readonly clearKey: string = "Mod+Shift+K";
  public static readonly clearElsewhereKey: string = "Ctrl+Shift+K";
  public static readonly previousCommandCommand: string = "terminal.previousCommand";
  public static readonly previousCommandTitle: string = "Go to previous command";
  public static readonly previousCommandKey: string = "Mod+ArrowUp";
  public static readonly previousCommandElsewhereKey: string = "Ctrl+Shift+ArrowUp";
  public static readonly nextCommandCommand: string = "terminal.nextCommand";
  public static readonly nextCommandTitle: string = "Go to next command";
  public static readonly nextCommandKey: string = "Mod+ArrowDown";
  public static readonly nextCommandElsewhereKey: string = "Ctrl+Shift+ArrowDown";
  public static readonly copyOutputCommand: string = "terminal.copyOutput";
  public static readonly copyOutputTitle: string = "Copy output of command";
  public static readonly copyOutputKey: string = "Mod+Shift+C";
  public static readonly copyOutputElsewhereKey: string = "Ctrl+Shift+O";
  public static readonly copyOutputLabel: string = "Copy output";
  public static readonly commandMenuGroup: string = "terminal.fieldCommand";
  public static readonly copyFailed: string = "The output couldn't be copied";
  public static readonly commandOutputMethod: string = "terminal.commandOutput";
  public static readonly findCommandMethod: string = "terminal.findCommand";
  public static readonly sayMilliseconds: number = 2_500;
  public static readonly aboveArgument: string = "isAbove";
  public static readonly noCommand: string = "There is no command yet";
  public static readonly nothingToCopy: string = "This command printed nothing to copy";
  public static readonly findCaseLabel: string = "Match upper and lower case";
  public static readonly findPreviousLabel: string = "Up to the match above (Return)";
  public static readonly findNextLabel: string = "Down to the match below (Shift+Return)";
  public static readonly findCloseLabel: string = "Close";
  public static readonly stoppedExitCodes: readonly number[] = [0, 130, 141];
  public static readonly interruptedExitCode: number = 130;
  public static readonly commandEndedNotification: string = "terminal.longCommandEnded";
  public static readonly showTabCommand: string = "terminal.showTab";
  public static readonly showTabTitle: string = "Show terminal";
  public static readonly commandNoticesSetting: string = "terminal.commandNotices";
  public static readonly commandNoticeSecondsSetting: string = "terminal.commandNoticeSeconds";
  public static readonly commandNoticeSeconds: number = 10;
  public static readonly commandEndedNote: string = "command finished";
  public static readonly commandFailedNote: string = "command failed";
  public static readonly closeRunningTitle: string = "Close this terminal?";
  public static readonly closeRunningLabel: string = "Close";
  public static readonly closeRunningLength: number = 80;
  public static readonly findNoMatches: string = "No matches";
  public static readonly findLimit: number = 1_000;
  public static readonly darkFindMatch: string = "#5c4a12";
  public static readonly darkFindActive: string = "#a8720a";
  public static readonly lightFindMatch: string = "#ffe9a8";
  public static readonly lightFindActive: string = "#ffc14d";
  public static readonly newWithShellCommand: string = "terminal.newWithShell";
  public static readonly newWithShellTitle: string = "New Terminal with Shell";
  public static readonly toggleCommand: string = "terminal.toggle";
  public static readonly toggleTitle: string = "Toggle Terminal";
  public static readonly toggleIcon: string = "terminal";
  public static readonly toggleKey: string = "Ctrl+Backquote";
  public static readonly tabRowPlace: string = "terminal.tabRow";
  public static readonly shellListGroup: string = "terminal.shellList";
  public static readonly sshListGroup: string = "terminal.sshList";
  public static readonly sshMenuPlace: string = "terminal.sshMenu";
  public static readonly recentListGroup: string = "terminal.recentList";
  public static readonly showChangesCommand: string = "terminal.showChanges";
  public static readonly showChangesTitle: string = "What changed";
  public static readonly showChangesIcon: string = "difference";
  public static readonly recentChangesCommand: string = "terminal.showRecentChanges";
  public static readonly entryIdArgument: string = "entryId";
  public static readonly maximumRecentCommands: number = 10;
  public static readonly recentUndone: string = "Undone";
  public static readonly recentNotUndoable: string = "Can't be undone";
  public static readonly recentNoChanges: string = "No files changed";
  public static readonly defaultShellSetting: string = "terminal.defaultShell";
  public static readonly outputLimitSetting: string = "terminal.outputLimit";
  public static readonly fontSizeSetting: string = "terminal.fontSize";
  public static readonly systemDefaultShell: string = "System default";
  public static readonly folderArgument: string = "folder";
  public static readonly shellIdArgument: string = "shellId";
  public static readonly tabGroupArgument: string = "tabGroup";
  public static readonly ownerArgument: string = "owner";
  public static readonly documentArgument: string = "document";
  public static readonly instanceArgument: string = "instance";
  public static readonly titleArgument: string = "title";
  public static readonly minimumRowsArgument: string = "minimumRows";
  public static readonly environmentArgument: string = "environment";
  public static readonly noticeArgument: string = "notice";
  public static readonly commandArgument: string = "command";
  public static readonly shellKindsArgument: string = "shellKinds";
  public static readonly contextArgument: string = "context";
  public static readonly sessionIdArgument: string = "sessionId";
  public static readonly runIdArgument: string = "runId";
  public static readonly whenBusyArgument: string = "whenBusy";
  public static readonly terminalPartInactive: string = "the terminal's window part isn't active in this window.";
  public static readonly runNotTypedReasons: Readonly<Record<TerminalRunOutcome, string>> = {
    [TerminalRunOutcome.Typed]: "they were typed.",
    [TerminalRunOutcome.Input]: "the person typed in it, or its prompt line held text, before they went in.",
    [TerminalRunOutcome.Tab]: "they hold a tab, which its shell would take as completion.",
    [TerminalRunOutcome.Ended]: "it ended, closed or restarted first.",
    [TerminalRunOutcome.Busy]: "its shell was busy, running a command or with text on its prompt line, and stayed so.",
    [TerminalRunOutcome.NoShell]: "no shell of the run's kinds is installed."
  };
  public static readonly shellKindNames: Readonly<Record<TerminalShellKind, string>> = {
    [TerminalShellKind.PowerShell]: "PowerShell",
    [TerminalShellKind.CommandPrompt]: "Command Prompt",
    [TerminalShellKind.Bash]: "Bash",
    [TerminalShellKind.Zsh]: "Zsh",
    [TerminalShellKind.Fish]: "fish",
    [TerminalShellKind.Wsl]: "WSL",
    [TerminalShellKind.Ssh]: "SSH",
    [TerminalShellKind.Other]: "other"
  };
  public static readonly takesNewOwnerArgument: string = "takesNewOwner";
  public static readonly ownerTakenTwice: string = "The value can't come with an owner.";
  public static readonly shellIdRequired: string = "New Terminal with Shell needs a shell id.";
  public static readonly ownersProvided: string = "This window already has an owners provider; remove it before providing another.";
  public static readonly restartCommand: string = "terminal.restartShell";
  public static readonly restartTitle: string = "Restart Terminal";
  public static readonly restartIcon: string = "refresh";
  public static readonly elevateCommand: string = "terminal.elevateShell";
  public static readonly elevateTitle: string = "Elevate Terminal";
  public static readonly elevateIcon: string = "shield_person";
  public static readonly adminIcon: string = "shield_person";
  public static readonly broadcastCommand: string = "terminal.broadcastInput";
  public static readonly broadcastTitle: string = "Broadcast Input";
  public static readonly broadcastIcon: string = "cast";
  public static readonly broadcastAllCommand: string = "terminal.broadcastInputToAll";
  public static readonly broadcastAllTitle: string = "Broadcast Input to All Terminals";
  public static readonly broadcastStopCommand: string = "terminal.stopBroadcastingInput";
  public static readonly broadcastStopTitle: string = "Stop Broadcasting Input";
  public static readonly broadcastStopIcon: string = "cancel";
  public static readonly broadcastScopeSetting: string = "terminal.broadcastScope";
  public static readonly broadcastRowsGroup: string = "terminal.broadcastRows";
  public static readonly broadcastGroupCommand: string = "terminal.broadcastInputToGroup";
  public static readonly broadcastGroupTitle: string = "Broadcast Input to This Group";
  public static readonly broadcastGroupLabel: string = "Broadcast to this group";
  public static readonly broadcastGroupStopLabel: string = "Stop broadcasting to this group";
  public static readonly broadcastTopBarAction: string = "terminal.broadcast";
  public static readonly broadcastTopBarTitle: string = "Broadcast to all terminals";
  public static readonly broadcastTopBarStopTitle: string = "Stop broadcasting";
  /** Why a line stayed in its own terminal, by the runtime's names for it. */
  public static readonly broadcastHeldNotes: ReadonlyMap<string, BroadcastNote> = new Map<string, BroadcastNote>([
    ["Secret", { text: "Not shared: this may be a password", tooltip: "The terminal asks for hidden input, so what you type stays in it." }],
    ["Tab", { text: "Not shared: Tab was used", tooltip: "Tab can complete to something else in each terminal, so this line stays in its own." }],
    ["Key", { text: "Not shared: a special key was used", tooltip: "An arrow or a key like it can change the line in a way that can't be followed, so this line stays in its own terminal." }],
    ["Unseen", { text: "Not shared: the line isn't shown", tooltip: "Only a line that the terminal shows as you typed it goes to the others." }],
    ["Begun", { text: "Not shared: the line began before", tooltip: "Something typed stood there already. Enter or Ctrl+C starts a new line." }],
    ["SigningIn", { text: "Not shared: signing in", tooltip: "What you type goes to the other terminals once this one is signed in." }],
    ["NotConnected", { text: "Not shared: not connected", tooltip: "What you type goes to the other terminals once this one is connected." }]
  ]);
  public static readonly broadcastUnknownNote: BroadcastNote = { text: "Not shared: this can't be checked", tooltip: "It can't be seen whether this terminal asks for a password, so what you type stays in it." };
  public static readonly broadcastWarning: BroadcastNote = {
    text: "Don't type a secret that shows: each line goes to all at Enter",
    tooltip: "Each line you type goes to all of these terminals when you press Enter. Don't type a secret where the terminal shows it."
  };
  public static readonly broadcastNoteItem: string = "terminal.broadcastNote";
  public static readonly broadcastWarningMilliseconds: number = 10_000;
  public static readonly broadcastLookMilliseconds: number = 250;
  public static readonly inputSharedMethod: string = "terminal.inputShared";
  public static readonly enterLineMethod: string = "terminal.enterLine";
  public static readonly heldInput: EnteredInput = { line: null, held: "Unknown" };
  /** Longer than the runtime waits for a line to show. */
  public static readonly broadcastAnswerMilliseconds: number = 3_000;
  /** How long another terminal may take to enter a line. Shorter than the wait for its answer, so that a line seldom comes after the person was told that no answer did. */
  public static readonly broadcastEnterMilliseconds: number = 2_000;
  public static readonly broadcastKeptReceivers: number = 8;
  public static readonly broadcastHeldTitle: string = "Stop broadcasting. The last line may not have reached every terminal";
  public static readonly broadcastHeldIcon: string = "error";
  public static readonly tabArgument: string = "tab";
  public static readonly tabKeySeparator: string = "/";
  public static readonly viewTabKind: string = "view";
  public static readonly documentTabKind: string = "document";
  public static readonly startFolderName: string = "startFolder";
  public static readonly startFolderProvided: string = "This window already has a start folder provider; unregister it before providing another.";
  public static readonly toggleProvided: string = "This window already has a toggle provider; unregister it before providing another.";
  public static readonly newTerminalProvided: string = "This window already has a New Terminal provider; unregister it before providing another.";
  public static readonly startAgain: string = "Start again";
  public static readonly restart: string = "Restart";
  public static readonly ended: string = "The shell exited without an exit code.";
  public static readonly closed: string = "The terminal was closed.";
  public static readonly fontFamily: string = "\"Noldova Mono\", ui-monospace, \"Cascadia Mono\", Consolas, monospace";
  public static readonly fontFamilyToken: string = "--nol-font-mono";
  public static readonly cursorToken: string = "--nol-terminal-cursor";
  public static readonly accentToken: string = "--nol-accent";
  public static readonly selectionToken: string = "--nol-terminal-selection";
  public static readonly selectionForegroundToken: string = "--nol-terminal-selection-foreground";
  public static readonly selectedToken: string = "--nol-selected";
  public static readonly backgroundToken: string = "--nol-terminal-background";
  public static readonly viewSurfaceToken: string = "--nol-view-surface";
  public static readonly scrollbarSizeToken: string = "--nol-scrollbar-size";
  public static readonly hiddenColor: string = "#00000000";
  public static readonly unpaintedPattern: RegExp = /^rgba\((?:[^,]+,){3}\s*0\)$|\/\s*0\)$/;
  public static readonly seeThroughPattern: RegExp = /^rgba\(|\//;
  public static readonly unboxedDisplay: string = "contents";
  public static readonly inverseFlag: number = 0x4000000;
  public static readonly colorModeMask: number = 0x3000000;
  public static readonly rectangleAlphaIndex: number = 7;
  public static readonly defaultFontSize: number = 12;
  public static readonly textStrengthSetting: string = "terminal.textStrength";
  public static readonly thinTextStrength: string = "Thin";
  public static readonly thinTextClass: string = "nol-terminal-pane-thin";
  public static readonly strongFontWeight: "normal" = "normal";
  public static readonly thinFontWeight: number = 400;
  public static readonly rowHeightOptions: readonly string[] = ["fontSize", "fontFamily", "theme"];
  public static readonly rowHeightRest: number = 0.01;
  public static readonly lineHeight: number = 1.3;
  public static readonly canvasLettersClass: string = "nol-terminal-canvas-letters";
  public static readonly letterBaselineProperty: string = "--terminal-pane-letter-baseline";
  public static readonly canvasContext = "2d";
  public static readonly canvasTextBaseline = "ideographic";
  public static readonly devicePixelBox = "device-pixel-content-box";
  public static readonly measuredLetter: string = "W";
  public static readonly minimumContrastRatio: number = 4.5;
  public static readonly firstDrawTurns: number = 200;
  /** How much output of a tab that wasn't opened yet is held before its text is fetched anew, in characters. */
  public static readonly preparedLength: number = 262_144;
  public static readonly scrollback: number = 10_000;
  public static readonly storedPageLines: number = 500;
  public static readonly modesTail: RegExp = /(?:\u001b\[\??\d+[hl])*$/u;
  public static readonly applicationCursorKeysOn: string = "\u001b[?1h";
  public static readonly applicationKeypadOn: string = "\u001b[?66h";
  public static readonly bracketedPasteOn: string = "\u001b[?2004h";
  public static readonly inputModes: RegExp = /\u001b\[\?(?:1|9|66|1000|1002|1003|1004|2004)h/gu;
  public static readonly storedLinesCap: number = 50_000;
  public static readonly wideCharacterStart: number = 0x1100;
  public static readonly wideCharacterCells: number = 2;
  public static readonly storedPages: number = Resources.storedLinesCap / Resources.storedPageLines;
  public static readonly storedPageNotAdjacent: string = "A page of stored lines joins the lines already loaded.";
  public static readonly noteAttributes: string = "\u001b[2;3m";
  /** What ends ESC c, which resets the terminal. */
  public static readonly resetSequenceEnd: string = "c";
  public static readonly resetAttributes: string = "\u001b[0m";
  public static readonly lineBreak: string = "\r\n";
  public static readonly sgrReset: number = 0;
  public static readonly sgrForeground: number = 38;
  public static readonly sgrBackground: number = 48;
  public static readonly sgrPaletteColor: number = 5;
  public static readonly sgrRgbColor: number = 2;
  public static readonly styleParameters: readonly StyleParameter[] = [
    new StyleParameter(TerminalTextStyle.Bold, 1), new StyleParameter(TerminalTextStyle.Dim, 2), new StyleParameter(TerminalTextStyle.Italic, 3),
    new StyleParameter(TerminalTextStyle.Underline, 4), new StyleParameter(TerminalTextStyle.Blink, 5),
    new StyleParameter(TerminalTextStyle.Inverse, 7), new StyleParameter(TerminalTextStyle.Invisible, 8),
    new StyleParameter(TerminalTextStyle.Strikethrough, 9), new StyleParameter(TerminalTextStyle.Overline, 53)
  ];
  public static readonly maximumTitleLength: number = 200;
  public static readonly maximumMinimumRows: number = 100;
  public static readonly openingColumns: number = 80;
  public static readonly openingRows: number = 24;
  public static readonly escape: string = "\u001b";
  public static readonly copyKey: string = "c";
  public static readonly pasteKey: string = "v";
  public static readonly undoKey: string = "z";
  public static readonly olderBadgeKey: string = "ArrowUp";
  public static readonly newerBadgeKey: string = "ArrowDown";
  public static readonly leaveBadgeKey: string = "Escape";
  public static readonly contextLost: string = "The terminal's WebGL context was lost, so it draws with the DOM renderer until it is shown again.";
  public static readonly canvasTag = "canvas";
  public static readonly webglContext = "webgl2";
  public static readonly loseContextExtension = "WEBGL_lose_context";
  public static readonly allowedLinkProtocols: readonly string[] = ["http:", "https:", "mailto:"];
  public static readonly linkOpeningButton: number = 0;
  public static readonly maximumLinkLength: number = 2_048;
  public static readonly linkScanLength: number = 2 * Resources.maximumLinkLength;
  public static readonly emptyCellText: string = " ";
  public static readonly plainLinkPattern: RegExp = /\b(?:https?:\/\/|mailto:)[^\s"'<>`]*[^\s"'<>`.,;:!?)\]}][.,;:!?)\]}]*/g;
  public static readonly linkOpeners: string = "([{";
  public static readonly linkClosers: string = ")]}";
  public static readonly linkPunctuation: string = ".,;:!?";
  public static readonly colorTokenPrefix: string = "--nol-terminal-ansi-";
  public static readonly darkScheme: string = "dark";
  public static readonly lightCursorAccent: string = "#ffffff";
  public static readonly darkCursorAccent: string = "#000000";
  public static readonly darkPaletteQuery: string = "(prefers-color-scheme: dark)";
  public static readonly darkInactiveSelectionOpacity: number = 0.7;
  public static readonly lightInactiveSelectionOpacity: number = 0.65;
  public static readonly colorChannelPattern: RegExp = /(?<= )-?[\d.]+(?:e-?\d+)?/gu;
  public static readonly fullColorChannel: number = 255;
  public static readonly computedColorPattern: RegExp = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/u;
  public static readonly themeObservedAttributes: readonly string[] = ["style", "class"];
  public static readonly pasteEvent: "paste" = "paste";
  public static readonly inputEvent: "input" = "input";
  public static readonly compositionEndEvent: "compositionend" = "compositionend";
  public static readonly focusInEvent: string = "focusin";
  public static readonly alternateBuffer: string = "alternate";
  public static readonly contextMenuEvent: string = "contextmenu";
  public static readonly paneSelector: string = "nol-terminal-pane";
  public static readonly xtermScreenSelector: string = ".xterm-screen";
  public static readonly embeddedTerminalTag: string = "nol-embedded-terminal";
  public static readonly terminalPaneTag: string = "nol-terminal-pane";
  public static readonly terminalNotActive: string = "Terminal isn't active in this window.";
  public static readonly changeEvent: string = "change";
  public static readonly visibilityChangeEvent: string = "visibilitychange";
  public static readonly hiddenVisibility: DocumentVisibilityState = "hidden";
  public static readonly reducedMotionQuery: string = "(prefers-reduced-motion: reduce)";
  public static readonly forcedColorsQuery: string = "(forced-colors: active)";
  public static readonly keyDownEvent: "keydown" = "keydown";
  public static readonly suggestionKeys: readonly string[] = ["ArrowRight", "End"];
  public static readonly plainInput: RegExp = /^[^\u0000-\u001f\u007f]+$/u;
  public static readonly inputQuietMilliseconds: number = 100;
  public static readonly inputLostMilliseconds: number = 1_000;
  public static readonly suggestionClass: string = "nol-terminal-suggestion";
  public static readonly spanTag: string = "span";
  public static readonly plainTextType: string = "text/plain";
  public static readonly answeredQueries: readonly IFunctionIdentifier[] = [
    { final: "n" },
    { prefix: "?", final: "n" },
    { final: "c" },
    { prefix: ">", final: "c" },
    { prefix: "=", final: "c" },
    { intermediates: "$", final: "p" },
    { prefix: "?", intermediates: "$", final: "p" }
  ];
  public static readonly answeredSettingQuery: IFunctionIdentifier = { intermediates: "$", final: "q" };
  public static readonly colorReport: RegExp = /^\u001b\](?:4;\d+|1[0-2]);rgb:[0-9a-f]+\/[0-9a-f]+\/[0-9a-f]+(?:\u0007|\u001b\\)$/u;
  public static readonly commandColorsSetting: string = "terminal.commandColors";
  public static readonly windowCommandsSetting: string = "terminal.windowCommands";
  public static readonly escapeKey: string = "Escape";
  public static readonly enterKey: string = "Enter";
  public static readonly completionListSetting: string = "terminal.completionList";
  public static readonly linkClickSetting: string = "terminal.linkClick";
  public static readonly restoreTerminalsSetting: string = "terminal.restoreTerminals";
  public static readonly completeKey: string = "Tab";
  public static readonly completionMoveKeys: readonly string[] = ["ArrowUp", "ArrowDown"];
  public static readonly completionInsertKeys: readonly string[] = ["Tab", "Enter"];
  public static readonly completionCloseKey: string = "Escape";
  public static readonly backspaceKey: string = "Backspace";
  public static readonly composingKey: string = "Process";
  public static readonly modifierKeys: readonly string[] = ["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"];
  public static readonly tabInput: string = "\t";
  public static readonly eraseInput: string = "\u007f";
  public static readonly blurEvent: string = "blur";
  public static readonly completionListClass: string = "nol-completion-list";
  public static readonly completionClass: string = "nol-completion-option";
  public static readonly completionLabelClass: string = "nol-completion-label";
  public static readonly completionKindClass: string = "nol-completion-note";
  public static readonly completionListInputs: CompletionListInputs = new CompletionListInputs();
  public static readonly completionsLabel: string = "Completions";
  public static readonly describedRows: number = 12;
  public static readonly activeDescendantAttribute: string = "aria-activedescendant";
  public static readonly controlsAttribute: string = "aria-controls";
  public static readonly expandedAttribute: string = "aria-expanded";
  public static readonly autocompleteAttribute: string = "aria-autocomplete";
  public static readonly listAutocomplete: string = "list";
  public static readonly completionKinds: Readonly<Record<TerminalCompletionKind, string>> = {
    File: "File",
    Folder: "Folder",
    Command: "Command",
    Branch: "Branch",
    Script: "Script",
    Option: "Option",
    Remote: "Remote",
    Container: "Container",
    Image: "Image"
  };
  public static readonly commandColorTokens: Readonly<Record<CommandTokenKind, string>> = {
    Command: "--nol-code-function",
    NotFound: "--nol-error",
    Keyword: "--nol-code-control",
    Option: "--nol-code-keyword",
    String: "--nol-code-string",
    Path: "--nol-code-type",
    Variable: "--nol-code-variable",
    Operator: "--nol-code-control",
    Comment: "--nol-code-comment"
  };
  public static readonly hexColorPattern: RegExp = /^#[\da-f]{6}$/iu;
  public static readonly commandBlanks: string = " \t";
  public static readonly askedCommandPattern: RegExp = /^[\p{L}\p{N}._+@%:,-]+$/u;
  public static readonly commandLineBreak: string = "\n";
  public static readonly hereDocumentOperator: string = "<<";
  public static readonly hereStringOperator: string = "<<<";
  public static readonly hereDocumentTabsOption: string = "-";
  public static readonly hereDocumentIndentPattern: RegExp = /^[ \t]+/u;
  public static readonly delimiterQuotingPattern: RegExp = /["'\\]/gu;
  public static readonly posixOperators: string = "|&;()<>";
  public static readonly powerShellOperators: string = "|&;(){}<>";
  public static readonly posixEscape: string = "\\";
  public static readonly powerShellEscape: string = "`";
  public static readonly completionSyntax: RegExp = /['"\s`\\^\u2018-\u201e]/u;
  public static readonly supplementaryCharacter: RegExp = /[\u{10000}-\u{10ffff}]/u;
  public static readonly completionOpening: RegExp = /^(?:& )?['"]/u;
  public static readonly completionComplexWord: RegExp = /['"`\u2018-\u201e[\]*?]|[\\^]\s/u;
  public static readonly completionBlank: RegExp = /[ \t]/u;
  public static readonly posixProtectedText: RegExp = /\\.|'[^']*'?|"(?:\\.|[^"\\])*"?/gu;
  public static readonly powerShellProtectedText: RegExp = /`.|['\u2018-\u201b][^'\u2018-\u201b]*['\u2018-\u201b]?|["\u201c-\u201e](?:`.|[^`"\u201c-\u201e])*["\u201c-\u201e]?/gu;
  public static readonly commandPromptProtectedText: RegExp = /\^.|"[^"]*"?/gu;
  public static readonly completionPressEvent: string = "mousedown";
  public static readonly singleQuote: string = "'";
  public static readonly doubleQuote: string = "\"";
  public static readonly commentStart: string = "#";
  public static readonly blockEnd: string = "}";
  public static readonly variableStart: string = "$";
  public static readonly subexpressionStart: string = "$(";
  public static readonly optionStart: string = "-";
  public static readonly homeStart: string = "~";
  public static readonly currentFolderStart: string = ".";
  public static readonly posixSeparators: string = "/";
  public static readonly powerShellSeparators: string = "/\\";
  public static readonly redirectionPattern: RegExp = /[<>]/u;
  public static readonly commandOpeningPattern: RegExp = /[|&;({]/u;
  public static readonly redirectionStartPattern: RegExp = /\d+(?=[<>])/uy;
  public static readonly duplicatedStreamPattern: RegExp = /\d+|-/uy;
  public static readonly posixAssignmentPattern: RegExp = /^[A-Za-z_][A-Za-z0-9_]*\+?=/u;
  public static readonly posixVariablePattern: RegExp = /\$(?:\{[^}]*\}?|[A-Za-z_][A-Za-z0-9_]*|[0-9?$#@!*-])/uy;
  public static readonly powerShellVariablePattern: RegExp = /\$(?:\{[^}]*\}?|[A-Za-z_][A-Za-z0-9_]*(?::[A-Za-z_][A-Za-z0-9_]*)?|[?$^_])/uy;
  public static readonly posixKeywords: readonly string[] = ["if", "then", "else", "elif", "fi", "do", "done", "while", "until", "for", "in", "case",
    "esac", "select", "function", "time", "{", "}", "!", "[[", "]]", "coproc"];
  public static readonly posixCommandKeywords: readonly string[] = ["if", "then", "else", "elif", "do", "while", "until", "time", "{", "!"];
  public static readonly zshKeywords: readonly string[] = ["repeat", "foreach", "end", "always"];
  public static readonly zshLoopKeywords: readonly string[] = ["for", "foreach"];
  public static readonly listStart: string = "(";
  public static readonly listEnd: string = ")";
  public static readonly zshAlwaysKeyword: string = "always";
  public static readonly zshRepeatKeyword: string = "repeat";
  public static readonly loopListKeyword: string = "in";
  public static readonly targetedRedirectionPattern: RegExp = /[<>|&]$/u;
  public static readonly precommandValueOptions: ReadonlyMap<string, readonly string[]> = new Map<string, readonly string[]>([["exec", ["-a"]]]);
  public static readonly posixPrecommandModifiers: readonly string[] = ["builtin", "command", "exec"];
  public static readonly zshPrecommandModifiers: readonly string[] = ["-", "noglob", "nocorrect"];
  public static readonly zshDisownOperator: string = "&!";
  public static readonly zshEqualsPattern: RegExp = /^=[\p{L}\p{N}._+-]/u;
  public static readonly powerShellKeywords: readonly string[] = ["begin", "break", "catch", "class", "continue", "data", "do", "dynamicparam",
    "else", "elseif", "end", "enum", "exit", "filter", "finally", "for", "foreach", "function", "if", "in", "param", "process", "return", "switch",
    "throw", "trap", "try", "until", "using", "while"];
  public static readonly launchMinimumRowsWithoutTab: string = "minimumRows needs the launch's tab; an embedded terminal takes its rows from EmbeddedTerminal.open.";
  public static readonly copyRefused: string = "the clipboard refused the text.";
  public static readonly macPlatformPrefix: string = "Mac";
  public static readonly windowsPlatformPrefix: string = "Win";
  public static readonly pageArgument: string = "page";
  public static readonly commandPromptParts: RegExp = /\d?[<>]+(?:&\d)?|[|&()]+|(?:"[^"]*(?:"|$)|\^.?|[^\s,;="^|&()<>])+/gsu;
  public static readonly commandPromptOperator: RegExp = /^(?:\d?[<>]|[|&()])/u;
  public static readonly commandPromptInnerParts: RegExp = /"|%(?:[^%\s":]+(?::[^%"]*)?%|~?[a-z]*\d|%?(?:~[a-z]+|[a-z])(?![\w%]))/giu;
  public static readonly commandPromptOption: RegExp = /^(?:\/[^\s\\/]|-.)/u;
  public static readonly commandPromptPath: RegExp = /[\\/]|^\.|^[a-z]:/iu;
  public static readonly commandPromptRemark: RegExp = /^(?:@?rem(?:$|[\s,;=])|::)/iu;
  public static readonly commandPromptKeywords: readonly string[] = ["if", "for", "else", "do", "call"];
  public static readonly commandPromptInnerKeywords: readonly string[] = ["not", "exist", "defined", "errorlevel", "equ", "neq", "lss", "leq", "gtr",
    "geq", "in", "do", "else"];
  public static readonly commandPromptCommandKeywords: readonly string[] = ["else", "do", "call"];
  public static readonly commandPromptListKeyword: string = "in";
  public static readonly commandColorDecorationLayer: "bottom" = "bottom";
  public static readonly duplicateOutputOperator: string = ">&";
  public static readonly duplicateInputOperator: string = "<&";
  public static readonly suggestionDecorationLayer: "top" = "top";
  public static readonly nonBlankPattern: RegExp = /\S/u;
  public static readonly embeddedDisplay: string = "block";
  public static readonly embeddedOverflow: string = "hidden";
  public static readonly embeddedFilledHeight: string = "100%";
  public static readonly embeddedFilledContain: string = "size";
  public static readonly embeddedInsetRem: number = 0.75;
  public static readonly embeddedFlushClass: string = "nol-terminal-pane-flush";
  public static readonly sessionIdInput: string = "sessionId";
  public static readonly isRestartableInput: string = "isRestartable";
  public static readonly fixedRowsInput: string = "fixedRows";
  public static readonly isFocusedOnOpenInput: string = "isFocusedOnOpen";
  public static readonly scrollEvent: string = "scroll";
  public static readonly focusEvent: string = "focus";
  public static readonly xtermFocusClass: string = "focus";
  public static readonly xtermCompositionSelector: string = ".composition-view.active";
  public static readonly scrollbarRangeTag: string = "div";
  public static readonly redShift: number = 16;
  public static readonly greenShift: number = 8;
  public static readonly channelMask: number = 0xff;
  public static readonly defaultRunLines: number = 2_000;
  public static readonly keptEarlyRunEnds: number = 64;
  public static readonly brightBlackColor: AnsiColor = "bright-black";
  public static readonly ansiColors: readonly AnsiColorToken[] = [
    new AnsiColorToken("black", "black"), new AnsiColorToken("red", "red"), new AnsiColorToken("green", "green"),
    new AnsiColorToken("yellow", "yellow"), new AnsiColorToken("blue", "blue"), new AnsiColorToken("magenta", "magenta"),
    new AnsiColorToken("cyan", "cyan"), new AnsiColorToken("white", "white"), new AnsiColorToken("brightBlack", "bright-black"),
    new AnsiColorToken("brightRed", "bright-red"), new AnsiColorToken("brightGreen", "bright-green"),
    new AnsiColorToken("brightYellow", "bright-yellow"), new AnsiColorToken("brightBlue", "bright-blue"),
    new AnsiColorToken("brightMagenta", "bright-magenta"), new AnsiColorToken("brightCyan", "bright-cyan"),
    new AnsiColorToken("brightWhite", "bright-white")
  ];
  public static readonly unforcedColorAdjust: string = "none";
  public static readonly probePosition: string = "absolute";
  public static readonly probeVisibility: string = "hidden";
  public static readonly opaqueAlpha: number = 1;
  public static readonly changesMarkClass: string = "nol-terminal-changes-mark";
  public static readonly changesMarkIncompleteClass: string = "nol-terminal-changes-mark-incomplete";
  public static readonly symbolClass: string = "material-symbols-rounded";
  public static readonly changesIcon: string = "edit_document";
  public static readonly changesIncompleteIcon: string = "unknown_document";
  public static readonly changesMarkAnchor: "right" = "right";
  public static readonly changesMarkColumns: number = 2;
  public static readonly changesMarkReservedColumns: number = 3;
  public static readonly changesMarkLayer: "top" = "top";
  public static readonly titleAttribute: string = "title";
  public static readonly ariaLabelAttribute: string = "aria-label";
  public static readonly eventsLostReason: string = "EventsLost";
  public static readonly snapshotNotReadyReason: string = "SnapshotNotReady";
  public static readonly folderNotRecordedReason: string = "FolderNotRecorded";
  public static readonly folderTooLargeReason: string = "FolderTooLarge";
  public static readonly ignoredFilesReason: string = "IgnoredFiles";
  public static readonly fileTooLargeReason: string = "FileTooLarge";
  public static readonly unreadableFilesReason: string = "UnreadableFiles";
  public static readonly linksReason: string = "Links";
  public static readonly elevatedReason: string = "Elevated";
  public static readonly changedJustBeforeReason: string = "ChangedJustBefore";
  public static readonly diskFullReason: string = "DiskFull";
  public static readonly incompleteReasons: readonly string[] = [Resources.eventsLostReason, Resources.snapshotNotReadyReason, Resources.folderTooLargeReason,
    Resources.ignoredFilesReason, Resources.fileTooLargeReason, Resources.unreadableFilesReason, Resources.linksReason, Resources.elevatedReason,
    Resources.changedJustBeforeReason, Resources.diskFullReason];
  public static readonly diskFullNote: string = "The disk was almost full, so undo kept no copies. Changes aren't listed and can't be undone.";
  public static readonly notKeptReason: string = "NotKept";
  public static readonly notKeptNote: string = "There was no room to keep copies of what this command changed, so it can't be undone. Settings, Undo history size, says how much room undo may take.";
  public static readonly forgottenReason: string = "Forgotten";
  public static readonly forgottenNote: string = "This command's changes are no longer kept, so it can't be undone. Undo was switched off, or the command was too old or took too much room.";
  public static readonly otherShellWroteReason: string = "OtherShellWrote";
  public static readonly changedJustBeforeNote: string = "Files also changed just as this command started, so it isn't clear which changes are its own. It can't be undone, and changes may be missing here.";
  public static readonly otherShellWroteNote: string = "Another terminal ran a command in this folder at the same time, so it isn't clear which changes are whose. It can't be undone.";
  public static readonly quietReasons: readonly string[] = [Resources.changedJustBeforeReason, Resources.folderTooLargeReason, Resources.ignoredFilesReason,
    Resources.diskFullReason];
  public static readonly folderNotRecordedNote: string = "Undo keeps no copies in this folder, so changes aren't listed and can't be undone. Settings, Undo what commands change, says which folders these are.";
  public static readonly eventsLostNote: string = "Your system dropped some change notices during this command, so files may have changed that aren't listed.";
  public static readonly snapshotNotReadyNote: string = "This command started before the folder's first scan finished, so its changes weren't tracked.";
  public static readonly folderTooLargeNote: string = "This folder is too large for undo to keep copies of, so changes in it aren't listed and can't be undone.";
  public static readonly ignoredFilesNote: string = "Ignored files changed too, from .gitignore, .git or node_modules. They aren't listed.";
  public static readonly elevatedNote: string = "This command ran as root in an admin tab, so its changes weren't tracked and it can't be undone.";
  public static readonly filesMayHaveChanged: string = "Files may have changed";
  public static readonly buttonTag: "button" = "button";
  public static readonly mouseDownEvent: string = "mousedown";
  public static readonly clickEvent: string = "click";
  public static readonly maximumCommandMarks: number = 64;
  public static readonly changesTitle: string = "What changed";
  public static readonly undoChangesLabel: string = "Undo these changes";
  public static readonly undoLabel: string = "Undo";
  public static readonly cancelLabel: string = "Cancel";
  public static readonly undoAskDetail: string = "Each file goes back to how it was before the command. Files the command made go to the Trash.";
  public static readonly staleRefusal: string = "These files changed after the command, so it can't be undone:";
  public static readonly newerEntryRefusal: string = "A newer command changed files in this folder. Undo that one first.";
  public static readonly unwritableRefusal: string = "These files can't be written, so nothing was undone:";
  public static readonly unfinishedRefusal: string = "Undo stopped and couldn't give these files their names back yet. Press Undo again, or start the app again, to finish:";
  public static readonly keptBesideNote: string = "Undo kept these files here:";
  public static readonly leftBesideNote: string = "Undo couldn't clean up beside these files yet. The app does it at its next start:";
  public static readonly otherFolderRefusal: string = "It isn't certain that this is still the folder the command ran in: it was replaced, or an earlier version of the app kept the command. Nothing was undone.";
  public static readonly unreadRefusal: string = "Another kept command couldn't be read, and it may be a newer one in this folder. Nothing was undone. Start the app again, then undo.";
  public static readonly alreadyUndoneRefusal: string = "Already undone.";
  public static readonly notKeptRefusal: string = "This command's changes are no longer kept, so it can't be undone.";
  public static readonly recordingRefusal: string = "Wait for the command to finish, then undo it.";
  public static readonly notUndoableRefusal: string = "This command's changes can't be undone. Nothing was changed.";
  public static readonly refusals: ReadonlyMap<string | null, string> = new Map<string | null, string>([
    ["Stale", Resources.staleRefusal],
    ["NewerEntry", Resources.newerEntryRefusal],
    ["Unwritable", Resources.unwritableRefusal],
    ["Unfinished", Resources.unfinishedRefusal],
    ["OtherFolder", Resources.otherFolderRefusal],
    ["Unread", Resources.unreadRefusal],
    ["AlreadyUndone", Resources.alreadyUndoneRefusal],
    ["Recording", Resources.recordingRefusal],
    ["NotUndoable", Resources.notUndoableRefusal]
  ]);
  public static readonly changesInitialFocus: string = ".nol-terminal-command-changes";
  public static readonly unknownChangesReasons: readonly string[] = [Resources.eventsLostReason, Resources.snapshotNotReadyReason,
    Resources.folderTooLargeReason, Resources.folderNotRecordedReason, Resources.elevatedReason, Resources.diskFullReason];
  public static readonly diffFileSelector: string = "nol-diff-view button[aria-expanded]";
  public static readonly diffNotKept: string = "This file's contents weren't kept, since the command can't be undone.";
  public static readonly diffTooLarge: string = "This file is too large to compare.";
  public static readonly diffLineSeparator: string = "\n";
  public static readonly diffTrailingCarriageReturn: RegExp = /\r$/u;
  public static readonly diffContextLines: number = 3;
  public static readonly pathSeparators: readonly string[] = ["/", "\\"];
  public static readonly maximumDiffCells: number = 1_000_000;

  public static formatBroadcastHeld(reason: string): BroadcastNote {
    return Resources.broadcastHeldNotes.get(reason) ?? Resources.broadcastUnknownNote;
  }

  /** For a line that some terminals refused and that others gave no answer to, which may have run there. */
  public static formatBroadcastMissed(count: number, unanswered: number): BroadcastNote {
    if (unanswered > 0)
      return {
        text: `${count === 0 ? "No answer" : `Not shared with ${count}, no answer`} from ${unanswered === 1 ? "1 terminal" : `${unanswered} terminals`}`,
        tooltip: "The line may have run there or not. Look there before you type it again."
      };
    return {
      text: count === 1 ? "Not shared with 1 terminal" : `Not shared with ${count} terminals`,
      tooltip: "It holds something typed, asks for a password, isn't connected, takes no paste of several lines, or was picked in the middle of the line."
    };
  }

  public static formatCanvasFont(weight: string | number | undefined, size: number, family: string | undefined): string {
    return `${weight} ${size}px ${family}`;
  }

  public static formatEmbeddedHeight(rowsHeight: number, insetRem: number): string {
    return `calc(${rowsHeight}px + ${insetRem}rem)`;
  }

  public static formatEmbeddedRowsRefused(rows: number, minimum: number, maximum: number): string {
    return `An embedded terminal's rows must be a whole number from ${minimum} to ${maximum}, not ${rows}.`;
  }

  public static formatLaunchRefused(reason: string): string {
    return `The terminal wasn't launched, and nothing opened: ${reason}`;
  }

  public static formatRunRefused(reason: string): string {
    return `The commands weren't run, and nothing opened: ${reason}`;
  }

  public static formatNoShellOfKinds(kinds: readonly TerminalShellKind[]): string {
    const names: readonly string[] = kinds.map(t => Resources.shellKindNames[t]);
    const listed: string = names.length < 2 ? names.join(String.empty) : `${names.slice(0, -1).join(", ")} or ${names.slice(-1).join(String.empty)}`;
    return `no shell of the kinds they need is installed (${listed}).`;
  }

  public static formatRunNotFound(sessionId: string, runId: string): string {
    return `Terminal ${sessionId} has no run ${runId} whose output it can give.`;
  }

  public static formatRunLinesRefused(lines: number, maximum: number): string {
    return `A run's output can be read up to a whole number from 1 to ${maximum} of lines, not ${lines}.`;
  }

  public static formatRunNotTyped(sessionId: string, outcome: TerminalRunOutcome): string {
    return `The commands weren't typed into terminal ${sessionId}: ${Resources.runNotTypedReasons[outcome]}`;
  }

  public static formatLaunchMinimumRowsRefused(maximum: number): string {
    return `minimumRows must be a whole number from 1 to ${maximum}.`;
  }

  public static formatLaunchTitleRefused(maximum: number): string {
    return `title must not be blank and must have at most ${maximum} characters.`;
  }

  public static formatFolderNotFollowed(sessionId: string, shellKind: string): string {
    return `Terminal ${sessionId} runs a ${shellKind} shell, which doesn't report its folder, so Terminal can't move it to one.`;
  }

  public static formatFolderRefused(sessionId: string, folder: string): string {
    return `Terminal ${sessionId}'s shell did not move to ${folder}: the folder doesn't exist or the shell couldn't enter it.`;
  }

  public static formatTerminalWithoutTab(sessionId: string): string {
    return `Terminal ${sessionId} was launched without a tab, so it has no tab to show.`;
  }

  public static formatTerminalEnded(sessionId: string): string {
    return `Terminal ${sessionId} ended, so nothing can be written to it.`;
  }

  public static formatLaunchFolderMissing(folder: string): string {
    return `folder ${folder} doesn't exist.`;
  }

  public static formatNewOwnerFailed(reason: string): string {
    return `The terminal opened without an owner instead of the app's new owner: ${reason}`;
  }

  public static formatNewOwnerHidden(owner: string): string {
    return `The terminal opened for the app's new owner ${owner}, which the window doesn't show, so it has no tab until that owner shows.`;
  }

  public static formatClosedFailed(error: unknown): string {
    return `A terminal's tab closed by its owner could not be closed: ${Resources.describe(error)}`;
  }

  public static formatOutputCopied(lines: number, isCut: boolean): string {
    const copied: string = lines === 1 ? "Copied 1 line" : `Copied ${lines.toLocaleString("en-US")} lines`;
    return isCut ? `${copied}. Earlier ones are no longer kept` : copied;
  }

  public static formatUndoNotProvided(error: unknown): string {
    return `Edit → Undo doesn't undo terminal commands in this window, since it could not be given to the window: ${Resources.describe(error)}`;
  }

  public static formatRenameFailed(error: unknown): string {
    return `A terminal could not be renamed: ${Resources.describe(error)}`;
  }

  public static formatAdminTitle(title: string): string {
    return `${title} (Admin)`;
  }

  public static formatElevateFailed(error: unknown): string {
    return `The terminal didn't become an admin shell: ${Resources.describe(error)}`;
  }

  public static formatRelabelFailed(error: unknown): string {
    return `A restarted terminal's tab could not be retitled: ${Resources.describe(error)}`;
  }

  public static formatRetitleFailed(error: unknown): string {
    return `A renamed terminal's tab could not be retitled: ${Resources.describe(error)}`;
  }

  public static formatOwnedOpenFailed(error: unknown): string {
    return `An agent's terminal opened for an owner could not get its tab: ${Resources.describe(error)}`;
  }

  public static formatStartFolderFailed(reason: string): string {
    return `The terminal opened in the home folder instead of the app's start folder: ${reason}`;
  }

  public static formatToggleFailed(reason: string): string {
    return `Toggle Terminal showed the Terminals panel instead of the app's terminal: ${reason}`;
  }

  public static formatNewTerminalFailed(reason: string): string {
    return `New Terminal opened no terminal: the app's terminal failed: ${reason}`;
  }

  public static formatDefaultShellRow(name: string): string {
    return `${name} (default)`;
  }

  public static formatSshCount(count: number): string {
    return count === 1 ? "1 machine" : `${count} machines`;
  }

  public static formatSystemDefaultShell(name: string): string {
    return `${Resources.systemDefaultShell} (${name})`;
  }

  public static formatRunListFailed(error: unknown): string {
    return `The terminals could not be listed after a run that ended, so its terminal got no tab: ${Resources.describe(error)}`;
  }

  public static formatDetachedFailed(error: unknown): string {
    return `An app's terminal listener failed when it was detached: ${Resources.describe(error)}`;
  }

  public static formatEventUnread(event: string, error: unknown): string {
    return `The window dropped a ${event} event it could not read: ${Resources.describe(error)}`;
  }

  public static formatShellsFailed(error: unknown): string {
    return `The shells could not be listed, so the shell menu and the Default shell setting offer none: ${Resources.describe(error)}`;
  }

  public static formatExit(exitCode: number | null): string {
    return Object.isNull(exitCode) ? Resources.ended : `The shell exited with code ${exitCode}.`;
  }

  public static formatCloseFailed(error: unknown): string {
    return `The terminal's shell could not be ended when its tab closed: ${Resources.describe(error)}`;
  }

  public static formatWindowStartFailed(error: unknown): string {
    return `The terminals this window launched without a tab before it reloaded could not be ended: ${Resources.describe(error)}`;
  }

  public static formatShowOwnerFailed(error: unknown): string {
    return `The runtime could not be told which owner's terminals this window shows: ${Resources.describe(error)}`;
  }

  public static formatRestoreFailed(error: unknown): string {
    return `The terminals the last run left open could not be opened again: ${Resources.describe(error)}`;
  }

  public static formatTabShellsFailed(error: unknown): string {
    return `The terminal tabs show no shell names, since the terminals could not be listed: ${Resources.describe(error)}`;
  }

  public static formatStartOpenFailed(error: unknown): string {
    return `The window opened without a terminal, as its first terminal could not open: ${Resources.describe(error)}`;
  }

  public static formatReopenFailed(error: unknown): string {
    return `The terminal tabs could not be reopened, so their shells keep running without a tab: ${Resources.describe(error)}`;
  }

  public static formatSuggestionsUnread(error: unknown): string {
    return `The terminal's Suggestions setting could not be read, so the terminal suggests earlier commands: ${Resources.describe(error)}`;
  }

  public static formatWindowCommandsUnread(error: unknown): string {
    return `The terminal's Window commands setting could not be read, so the terminal leaves no further keys to the window: ${Resources.describe(error)}`;
  }

  public static formatCommandColorsUnread(error: unknown): string {
    return `The terminal's Command colors setting could not be read, so the terminal leaves typed commands uncolored: ${Resources.describe(error)}`;
  }

  public static formatCommandLookupFailed(error: unknown): string {
    return `The terminal could not look up typed commands, so it colors them without telling whether they exist: ${Resources.describe(error)}`;
  }

  public static formatCompletionListUnread(error: unknown): string {
    return `The terminal's Completion list setting could not be read, so Tab opens the list: ${Resources.describe(error)}`;
  }

  public static formatDescribeFailed(error: unknown): string {
    return `The terminal could not look up the commands' descriptions, so the list shows none: ${Resources.describe(error)}`;
  }

  public static formatCompletionFailed(error: unknown): string {
    return `The terminal could not list completions, so it sent Tab to the shell: ${Resources.describe(error)}`;
  }

  public static formatTextStrengthUnread(error: unknown): string {
    return `The text strength could not be read, so terminals draw strong text: ${Resources.describe(error)}`;
  }

  public static formatRowHeightProbe(fontSize: number): string {
    return `position: absolute; visibility: hidden; font-size: ${fontSize}px; line-height: var(--nol-code-editor-line-height, var(--nol-line-code));`;
  }

  public static formatCompletionRefreshFailed(error: unknown): string {
    return `The terminal could not list completions again for a shorter word, so it closed the list: ${Resources.describe(error)}`;
  }

  public static formatFontSizeUnread(error: unknown): string {
    return `The terminal's Font size setting could not be read, so the terminal draws at its default ${Resources.defaultFontSize} pixels: ${Resources.describe(error)}`;
  }

  public static formatDefaultShellFailed(shellId: string, error: unknown): string {
    return `The Default shell ${shellId} could not open, so the terminal opens with the system default shell: ${Resources.describe(error)}`;
  }

  public static formatShellOpenFailed(shellId: string, error: unknown): string {
    return `A terminal could not open with the shell ${shellId}, so the shell menu lists the shells again: ${Resources.describe(error)}`;
  }

  public static formatOpenFailed(error: unknown): string {
    return `The terminal could not start: ${Resources.describe(error)}`;
  }

  public static formatWebglFailed(error: unknown): string {
    return `The terminal draws with the DOM renderer, since WebGL failed: ${Resources.describe(error)}`;
  }

  public static formatRequestFailed(method: string, error: unknown): string {
    return `${method} failed: ${Resources.describe(error)}`;
  }

  public static formatDrawFailed(error: unknown): string {
    return `The terminal's screen could not be drawn, so the pane shows it as lost: ${Resources.describe(error)}`;
  }

  public static formatFontFailed(error: unknown): string {
    return `The terminal's font did not load, so it measures the font it has: ${Resources.describe(error)}`;
  }

  public static formatLinkFailed(error: unknown): string {
    return `Opening the link failed: ${Resources.describe(error)}`;
  }

  public static formatCopyFailed(error: unknown): string {
    return `Copying the selection failed: ${Resources.describe(error)}`;
  }

  public static formatPagingFailed(error: unknown): string {
    return `Paging the terminal's stored lines failed: ${Resources.describe(error)}`;
  }

  public static formatDroppedLines(count: number): string {
    return count === 1 ? "1 older line was dropped" : `${count.toLocaleString("en-US")} older lines were dropped`;
  }

  public static formatSgr(parameters: readonly number[]): string {
    return `\u001b[${parameters.join(";")}m`;
  }

  public static formatFont(size: number, family: string): string {
    return `${size}px ${family}`;
  }

  public static formatBoldFont(size: number, family: string): string {
    return `bold ${size}px ${family}`;
  }

  public static formatPixels(size: number): string {
    return `${size}px`;
  }

  public static formatShownAt(row: number, column: number, written: number, columns: number): string {
    return `${row}:${column}:${written}:${columns}`;
  }

  public static formatSizeVariable(token: string): string {
    return `var(${token}, 0px)`;
  }

  public static formatSrgb(color: string): string {
    return `rgb(from ${color} r g b)`;
  }

  public static formatRgba(red: string | undefined, green: string | undefined, blue: string | undefined, alpha: number): string {
    return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
  }

  public static formatRecentRow(command: string, state: string | null): string {
    if (Object.isNull(state))
      return command === "" ? Resources.recentNoChanges : command;
    return command === "" ? state : `${command} — ${state}`;
  }

  public static isIncomplete(changeCount: number, reasons: readonly string[]): boolean {
    return reasons.some(t => Resources.incompleteReasons.includes(t) && (changeCount > 0 || !Resources.quietReasons.includes(t)));
  }

  public static formatCommandEnded(command: string, exitCode: number | null): string {
    const words: readonly string[] = command.trim().split(/\s+/u);
    // The Mac keeps notifications and shows them on the lock screen, so nothing that can hold a password goes there.
    const cut: number = words.findIndex(t => /^["'(]*-|=|:\/\/|:.*@/u.test(t));
    const line: string = words.slice(0, cut < 0 ? words.length : cut).join(" ");
    const isCut: boolean = cut >= 0 || line.length > Resources.closeRunningLength;
    const name: string = line === "" ? "A command" : `${line.slice(0, Resources.closeRunningLength)}${isCut ? "…" : ""}`;
    if (exitCode === Resources.interruptedExitCode)
      return `${name} was stopped`;
    return `${name} ${Object.isNull(exitCode) || Resources.stoppedExitCodes.includes(exitCode) ? "finished" : "failed"}`;
  }

  public static formatCommandTook(milliseconds: number, exitCode: number | null): string {
    const seconds: number = Math.round(milliseconds / 1_000);
    const minutes: number = Math.floor(seconds / 60);
    const hours: number = Math.floor(minutes / 60);
    const took: string = hours > 0 ? `${hours} h ${minutes % 60} min` : minutes > 0 ? `${minutes} min ${seconds % 60} s` : `${seconds} s`;
    return Object.isNull(exitCode) ? `It took ${took}` : `It took ${took}, exit code ${exitCode}`;
  }

  public static formatNoticeFailed(error: unknown): string {
    return `The notification of an ended command could not be shown: ${String(error)}`;
  }

  public static formatCloseRunning(command: string): string {
    const line: string = command.trim().replaceAll(/\s+/gu, " ");
    if (line === "")
      return "A command is still running in it and will be stopped.";
    return `${line.length > Resources.closeRunningLength ? `${line.slice(0, Resources.closeRunningLength)}…` : line} is still running and will be stopped.`;
  }

  public static formatFindState(index: number, count: number): string {
    if (count === 0)
      return Resources.findNoMatches;
    const total: string = count >= Resources.findLimit ? `${Resources.findLimit.toLocaleString("en-US")}+` : count.toLocaleString("en-US");
    return index < 0 ? total : `${(index + 1).toLocaleString("en-US")} of ${total}`;
  }

  public static formatFilesChanged(count: number, isIncomplete: boolean = false): string {
    if (isIncomplete && count === 0)
      return Resources.filesMayHaveChanged;
    const changed: string = count === 1 ? "1 file changed" : `${count.toLocaleString("en-US")} files changed`;
    return isIncomplete ? `${changed}, maybe more` : changed;
  }

  public static formatTooLargeNote(count: number, name: string): string {
    return count === 1 ? `${name} was too large to keep, so it's listed without its contents from before and after.`
      : `${count.toLocaleString("en-US")} files were too large to keep, so they're listed without their contents from before and after.`;
  }

  public static formatUnreadableNote(count: number, name: string): string {
    return count === 1 ? `${name} couldn't be read before the command because it was locked, in use or there was no room for its copy, so a change to it may be missing or shown wrongly.`
      : `${count.toLocaleString("en-US")} files couldn't be read before the command because they were locked, in use or there was no room for their copies, so changes to them may be missing or shown wrongly.`;
  }

  public static formatLinksNote(count: number, name: string): string {
    return count === 1 ? `${name}, a symbolic link, changed. Links aren't listed.` : `${count.toLocaleString("en-US")} symbolic links changed. Links aren't listed.`;
  }

  public static formatFilesUndone(count: number): string {
    return count === 1 ? "1 file changed, then undone" : `${count.toLocaleString("en-US")} files changed, then undone`;
  }

  public static formatUndoAsk(count: number, folder: string): string {
    return count === 1 ? `Undo the changes to 1 file in ${folder}?` : `Undo the changes to ${count.toLocaleString("en-US")} files in ${folder}?`;
  }

  public static formatCutLeft(count: number): string {
    return count === 1 ? "1 more file isn't listed." : `${count.toLocaleString("en-US")} more files aren't listed.`;
  }

  public static formatUndone(count: number): string {
    return count === 1 ? "Undid the changes to 1 file." : `Undid the changes to ${count.toLocaleString("en-US")} files.`;
  }

  public static formatUndoFailed(error: unknown): string {
    return `A command's changes could not be undone: ${Resources.describe(error)}`;
  }

  public static formatCutChanges(count: number): string {
    return count === 1 ? "1 more changed file isn't listed." : `${count.toLocaleString("en-US")} more changed files aren't listed.`;
  }

  public static formatChangesFailed(error: unknown): string {
    return `A command's changed files could not be read: ${Resources.describe(error)}`;
  }

  public static formatDiffHunkId(index: number): string {
    return `h${index}`;
  }

  private static describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
