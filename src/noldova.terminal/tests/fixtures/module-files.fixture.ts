/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { readFileSync } from "node:fs";

import type { JsonValue } from "@noldova/context.json";

export interface ISettingEntry {
  readonly name: string;
  readonly default: JsonValue;
}

export interface ISettingsFile {
  readonly settings: readonly ISettingEntry[];
}

export interface IModuleContributions {
  readonly methods: readonly string[];
  readonly events: readonly string[];
  readonly tools: readonly string[];
  readonly settings: readonly string[];
}

export interface IModuleFile {
  readonly pseudoTerminals?: boolean;
  readonly contributes: IModuleContributions;
}

export class ModuleFiles {
  public static readSettings(): ISettingsFile {
    return JSON.parse(readFileSync(new URL("../../settings.json", import.meta.url), "utf8"));
  }

  public static readModule(): IModuleFile {
    return JSON.parse(readFileSync(new URL("../../module.json", import.meta.url), "utf8"));
  }
}
