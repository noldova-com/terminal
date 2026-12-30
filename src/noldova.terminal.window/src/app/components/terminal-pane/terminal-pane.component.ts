/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { LiveAnnouncer } from "@angular/cdk/a11y";
import type { DialogRef } from "@angular/cdk/dialog";
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  EnvironmentInjector,
  ErrorHandler,
  inject,
  Injector,
  input,
  output,
  signal,
  untracked,
  viewChild,
  ViewEncapsulation,
  type EffectRef,
  type InputSignal,
  type OutputEmitterRef,
  type Signal,
  type WritableSignal
} from "@angular/core";
import { KeepsCtrlKeysDirective, LinkPlace, WindowPartTokens, type ILinkOpenOptions, type IWindowPartContext } from "@noldova/desktop.window";
import type { JsonValue } from "@noldova/context.json";
import {
  Resources as ProtocolResources,
  TerminalCompleteParams,
  TerminalCompletion,
  TerminalCommandDescriptions,
  TerminalDescribeParams,
  TerminalFindCommandsParams,
  TerminalMissingCommands,
  TerminalNames,
  TerminalSize,
  type TerminalCommandRecorded
} from "@noldova/terminal.protocol";
import { ButtonComponent, ButtonVariant, ClipboardWriter, DialogService, LinkOpenEvent, type LinkGesture } from "@noldova/ui.components.angular";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type IBuffer } from "@xterm/xterm";

import { Resources } from "../../../resources.ts";
import type { ITerminalBroadcastInput } from "../../interfaces/i-terminal-broadcast-input.ts";
import { EndedPane } from "../../models/ended-pane.ts";
import type { TerminalAppearance } from "../../models/terminal-appearance.ts";
import { CommandBadges } from "../../services/command-badges.ts";
import { CommandChanges } from "../../services/command-changes.ts";
import { CommandList } from "../../services/command-list.ts";
import { CommandOutput } from "../../services/command-output.ts";
import { CommandUndo } from "../../services/command-undo.ts";
import type { CommandPlaces } from "../../services/command-places.ts";
import { CommandColoring } from "../../services/command-coloring.ts";
import { CommandSuggestion } from "../../services/command-suggestion.ts";
import { CompletionList } from "../../services/completion-list.ts";
import { DecorationList } from "../../services/decoration-list.ts";
import { KeyRouter } from "../../services/key-router.ts";
import { LocalAi } from "../../services/local-ai.ts";
import { LinkPolicy } from "../../services/link-policy.ts";
import type { IXtermCore } from "../../interfaces/i-xterm-core.ts";
import type { IPaneActions } from "../../interfaces/i-pane-actions.ts";
import { PaneActions } from "../../services/pane-actions.ts";
import { PaneFitter } from "../../services/pane-fitter.ts";
import { PaneInput } from "../../services/pane-input.ts";
import { PaneScrollbar } from "../../services/pane-scrollbar.ts";
import { PaneSink } from "../../services/pane-sink.ts";
import { PreparedTerminal } from "../../services/prepared-terminal.ts";
import { PasteFilter } from "../../services/paste-filter.ts";
import { PromptHelp } from "../../services/prompt-help.ts";
import { RecentCommands } from "../../services/recent-commands.ts";
import { RendererSwitch } from "../../services/renderer-switch.ts";
import { RowHeight } from "../../services/row-height.ts";
import { SessionSizing } from "../../services/session-sizing.ts";
import { SizedPane } from "../../services/sized-pane.ts";
import { TerminalBroadcast, type BroadcastState } from "../../services/terminal-broadcast.ts";
import { TerminalConnection } from "../../services/terminal-connection.ts";
import { TerminalFocus } from "../../services/terminal-focus.ts";
import { TerminalPager } from "../../services/terminal-pager.ts";
import { TerminalThemeReader } from "../../services/terminal-theme-reader.ts";
import { UrlLinkProvider } from "../../services/url-link-provider.ts";
import { TerminalFindComponent } from "../terminal-find/terminal-find.component.ts";
import { CommandChangesComponent } from "../command-changes/command-changes.component.ts";

type FoundCommand = { readonly commandId: number; readonly line: number };

