/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import assert from "node:assert/strict";

import { ArgumentException } from "@noldova/context.exceptions";
import { describe, it } from "vitest";

import { VisualStudioInstallation } from "../../src/models/visual-studio-installation.ts";

class RefusedParameter {
  public static of(create: () => unknown): string | null {
    try {
      create();
      return null;
    }
    catch (error: unknown) {
      if (!(error instanceof ArgumentException))
        throw error;
      return error.parameterName ?? null;
    }
  }
}

describe("VisualStudioInstallation", () => {
  it("keeps the installation", () => {
    const installation: VisualStudioInstallation = new VisualStudioInstallation("e7143cad", "Visual Studio Professional 2026", "C:\\VS");

    assert.deepEqual([installation.instanceId, installation.name, installation.path], ["e7143cad", "Visual Studio Professional 2026", "C:\\VS"]);
  });

  it("refuses blank values, and values longer than the protocol takes", () => {
    assert.deepEqual([
      RefusedParameter.of(() => new VisualStudioInstallation(" ", "n", "p")),
      RefusedParameter.of(() => new VisualStudioInstallation("i", String.empty, "p")),
      RefusedParameter.of(() => new VisualStudioInstallation("i", "n", " ")),
      RefusedParameter.of(() => new VisualStudioInstallation("i".repeat(201), "n", "p")),
      RefusedParameter.of(() => new VisualStudioInstallation("i", "n".repeat(201), "p")),
      RefusedParameter.of(() => new VisualStudioInstallation("i", "n", "p".repeat(4_097))),
      RefusedParameter.of(() => new VisualStudioInstallation("i".repeat(200), "n".repeat(200), "p".repeat(4_096)))
    ], ["instanceId", "name", "path", "instanceId", "name", "path", null]);
  });
});
