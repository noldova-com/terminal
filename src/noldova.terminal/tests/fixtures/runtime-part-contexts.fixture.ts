/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { FakeRuntimePartContext } from "./fake-runtime-part-context.fixture.ts";

export class RuntimePartContexts {
  private readonly contexts: FakeRuntimePartContext[] = [];

  public create(): FakeRuntimePartContext {
    const context: FakeRuntimePartContext = new FakeRuntimePartContext();
    this.contexts.push(context);
    return context;
  }

  public async endAsync(): Promise<void> {
    await Promise.all(this.contexts.splice(0).map(t => t.endAsync()));
  }
}
