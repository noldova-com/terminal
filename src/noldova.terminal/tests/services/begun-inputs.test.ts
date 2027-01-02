/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { describe, it } from "vitest";

import type { HostedTerminal } from "../../src/models/hosted-terminal.ts";
import { RequestClient } from "../../src/models/request-client.ts";
import { BegunInputs } from "../../src/services/begun-inputs.ts";
import { ShellInput } from "../../src/services/shell-input.ts";

describe("BegunInputs", () => {
  const terminal: HostedTerminal = { session: { inputPeriod: 1 } } as HostedTerminal;
  const begin = (): ShellInput => new ShellInput(terminal);

  for (const [name, connection, window, left] of [
    ["a closed window's", 1, 1, ["b", "ab", "ab"]],
    ["all windows' of a closed connection", 1, null, ["b", "b", "ab"]]
  ] as const)
    it(`forgets ${name} begun inputs and keeps the others'`, () => {
      const inputs: BegunInputs = new BegunInputs();
      const clients: readonly RequestClient[] = [new RequestClient(1, 1, true), new RequestClient(1, 2, true), new RequestClient(2, 1, true)];
      for (const client of clients)
        assert.equal(inputs.take("s1", client, "a", true, begin), null);

      inputs.forget(connection, window);

      const ended: readonly (string | null | undefined)[] = clients.map(t => inputs.take("s1", t, "b", false, begin)?.data);
      assert.deepEqual(ended, left);
    });

  it("keeps the shell its first part was for, and begins anew after its last", () => {
    const inputs: BegunInputs = new BegunInputs();
    const client: RequestClient = new RequestClient(1, null, false);
    const first: ShellInput = begin();
    inputs.take("s1", client, "a", true, () => first);

    const whole: ShellInput | undefined = inputs.take("s1", client, "b", false, begin)?.input;
    const next: ShellInput | undefined = inputs.take("s1", client, "c", false, begin)?.input;

    assert.deepEqual([whole === first, next === first], [true, false]);
  });
});
