/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** The window's layout, whose open documents a test answers when it wants. */
export class HeldLayout {
  private resolve: (documents: readonly string[] | null) => void = () => undefined;

  public readonly promise: Promise<readonly string[] | null> = new Promise<readonly string[] | null>(resolve => {
    this.resolve = resolve;
  });

  /** Answers, and ends once everything that waited for the answer ran, as far as it waits for nothing else. */
  public async answerAsync(documents: readonly string[] | null): Promise<void> {
    this.resolve(documents);
    await HeldLayout.settleAsync();
  }

  /** Ends once every answer that needs no timer or event has come: the browser runs a message only after all of them. */
  public static async settleAsync(): Promise<void> {
    const channel: MessageChannel = new MessageChannel();
    await new Promise<void>(resolve => {
      channel.port1.onmessage = () => resolve();
      channel.port2.postMessage(null);
    });
    channel.port1.close();
  }
}
