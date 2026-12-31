/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import "@noldova/context.core";

import { AppResources } from "../app.resources.ts";

export class AppStatus {
  public readonly moduleState: string | null;
  public readonly windowTitle: string | null;
  public readonly isPainted: boolean;

  public constructor(moduleState: string | null, windowTitle: string | null, isPainted: boolean) {
    this.moduleState = moduleState;
    this.windowTitle = windowTitle;
    this.isPainted = isPainted;
  }

  public get isStarted(): boolean {
    return this.moduleState === AppResources.activeModuleState && this.isPainted;
  }

  public get hasFailed(): boolean {
    return !Object.isNull(this.moduleState) && AppResources.failedModuleStates.includes(this.moduleState);
  }

  public static read(text: string, moduleId: string): AppStatus | null {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    }
    catch {
      return null;
    }
    const fields: ReadonlyMap<string, unknown> | null = AppStatus.fieldsOf(parsed);
    const modules: unknown = fields?.get(AppResources.statusModulesField);
    if (Object.isNull(fields) || !Array.isArray(modules))
      return null;
    const module: ReadonlyMap<string, unknown> | undefined = modules.map((t: unknown) => AppStatus.fieldsOf(t) ?? new Map<string, unknown>())
      .find(t => t.get(AppResources.statusIdField) === moduleId);
    const state: unknown = module?.get(AppResources.statusStateField);
    const window: ReadonlyMap<string, unknown> | null = AppStatus.fieldsOf(fields.get(AppResources.statusWindowField));
    const title: unknown = window?.get(AppResources.statusTitleField);
    return new AppStatus(Object.isString(state) ? state : null, Object.isString(title) ? title : null,
      window?.get(AppResources.statusPaintedField) === true);
  }

  private static fieldsOf(value: unknown): ReadonlyMap<string, unknown> | null {
    return Object.isPlainObject(value) ? new Map<string, unknown>(Object.entries(value)) : null;
  }
}
