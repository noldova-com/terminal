/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { EscapeStripperState } from "../enums/escape-stripper-state.ts";
import { StrippedPiece } from "../models/stripped-piece.ts";
import { Resources } from "../resources.ts";
import type { DrawnPrompts } from "./drawn-prompts.ts";

export class EscapeStripper {
  private state: EscapeStripperState = EscapeStripperState.Ground;
  private hasCarriageReturn: boolean = false;
  /** Whether the cursor may have left the row's start since the carriage return. */
  private isPlacedSince: boolean = false;
  private parameters: string = String.empty;
  private isAlternate: boolean = false;
  private readonly drawings: DrawnPrompts | null;

  /** `drawings` hears of all that is drawn, in its order. */
  public constructor(drawings: DrawnPrompts | null = null) {
    this.drawings = drawings;
  }

  /** Forgets what the last program left unfinished. */
  public reset(): void {
    this.state = EscapeStripperState.Ground;
    this.hasCarriageReturn = false;
    this.isPlacedSince = false;
    this.parameters = String.empty;
    this.leaveAlternateScreen();
  }

  /** Takes the terminal to be on its normal screen until a program switches again. */
  public leaveAlternateScreen(): void {
    this.isAlternate = false;
    this.drawings?.show(false);
  }

  public strip(data: string): string {
    return this.stripPieces(data).map(t => t.text).join(String.empty);
  }

  /** The text cut wherever the terminal switches between its two screens; the last piece is on the screen it shows now. */
  public stripPieces(data: string): readonly StrippedPiece[] {
    const pieces: StrippedPiece[] = [];
    let text: string = String.empty;
    let lineStart: number = 0;
    let index: number = 0;
    while (index < data.length) {
      if (this.state === EscapeStripperState.Ground) {
        const end: number = EscapeStripper.findSpecial(data, index);
        if (end > index) {
          text += this.readReturn(data.charAt(index)) + data.slice(index, end);
          this.hasCarriageReturn = false;
          this.drawings?.current.print(data.slice(index, end));
          index = end;
          continue;
        }
        const silentEnd: number = EscapeStripper.findSilentEnd(data, index);
        if (silentEnd > index) {
          const silent: string = data.slice(index, silentEnd);
          this.drawings?.current.readControls(silent);
          if (silent.includes(Resources.carriageReturn)) {
            this.hasCarriageReturn = true;
            this.isPlacedSince = false;
          }
          text += Resources.placingControlPattern.test(silent) ? Resources.placementMark : String.empty;
          index = silentEnd;
          continue;
        }
      }
      const wasAlternate: boolean = this.isAlternate;
      const read: string = this.read(data.charAt(index), data.charCodeAt(index));
      text += read;
      if (read === Resources.lineFeed)
        lineStart = text.length;
      if (this.isAlternate !== wasAlternate) {
        pieces.push(new StrippedPiece(text, lineStart, wasAlternate));
        // The cursor goes back to where it was on the other screen.
        this.isPlacedSince = true;
        this.drawings?.show(this.isAlternate);
        text = String.empty;
        lineStart = 0;
      }
      index++;
    }
    return [...pieces, new StrippedPiece(text, lineStart, this.isAlternate)];
  }

  private read(character: string, code: number): string {
    if (this.state === EscapeStripperState.Ground)
      return this.readControl(code);
    // These end whatever sequence they come in, as they do in the terminal.
    if (code === Resources.escapeStripperEscape)
      this.state = EscapeStripperState.Escape;
    else if (Resources.escapeStripperCancels.includes(code))
      this.state = EscapeStripperState.Ground;
    else if (this.state === EscapeStripperState.String)
      this.state = code === Resources.escapeStripperBell ? EscapeStripperState.Ground : EscapeStripperState.String;
    else if (code >= Resources.escapeStripperFirstIntermediate)
      return this.readSequence(character, code);
    return String.empty;
  }

