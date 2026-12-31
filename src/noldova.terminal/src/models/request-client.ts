/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ShellClients } from "@noldova/desktop.protocol";
import type { RequestContext } from "@noldova/desktop.runtime";

export class RequestClient {
  public readonly connection: number;
  public readonly window: number | null;
  public readonly isApp: boolean;
  public readonly page: number | null;
  /** The window's key, which stays the same over restarts. */
  public readonly windowKey: string | null;

  public constructor(connection: number, window: number | null, isApp: boolean, page: number | null = null, windowKey: string | null = null) {
    this.connection = connection;
    this.window = window;
    this.isApp = isApp;
    this.page = page;
    this.windowKey = windowKey;
  }

  public static fromContext(context: RequestContext): RequestClient {
    return new RequestClient(context.connection, context.window, context.client === ShellClients.mainProcess, context.page, context.windowKey);
  }
}