@Component({
  selector: "nol-terminal-pane",
  templateUrl: "./terminal-pane.component.html",
  styleUrls: ["../../../../../../node_modules/@xterm/xterm/css/xterm.css", "./terminal-pane.component.css"],
  encapsulation: ViewEncapsulation.None,
  imports: [ButtonComponent, KeepsCtrlKeysDirective, TerminalFindComponent],
  host: { "[attr.title]": "linkTarget()", "[class.nol-terminal-pane-broadcast]": "isBroadcasting()",
    "[class.nol-terminal-pane-group-edge]": "hasGroupEdge()" }
})
export class TerminalPaneComponent {
  private readonly drawn: WritableSignal<number> = signal<number>(1);
  private readonly height: WritableSignal<number> = signal<number>(0);
  private isScreenInView: boolean = true;
  private readonly fullScreen: WritableSignal<boolean> = signal<boolean>(false);
  private readonly context: IWindowPartContext = inject(WindowPartTokens.context);
  private readonly shown: Signal<boolean> = inject(WindowPartTokens.shown);
  private readonly clipboard: ClipboardWriter = inject(ClipboardWriter);
  private readonly announcer: LiveAnnouncer = inject(LiveAnnouncer);
  private readonly dialogs: DialogService = inject(DialogService);
  private readonly errors: ErrorHandler = inject(ErrorHandler);
  private readonly report: (error: unknown) => void = this.errors.handleError.bind(this.errors);
  private readonly injector: Injector = inject(Injector);
  private readonly environmentInjector: EnvironmentInjector = inject(EnvironmentInjector);
  private readonly host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly screen: Signal<ElementRef<HTMLElement>> = viewChild.required<ElementRef<HTMLElement>>("screen");
  private readonly scrollbar: Signal<ElementRef<HTMLElement>> = viewChild.required<ElementRef<HTMLElement>>("scrollbar");
  private readonly isMac: boolean = navigator.platform.startsWith(Resources.macPlatformPrefix);
  private readonly keys: KeyRouter = new KeyRouter(this.isMac, navigator.platform.startsWith(Resources.windowsPlatformPrefix));
  private readonly cleanups: (() => void)[] = [];
  private isDestroyed: boolean = false;
  private isLookStale: boolean = false;
  private fontRestyles: number = 0;
  private background: string | undefined = undefined;
  private terminal: Terminal | undefined = undefined;
  private fontSize: number = Resources.defaultFontSize;
  private restyleTerminal: (() => void) | undefined = undefined;
  private isThin: boolean = false;
  private isSuggesting: boolean = true;
  private suggestion: CommandSuggestion | undefined = undefined;
  private isColoring: boolean = false;
  private coloring: CommandColoring | undefined = undefined;
  private isCompleting: boolean = true;
  private completions: CompletionList | undefined = undefined;
  private badges: CommandBadges | undefined = undefined;
  private isFocusWanted: boolean = false;
  private readonly findBar: Signal<TerminalFindComponent | undefined> = viewChild(TerminalFindComponent);
  private readonly actions: IPaneActions = { find: () => this.openFind(), findNext: t => this.findNext(t), clear: () => this.clear(),
    hasCommands: t => this.hasCommands(t), goToCommand: t => void this.goToCommandAsync(t).catch(this.report), copyOutput: t => void this.copyOutputAsync(t),
    isMenuAbove: () => this.isMenuAbove, sessionId: () => untracked(this.sessionId), goToAsync: (commandId, line) => this.goToAsync(commandId, line) };
  private isMenuAbove: boolean = false;
  private pager: TerminalPager | undefined = undefined;
  /** The drawing of a text that was there before the pane. */
  private drawing: Promise<void> | null = null;
  private isGoing: boolean = false;
  private saying: ReturnType<typeof setTimeout> | undefined = undefined;

  protected readonly isFinding: WritableSignal<boolean> = signal<boolean>(false);

  protected readonly said: WritableSignal<string | null> = signal<string | null>(null);

  protected readonly resources: typeof Resources = Resources;
  protected readonly buttonVariant: typeof ButtonVariant = ButtonVariant;
  protected readonly ended: WritableSignal<EndedPane | null> = signal<EndedPane | null>(null);
  protected readonly linkTarget: WritableSignal<string | null> = signal<string | null>(null);

  public readonly sessionId: InputSignal<string> = input.required<string>();

  protected readonly isBroadcasting: Signal<boolean> = computed(() => TerminalBroadcast.shared.picked().has(this.sessionId()));
  public readonly isRestartable: InputSignal<boolean> = input<boolean>(true);
  public readonly hasGroupEdge: InputSignal<boolean> = input<boolean>(false);
  public readonly fixedRows: InputSignal<number | null> = input<number | null>(null);
  public readonly isFocusedOnOpen: InputSignal<boolean> = input<boolean>(true);
  public readonly isDockMaximized: InputSignal<boolean> = input<boolean>(false);
  public readonly titleChanged: OutputEmitterRef<string> = output<string>();
  public readonly cwdChanged: OutputEmitterRef<string> = output<string>();
  public readonly restartRequested: OutputEmitterRef<TerminalSize> = output<TerminalSize>();
  public readonly hasEnded: Signal<boolean> = computed(() => !Object.isNull(this.ended()));
  public readonly drawnRows: Signal<number> = this.drawn.asReadonly();
  public readonly rowHeight: Signal<number> = this.height.asReadonly();
  public readonly isFullScreen: Signal<boolean> = this.fullScreen.asReadonly();