  private readSequence(character: string, code: number): string {
    if (this.state === EscapeStripperState.Control)
      return this.readControlSequence(character, code);
    if (this.state === EscapeStripperState.Escape) {
      this.state = EscapeStripper.afterEscape(character, code);
      this.parameters = String.empty;
      if (character === Resources.fullResetFinal)
        this.isAlternate = false;
      this.isPlacedSince ||= character === Resources.restoreCursorFinal;
      this.drawings?.current.readEscape(character);
      return Resources.placingEscapeFinals.includes(character) ? Resources.placementMark : String.empty;
    }
    if (code > Resources.escapeStripperLastIntermediate)
      this.state = EscapeStripperState.Ground;
    return String.empty;
  }

  private readControlSequence(character: string, code: number): string {
    if (code >= Resources.escapeStripperFirstControlSequenceFinal && code <= Resources.escapeStripperLastControlSequenceFinal) {
      this.state = EscapeStripperState.Ground;
      this.drawings?.current.readSequence(this.parameters, character);
      this.switchScreen(character);
      this.isPlacedSince ||= Resources.columnSequencePattern.test(this.parameters + character);
      return Resources.placingSequencePattern.test(this.parameters + character) ? Resources.placementMark : String.empty;
    }
    if (this.parameters.length <= Resources.maximumScreenSwitchLength)
      this.parameters += character;
    return String.empty;
  }

  // Parameters too long to keep never turn the alternate screen on, but may turn it off.
  private switchScreen(final: string): void {
    const isTooLong: boolean = this.parameters.length > Resources.maximumScreenSwitchLength;
    const isSwitch: boolean = Resources.screenSwitchPattern.test(this.parameters);
    if (final === Resources.setModeFinal && isSwitch && !isTooLong)
      this.isAlternate = true;
    else if (final === Resources.resetModeFinal && (isSwitch || isTooLong))
      this.isAlternate = false;
  }

  /** What a carriage return stands for once text follows it: a line end in the text, and a new row unless the cursor went on within the row before. */
  private readReturn(next: string): string {
    if (!this.hasCarriageReturn)
      return String.empty;
    return this.isPlacedSince || next === Resources.tabKey ? Resources.placedReturnMark : Resources.lineFeed;
  }

  private readControl(code: number): string {
    if (code === Resources.escapeSequenceTrackerControlSequenceIntroducer) {
      this.state = EscapeStripperState.Control;
      this.parameters = String.empty;
      return String.empty;
    }
    if (code === Resources.escapeStripperEscape) {
      this.state = EscapeStripperState.Escape;
      return String.empty;
    }
    this.hasCarriageReturn = false;
    this.drawings?.current.endLine();
    return Resources.lineFeed;
  }

  private static findSpecial(data: string, start: number): number {
    Resources.escapeStripperSpecial.lastIndex = start;
    return Resources.escapeStripperSpecial.exec(data)?.index ?? data.length;
  }

  private static findSilentEnd(data: string, start: number): number {
    Resources.escapeStripperSilent.lastIndex = start;
    return Resources.escapeStripperSilent.test(data) ? Resources.escapeStripperSilent.lastIndex : start;
  }

  private static afterEscape(character: string, code: number): EscapeStripperState {
    if (character === Resources.escapeStripperControlSequenceIntroducer)
      return EscapeStripperState.Control;
    if (character === Resources.escapeStripperOperatingSystemCommandIntroducer ||
      character === Resources.escapeStripperDeviceControlIntroducer ||
      character === Resources.escapeStripperStartOfStringIntroducer ||
      character === Resources.escapeStripperPrivacyMessageIntroducer ||
      character === Resources.escapeStripperApplicationCommandIntroducer)
      return EscapeStripperState.String;
    return code >= Resources.escapeStripperFirstIntermediate && code <= Resources.escapeStripperLastIntermediate ? EscapeStripperState.Intermediate : EscapeStripperState.Ground;
  }
}
