/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { readFileSync } from "node:fs";

export class ModuleDeclarations {
  public static settingOf(name: string): unknown {
    const settings: unknown = ModuleDeclarations.fieldOf(ModuleDeclarations.read("settings.json"), "settings");
    return Array.isArray(settings) ? settings.find((t: unknown) => ModuleDeclarations.fieldOf(t, "name") === name) : undefined;
  }

  public static moduleFieldOf(field: string): unknown {
    return ModuleDeclarations.fieldOf(ModuleDeclarations.read("module.json"), field);
  }

  public static contributedOf(kind: string): readonly unknown[] {
    const listed: unknown = ModuleDeclarations.fieldOf(ModuleDeclarations.moduleFieldOf("contributes"), kind);
    return Array.isArray(listed) ? listed : [];
  }

  private static read(file: string): unknown {
    const parsed: unknown = JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"));
    return parsed;
  }

  private static fieldOf(value: unknown, field: string): unknown {
    return Object.isPlainObject(value) ? new Map<string, unknown>(Object.entries(value)).get(field) : undefined;
  }
}