  public constructor() {
    afterNextRender(() => this.createAsync().catch(this.report));
    const destroyRef: DestroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => this.dispose());
    destroyRef.onDestroy(() => PaneActions.leave(this.actions));
    this.followSetting(destroyRef, Resources.fontSizeSetting, t => this.chooseFontSize(t), t => Resources.formatFontSizeUnread(t));
    this.followSetting(destroyRef, Resources.textStrengthSetting, t => this.chooseTextStrength(t), t => Resources.formatTextStrengthUnread(t));
    effect(() => {
      this.context.isWindowTranslucent();
      untracked(() => this.restyleTerminal?.());
    });
    this.followSetting(destroyRef, ProtocolResources.suggestionsSetting, t => this.chooseSuggesting(t), t => Resources.formatSuggestionsUnread(t));
    this.followSetting(destroyRef, Resources.commandColorsSetting, t => this.chooseColoring(t), t => Resources.formatCommandColorsUnread(t));
    this.followSetting(destroyRef, Resources.windowCommandsSetting, t => this.chooseWindowCommands(t), t => Resources.formatWindowCommandsUnread(t));
    this.followSetting(destroyRef, Resources.completionListSetting, t => this.chooseCompleting(t), t => Resources.formatCompletionListUnread(t));
    effect(() => {
      this.context.isWindowTranslucent();
      untracked(() => this.restyleTerminal?.());
    });
  }

  public get size(): TerminalSize | null {
    return Object.isUndefined(this.terminal) ? null : new TerminalSize(this.terminal.cols, this.terminal.rows);
  }

  public focus(): void {
    if (untracked(this.shown))
      this.terminal?.focus();
  }

  public focusWhenShown(): void {
    if (!Object.isUndefined(this.terminal) && untracked(this.shown))
      this.terminal.focus();
    else
      this.isFocusWanted = true;
  }

  public heightFor(rows: number): number {
    const screen: HTMLElement = this.screen().nativeElement;
    const style: CSSStyleDeclaration = getComputedStyle(screen);
    return this.host.clientHeight - screen.clientHeight + Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom) +
      rows * untracked(this.height);
  }

  private async createAsync(): Promise<void> {
    const appearance: TerminalAppearance = this.readAppearance();
    const isAsked: boolean = untracked(this.isFocusedOnOpen) && !TerminalFocus.takeUnasked(untracked(this.sessionId));
    const focused: Element | null = document.activeElement;
    // Waiting for a font that is there already would cost the pane its first frame.
    if (!this.hasFont(appearance))
      await this.loadFontAsync(appearance);
    if (this.isDestroyed)
      return;

    const motion: MediaQueryList = matchMedia(Resources.reducedMotionQuery);
    const terminal: Terminal = new Terminal({
      fontFamily: appearance.fontFamily,
      fontSize: appearance.fontSize,
      fontWeight: this.fontWeight,
      theme: appearance.theme,
      allowTransparency: this.isTranslucent,
      overviewRuler: { width: appearance.scrollbarSize },
      lineHeight: Resources.lineHeight,
      minimumContrastRatio: Resources.minimumContrastRatio,
      scrollback: Resources.scrollback,
      cursorBlink: !motion.matches,
      reflowCursorLine: true,
      allowProposedApi: true,
      linkHandler: {
        activate: (event, url) => this.openLink(event, url),
        hover: (_event, url) => this.linkTarget.set(url),
        leave: () => this.linkTarget.set(null),
        allowNonHttpProtocols: true
      }
    });
    DecorationList.mend(terminal);
    const fit: FitAddon = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(this.screen().nativeElement);
    this.terminal = terminal;
    PaneActions.add(this.actions);
    for (const query of Resources.answeredQueries)
      terminal.parser.registerCsiHandler(query, () => true);
    terminal.parser.registerDcsHandler(Resources.answeredSettingQuery, () => true);
    terminal.registerLinkProvider(new UrlLinkProvider(terminal, (event, url) => this.openLink(event, url), t => this.linkTarget.set(t)));
    const suggestion: CommandSuggestion = new CommandSuggestion(terminal);
    suggestion.enable(this.isSuggesting);
    this.suggestion = suggestion;
    const coloring: CommandColoring = new CommandColoring(terminal, t => this.context.log(t));
    coloring.enable(this.isColoring);
    this.coloring = coloring;
    let isTyping: boolean = false;
    const typeAsPerson = (act: () => void): void => {
      isTyping = true;
      try {
        act();
      }
      finally {
        isTyping = false;
      }
    };
    const completions: CompletionList = new CompletionList(terminal, this.screen().nativeElement, suggestion, t => this.context.log(t),
      this.environmentInjector, t => typeAsPerson(() => terminal.input(t)));
    completions.enable(this.isCompleting);
    this.completions = completions;
    const enter = (data: string, isShared: boolean): void => {
      TerminalBroadcast.shared.enter(sessionId, () => pager.type(data), isShared
        ? t => pager.typeSharedAsync(data, t) : null);
    };
    const type = (data: string): void => {
      enter(data, true);
    };
    const help: PromptHelp = new PromptHelp(this.context, terminal, this.screen().nativeElement, suggestion, completions, type, () => sessionId);
    let personEvent: Event | null = null;
    let composed: string | null = null;
    const isByPerson = (data: string): boolean => isTyping || (personEvent?.eventPhase ?? Event.NONE) !== Event.NONE || data === composed;
    terminal.attachCustomKeyEventHandler(t => {
      personEvent = t;
      return !help.take(t) && this.routeKey(terminal, t, suggestion, completions, type);
    });
    const typed = (event: Event): void => {
      personEvent = event;
    };
    const composedText = (event: CompositionEvent): void => {
      composed = event.data;
    };
    this.host.addEventListener(Resources.inputEvent, typed, { capture: true });
    this.host.addEventListener(Resources.compositionEndEvent, composedText, { capture: true });
    const renderer: RendererSwitch = new RendererSwitch(terminal, t => this.context.log(t));
    const scrollbar: PaneScrollbar = new PaneScrollbar(terminal, this.scrollbar().nativeElement);

    let sessionId: string = untracked(this.sessionId);
    const sized: SizedPane = new SizedPane(this.host, this.shown, () => fitter);
    const fitter: PaneFitter = new PaneFitter(terminal, fit, size => {
      SessionSizing.resized(sessionId, sized, size);
      this.resize(pager.connection, size);
    }, () => SessionSizing.isSizing(sessionId, sized), () => untracked(this.fixedRows), () => untracked(this.shown),
      Resources.changesMarkReservedColumns);
    new RowHeight(terminal, () => fitter.request()).fit();
    const drawnScreens: NodeListOf<Element> = this.host.querySelectorAll(Resources.xtermScreenSelector);
    terminal.onRender(() => this.measure(terminal, drawnScreens));
    terminal.onWriteParsed(() => {
      this.measure(terminal, drawnScreens);
      if (untracked(this.isBroadcasting))
        TerminalBroadcast.shared.look();
    });
    const paneInput: PaneInput = new PaneInput(suggestion, coloring, help);
    const broadcastInput: ITerminalBroadcastInput = {
      enterLineAsync: async (text, end, until) => {
        const answer = await this.context.requestAsync(Resources.enterLineMethod, { sessionId, text, end, until }) as { readonly isEntered: boolean };
        return answer.isEntered;
      }
    };
    TerminalBroadcast.shared.connect(async t => {
      const answer = await this.context.requestAsync("terminal.inputStates", { sessionIds: t }) as { readonly states: readonly BroadcastState[] };
      return answer.states;
    });
    let unjoin: (() => void) | null = TerminalBroadcast.shared.join(sessionId, broadcastInput);
    const joinBroadcast = (isJoined: boolean): void => {
      if (isJoined === !Object.isNull(unjoin))
        return;
      unjoin?.();
      unjoin = isJoined ? TerminalBroadcast.shared.join(sessionId, broadcastInput) : null;
    };
    let pager: TerminalPager = this.connect(terminal, fitter, sessionId, paneInput, coloring, completions, joinBroadcast);
    let leave: () => void = SessionSizing.join(sessionId, sized);
    const claim = (): void => {
      PaneActions.use(this.actions);
      SessionSizing.claim(sessionId, sized);
    };
    this.host.addEventListener(Resources.focusInEvent, claim);
    terminal.onData(t => {
      if (pager.takePasted(t))
        return;
      if (Resources.colorReport.test(t) && !SessionSizing.isSizing(sessionId, sized))
        return;
      const isPerson: boolean = isByPerson(t);
      if (isPerson) {
        composed = null;
        if (!Object.isNull(pager.places.currentId))
          pager.places.choose(null, false);
      }
      enter(t, isPerson);
    });
    terminal.onBinary(t => pager.type(t));
    terminal.onScroll(t => pager.scroll(t));

    const paste = (event: ClipboardEvent): void => this.paste(pager, event, sessionId);
    this.host.addEventListener(Resources.pasteEvent, paste, { capture: true });
    const removeSelection: () => void = this.context.registerSelectionSource(this.host,
      { hasSelection: () => terminal.hasSelection(), readSelection: () => terminal.getSelection() });
    const resizes: ResizeObserver = new ResizeObserver(() => {
      scrollbar.sync();
      this.measure(terminal, drawnScreens);
      this.refit(terminal, fitter);
    });
    resizes.observe(this.screen().nativeElement);
    const views: IntersectionObserver = new IntersectionObserver(t => {
      for (const entry of t)
        this.isScreenInView = entry.isIntersecting;
    });
    for (const screen of drawnScreens)
      views.observe(screen);
    const themes: MutationObserver = new MutationObserver(() => this.restyle(terminal, fitter));
    this.restyleTerminal = () => this.restyle(terminal, fitter);
    themes.observe(document.documentElement, { attributeFilter: [...Resources.themeObservedAttributes] });
    this.restyle(terminal, fitter);
    const blink = (): void => {
      terminal.options.cursorBlink = !motion.matches;
    };
    motion.addEventListener(Resources.changeEvent, blink);
    const contrast: MediaQueryList = matchMedia(Resources.forcedColorsQuery);
    const palette: MediaQueryList = matchMedia(Resources.darkPaletteQuery);
    const recolor = (): void => this.restyle(terminal, fitter);
    contrast.addEventListener(Resources.changeEvent, recolor);
    palette.addEventListener(Resources.changeEvent, recolor);
    this.cleanups.push(
      () => pager.close(),
      () => clearTimeout(this.saying),
      () => leave(),
      () => unjoin?.(),
      () => this.host.removeEventListener(Resources.inputEvent, typed, { capture: true }),
      () => this.host.removeEventListener(Resources.compositionEndEvent, composedText, { capture: true }),
      () => this.host.removeEventListener(Resources.focusInEvent, claim),
      () => fitter.dispose(),
      () => renderer.hide(),
      () => resizes.disconnect(),
      () => views.disconnect(),
      () => themes.disconnect(),
      () => motion.removeEventListener(Resources.changeEvent, blink),
      () => contrast.removeEventListener(Resources.changeEvent, recolor),
      () => palette.removeEventListener(Resources.changeEvent, recolor),
      () => this.host.removeEventListener(Resources.pasteEvent, paste, { capture: true }),
      removeSelection,
      () => suggestion.dispose(),
      () => coloring.dispose(),
      () => completions.dispose(),
      () => help.dispose(),
      () => this.badges?.clear(),
      () => scrollbar.dispose(),
      () => {
        this.terminal = undefined;
        this.restyleTerminal = undefined;
        this.suggestion = undefined;
        this.coloring = undefined;
        this.completions = undefined;
        this.badges = undefined;
        this.pager = undefined;
      },
      () => terminal.dispose());

    effect(() => {
      const next: string = this.sessionId();
      if (next === sessionId)
        return;
      sessionId = next;
      untracked(() => {
        pager.close();
        leave();
        pager = this.connect(terminal, fitter, next, paneInput, coloring, completions, joinBroadcast);
        leave = SessionSizing.join(next, sized);
        unjoin?.();
        unjoin = TerminalBroadcast.shared.join(next, broadcastInput);
      });
    }, { injector: this.injector });
    effect(() => {
      const isThere: boolean = LocalAi.state()?.isThere === true;
      untracked(() => help.enable(isThere));
    }, { injector: this.injector });
    effect(() => {
      this.fixedRows();
      untracked(() => fitter.request());
    }, { injector: this.injector });
    // The effect below runs only at the next frame.
    if (untracked(this.shown)) {
      renderer.show();
      fitter.fitNow();
      if (!Object.isNull(this.drawing))
        void this.drawAtOnceAsync(terminal, fitter, this.drawing).catch(this.report);
    }
    // A hidden page gets no change detection, so an effect of this component would learn that the pane is hidden only once it shows again.
    const showing: EffectRef = effect(() => {
      const isShown: boolean = this.shown();
      untracked(() => {
        SessionSizing.update(sessionId);
        if (isShown) {
          renderer.show();
          this.refit(terminal, fitter);
          if (this.isFocusWanted)
            afterNextRender(() => this.takeFocus(terminal), { injector: this.injector });
        }
        else {
          completions.close();
          renderer.leave();
        }
        pager.connection.setVisible(isShown);
      });
    }, { injector: this.environmentInjector });
    this.cleanups.unshift(() => showing.destroy());
    if (untracked(this.shown) && (this.isFocusWanted || isAsked && (document.activeElement === focused || document.activeElement === document.body)))
      this.takeFocus(terminal);
  }

  private followSetting(destroyRef: DestroyRef, name: string, choose: (value: JsonValue) => void, unread: (error: unknown) => string): void {
    let isChanged: boolean = false;
    destroyRef.onDestroy(this.context.onSettingChanged(name, value => {
      isChanged = true;
      choose(value);
    }));
    const known: JsonValue | undefined = this.context.readSetting(name);
    if (!Object.isUndefined(known)) {
      choose(known);
      return;
    }
    this.context.readSettingAsync(name).then(
      t => {
        if (!isChanged)
          choose(t.value);
      },
      (error: unknown) => this.context.log(unread(error)));
  }

  protected closeFind(): void {
    this.isFinding.set(false);
    this.terminal?.focus();
  }

  private openFind(): void {
    this.isFinding.set(true);
    afterNextRender(() => {
      if (!Object.isUndefined(this.terminal))
        this.findBar()?.open(this.terminal);
    }, { injector: this.injector });
  }

  private findNext(isBackward: boolean): void {
    const bar: TerminalFindComponent | undefined = this.findBar();
    if (Object.isUndefined(bar))
      this.openFind();
    else
      bar.find(isBackward);
  }

  private clear(): void {
    const sessionId: string = untracked(this.sessionId);
    CommandList.current?.clear(sessionId);
    this.context.requestAsync("terminal.clearText", { sessionId }).then(() => this.pager?.redraw(), (error: unknown) => this.context.log(`The terminal's kept text couldn't be cleared: ${error}`));
  }

  /** Marks a command and brings it into view. False while the pane still loads its lines. */
  private async goToAsync(commandId: number, line: number): Promise<boolean> {
    const pager: TerminalPager | undefined = this.pager;
    if (pager?.isReady !== true)
      return false;
    if (!pager.places.has(commandId))
      await pager.showAsync(line);
    if (pager.places.has(commandId)) {
      pager.places.choose(commandId, true);
      await this.announcer.announce(pager.places.textOf(commandId));
    }
    return true;
  }

  private takeFocus(terminal: Terminal): void {
    this.isFocusWanted = false;
    terminal.focus();
  }

  private hasFont(appearance: TerminalAppearance): boolean {
    try {
      return document.fonts.check(Resources.formatFont(appearance.fontSize, appearance.fontFamily)) && document.fonts.check(Resources.formatBoldFont(appearance.fontSize, appearance.fontFamily));
    }
    catch {
      return false;
    }
  }

  private async loadFontAsync(appearance: TerminalAppearance): Promise<void> {
    try {
      await Promise.all([document.fonts.load(Resources.formatFont(appearance.fontSize, appearance.fontFamily)),
        document.fonts.load(Resources.formatBoldFont(appearance.fontSize, appearance.fontFamily))]);
    }
    catch (error) {
      this.context.log(Resources.formatFontFailed(error));
    }
  }

  private connect(terminal: Terminal, fitter: PaneFitter, sessionId: string, paneInput: PaneInput, coloring: CommandColoring,
    completions: CompletionList, joinBroadcast: (isJoined: boolean) => void): TerminalPager {
    paneInput.end();
    fitter.releaseAll();
    coloring.setFinder(async names => TerminalMissingCommands.fromJson(
      await this.context.requestAsync(TerminalNames.findCommandsMethod, new TerminalFindCommandsParams(sessionId, names).toJson())).names);
    completions.setCompleter(async (line, cursor, asksShell) => TerminalCompletion.fromJson(
      await this.context.requestAsync(TerminalNames.completeMethod, new TerminalCompleteParams(sessionId, line, cursor, asksShell).toJson())));
    completions.setDescriber(async names => TerminalCommandDescriptions.fromJson(
      await this.context.requestAsync(TerminalNames.describeMethod, new TerminalDescribeParams(sessionId, names).toJson())));
    this.badges?.clear();
    const badges: CommandBadges = new CommandBadges(terminal, t => this.showChanges(t),
      recorded => this.cleanups.push(RecentCommands.add(recorded, (t, focusesUndo) => this.showChanges(t, focusesUndo))));
    this.badges = badges;
    const sink: PaneSink = new PaneSink(terminal, paneInput, badges, () => pager, this.titleChanged, this.cwdChanged, t => this.end(terminal, t, joinBroadcast),
      () => this.run(terminal, connection, joinBroadcast), () => fitter.hold());
    const prepared: PreparedTerminal | null = PreparedTerminal.take(sessionId);
    const connection: TerminalConnection = prepared?.connection ?? new TerminalConnection(this.context, sessionId, crypto.randomUUID(), sink);
    const pager: TerminalPager = new TerminalPager(terminal, connection, size => this.reset(terminal, fitter, size),
      this.context.log.bind(this.context), Resources.storedPages, coloring);
    this.pager = pager;
    this.ended.set(null);
    this.drawing = null;
    if (Object.isNull(prepared))
      connection.openAsync().catch(this.report);
    else {
      const isReady: boolean = prepared.isReady;
      const drawing: Promise<void> = prepared.giveToAsync(sink);
      drawing.catch(this.report);
      this.drawing = isReady ? drawing : null;
    }
    connection.setVisible(untracked(this.shown));
    return pager;
  }

  /** Draws a text that is already there before the frame is painted: xterm reads what is written in a later task, and draws it in a later frame. */
  private async drawAtOnceAsync(terminal: Terminal, fitter: PaneFitter, drawing: Promise<void>): Promise<void> {
    const { _writeBuffer: writes }: IXtermCore = (terminal as unknown as { readonly _core: IXtermCore })._core;
    let isDrawing: boolean = true;
    const drawn = (): void => {
      isDrawing = false;
    };
    drawing.then(drawn, drawn);
    for (let turn: number = 0; (isDrawing || fitter.isHeld) && turn < Resources.firstDrawTurns; turn++) {
      writes._innerWrite();
      await Promise.resolve();
    }
    if (this.isDestroyed)
      return;
    writes._innerWrite();
    fitter.fitNow();
    RendererSwitch.drawNow(terminal);
  }

  private showChanges(recorded: TerminalCommandRecorded, focusesUndo: boolean = false): void {
    const dialog: DialogRef<unknown, CommandChangesComponent> = this.dialogs.open(CommandChangesComponent, Resources.changesInitialFocus);
    const changes: CommandChangesComponent | null = dialog.componentInstance;
    let isOpen: boolean = true;
    dialog.closed.subscribe(() => {
      isOpen = false;
    });
    changes?.dismissed.subscribe(() => dialog.close());
    changes?.changeCount.set(recorded.changeCount);
    changes?.focusesUndo.set(focusesUndo);
    changes?.isUnknown.set(recorded.reasons.some(t => Resources.unknownChangesReasons.includes(t)));
    changes?.undo.subscribe(() => this.undoChanges(recorded, changes));
    CommandChanges.loadAsync((method, parameters) => this.context.requestAsync(method, parameters), recorded, (files, cutChanges, folder, notes) => {
      changes?.files.set(files);
      changes?.cutChanges.set(cutChanges);
      changes?.folder.set(folder);
      changes?.notes.set(notes);
      changes?.canUndo.set(recorded.isUndoable && changes.outcome()?.isUndone !== true);
      changes?.isLoaded.set(true);
    }, () => isOpen).catch((error: unknown) => this.context.log(Resources.formatChangesFailed(error)));
  }

  private undoChanges(recorded: TerminalCommandRecorded, changes: CommandChangesComponent): void {
    changes.isUndoing.set(true);
    CommandUndo.undoAsync((method, parameters) => this.context.requestAsync(method, parameters), recorded, changes.folder()).then(outcome => {
      changes.outcome.set(outcome);
      changes.canUndo.set(!outcome.isUndone);
    }, (error: unknown) => this.context.log(Resources.formatUndoFailed(error))).finally(() => changes.isUndoing.set(false));
  }

  private reset(terminal: Terminal, fitter: PaneFitter, size: TerminalSize): void {
    terminal.reset();
    terminal.options.disableStdin = false;
    terminal.resize(size.columns, size.rows);
    this.ended.set(null);
    fitter.requestReport();
  }

  private end(terminal: Terminal, text: string, joinBroadcast: (isJoined: boolean) => void): void {
    terminal.options.disableStdin = true;
    joinBroadcast(false);
    this.ended.set(new EndedPane(text, terminal));
    this.announcer.announce(text).catch(this.report);
  }

  private run(terminal: Terminal, connection: TerminalConnection, joinBroadcast: (isJoined: boolean) => void): void {
    terminal.options.disableStdin = false;
    joinBroadcast(true);
    this.keepFocusInPane(terminal);
    this.ended.set(null);
    connection.resize(new TerminalSize(terminal.cols, terminal.rows));
  }

  private keepFocusInPane(terminal: Terminal): void {
    const active: Element | null = document.activeElement;
    if (this.host.contains(active) && !this.screen().nativeElement.contains(active))
      terminal.focus();
  }

  private measure(terminal: Terminal, drawnScreens: NodeListOf<Element>): void {
    const buffer: IBuffer = terminal.buffer.active;
    const isFullScreen: boolean = buffer.type === Resources.alternateBuffer;
    this.fullScreen.set(isFullScreen);
    this.drawn.set(isFullScreen ? terminal.rows : Math.min(terminal.rows, buffer.baseY + buffer.cursorY + 1));
    for (const screen of drawnScreens) {
      const height: number = screen.getBoundingClientRect().height / terminal.rows;
      if (height > 0 && this.isScreenInView)
        this.height.set(height);
    }
  }

  private resize(connection: TerminalConnection, size: TerminalSize): void {
    if (Object.isNull(this.ended()))
      connection.resize(size);
  }

  private restyle(terminal: Terminal, fitter: PaneFitter): void {
    this.isLookStale = !this.host.isConnected;
    if (this.isLookStale)
      return;
    const appearance: TerminalAppearance = this.readAppearance();
    this.background = TerminalThemeReader.readBackground(this.host, this.isTranslucent);
    terminal.options.allowTransparency = this.isTranslucent;
    terminal.options.theme = appearance.theme;
    terminal.options.overviewRuler = { width: appearance.scrollbarSize };
    this.coloring?.setColors(TerminalThemeReader.readCommandColors(this.host));
    fitter.request();
    if (terminal.options.fontFamily === appearance.fontFamily && terminal.options.fontSize === appearance.fontSize)
      return;
    const restyle: number = ++this.fontRestyles;
    void this.loadFontAsync(appearance).then(() => {
      if (restyle !== this.fontRestyles || this.isDestroyed || this.terminal !== terminal)
        return;
      terminal.options.fontFamily = appearance.fontFamily;
      terminal.options.fontSize = appearance.fontSize;
      fitter.request();
    });
  }

  private readAppearance(): TerminalAppearance {
    return TerminalThemeReader.read(this.host, this.fontSize, this.isTranslucent);
  }

  private get isTranslucent(): boolean {
    return untracked(() => this.context.isWindowTranslucent());
  }

  private chooseSuggesting(value: JsonValue): void {
    this.isSuggesting = value !== false;
    this.suggestion?.enable(this.isSuggesting);
  }

  private chooseWindowCommands(value: JsonValue): void {
    this.keys.leaveToWindow(Array.isArray(value) ? value.flatMap(t => Object.isString(t) ? [t] : []) : []);
  }

  private chooseColoring(value: JsonValue): void {
    this.isColoring = value === true;
    this.coloring?.enable(this.isColoring);
  }

  private chooseCompleting(value: JsonValue): void {
    this.isCompleting = value !== false;
    this.completions?.enable(this.isCompleting);
  }

  /** xterm keeps drawn letters as pictures for as long as the font is the same. "normal" and 400 are one weight under two names, so each strength gets its own pictures. */
  private get fontWeight(): "normal" | number {
    return this.isThin ? Resources.thinFontWeight : Resources.strongFontWeight;
  }

  private chooseTextStrength(value: JsonValue): void {
    this.isThin = value === Resources.thinTextStrength;
    this.host.classList.toggle(Resources.thinTextClass, this.isThin);
    if (!Object.isUndefined(this.terminal))
      this.terminal.options.fontWeight = this.fontWeight;
  }

  private chooseFontSize(value: JsonValue): void {
    this.fontSize = Object.isNumber(value) ? value : Resources.defaultFontSize;
    this.restyleTerminal?.();
  }

  private refit(terminal: Terminal, fitter: PaneFitter): void {
    if (this.isLookStale || (this.host.isConnected && TerminalThemeReader.readBackground(this.host, this.isTranslucent) !== this.background))
      this.restyle(terminal, fitter);
    else
      fitter.request();
  }

  private routeKey(terminal: Terminal, event: KeyboardEvent, suggestion: CommandSuggestion, completions: CompletionList,
    type: (text: string) => void): boolean {
    if (completions.take(event))
      return false;
    if (this.keys.isNewestBadge(event) && this.badges?.focusNewest() === true) {
      event.preventDefault();
      return false;
    }
    const newest: TerminalCommandRecorded | null | undefined = this.keys.isUndo(event, suggestion.readLine() === "") ? this.badges?.newest() : null;
    if (!Object.isNullOrUndefined(newest)) {
      event.preventDefault();
      this.showChanges(newest, true);
      return false;
    }
    const rest: string | null = suggestion.take(event);
    if (!Object.isNull(rest)) {
      event.preventDefault();
      type(rest);
      return false;
    }
    const hasSelection: boolean = terminal.hasSelection();
    if (event.type !== Resources.keyDownEvent || !this.keys.isCopy(event, hasSelection))
      return this.keys.isForShell(event, hasSelection, this.context.findWindowCommand(event),
        untracked(this.isDockMaximized) && terminal.buffer.active.type !== Resources.alternateBuffer);
    event.preventDefault();
    if (hasSelection)
      void this.copyAsync(terminal.getSelection());
    return false;
  }

  /** The keys belong to a text field that has the focus. */
  private hasCommands(isForKeys: boolean): boolean {
    const active: Element | null = document.activeElement;
    return this.pager?.places.hasMarks === true && this.terminal?.buffer.active.type !== Resources.alternateBuffer &&
      (!isForKeys || this.screen().nativeElement.contains(active) || !(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement));
  }

  private async goToCommandAsync(isUp: boolean): Promise<void> {
    const pager: TerminalPager | undefined = this.pager;
    if (Object.isUndefined(pager) || this.isGoing)
      return;
    this.isGoing = true;
    try {
      let command: number | null = pager.places.next(isUp);
      if (Object.isNull(command)) {
        const found: FoundCommand | null = await this.findCommandAsync(pager, isUp, pager.places.currentId);
        if (!Object.isNull(found))
          await pager.showAsync(found.line);
        command = found?.commandId ?? null;
      }
      if (!Object.isNull(command)) {
        pager.places.choose(command, true);
        // Not waited for: it takes a moment, in which the next press of the key would do nothing.
        this.announcer.announce(pager.places.textOf(command)).catch(this.report);
      }
      else if (!isUp) {
        pager.places.choose(null, false);
        this.terminal?.scrollToBottom();
      }
    }
    finally {
      this.isGoing = false;
    }
  }

  /** The next command above or below, also when its lines aren't in this pane now. */
  private async findCommandAsync(pager: TerminalPager, isUp: boolean, from: number | null): Promise<FoundCommand | null> {
    return await this.context.requestAsync(Resources.findCommandMethod,
      { sessionId: untracked(this.sessionId), isUp, commandId: from ?? pager.places.edgeId(isUp), line: pager.edgeLine(isUp) }) as unknown as FoundCommand | null;
  }

  /** The window's menu for fields opens after this, with a row for the command under the pointer. */
  protected chooseCommandAt(event: MouseEvent): void {
    const cells: DOMRect | undefined = this.host.querySelector(Resources.xtermScreenSelector)?.getBoundingClientRect();
    const places: CommandPlaces | undefined = this.pager?.places;
    if (Object.isUndefined(this.terminal) || Object.isUndefined(places) || Object.isUndefined(cells))
      return;
    const command: number | null = places.at(Math.floor((event.clientY - cells.top) / (cells.height / this.terminal.rows)));
    this.isMenuAbove = Object.isNull(command);
    places.choose(command, false);
  }

  /** The output of the command the person is at, else of the last one that ended. */
  private async copyOutputAsync(isAbove: boolean): Promise<void> {
    const pager: TerminalPager | undefined = this.pager;
    if (Object.isUndefined(pager))
      return;
    try {
      const id: number | null = (isAbove ? null : pager.places.currentId ?? pager.places.newestId) ?? (await this.findCommandAsync(pager, true, null))?.commandId ?? null;
      this.say(Object.isNull(id) ? Resources.noCommand : await CommandOutput.copyAsync(this.context, this.clipboard, untracked(this.sessionId), id));
    }
    catch (error) {
      this.context.log(Resources.formatCopyFailed(error));
      this.say(Resources.copyFailed);
    }
  }

  private say(text: string): void {
    if (this.isDestroyed)
      return;
    this.said.set(text);
    clearTimeout(this.saying);
    this.saying = setTimeout(() => this.said.set(null), Resources.sayMilliseconds);
  }

  private async copyAsync(text: string): Promise<void> {
    try {
      if (!await this.clipboard.writeTextAsync(text))
        this.context.log(Resources.formatCopyFailed(Resources.copyRefused));
    }
    catch (error) {
      this.context.log(Resources.formatCopyFailed(error));
    }
  }

  private paste(pager: TerminalPager, event: ClipboardEvent, sessionId: string): void {
    event.preventDefault();
    event.stopPropagation();
    const text: string = PasteFilter.clean(event.clipboardData?.getData(Resources.plainTextType) ?? String.empty);
    if (text === String.empty)
      return;
    TerminalBroadcast.shared.enter(sessionId, () => pager.paste(text),
      t => pager.pasteSharedAsync(text, t));
  }

  private openLink(event: MouseEvent, url: string): void {
    if (!LinkPolicy.isOpening(event, this.isMac) || !LinkPolicy.isAllowed(url))
      return;
    const gesture: LinkGesture = new LinkOpenEvent(url, event).gesture;
    const place: LinkPlace = this.context.readSetting(Resources.linkClickSetting) === LinkPlace.InApp ? LinkPlace.InApp : LinkPlace.System;
    const options: ILinkOpenOptions = { gesture, place };
    this.context.openLinkAsync(url, options).then(undefined, (error: unknown) => this.context.log(Resources.formatLinkFailed(error)));
  }

  private dispose(): void {
    this.isDestroyed = true;
    for (const cleanup of this.cleanups.splice(0))
      cleanup();
  }
}
