/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { readFile, stat } from "node:fs/promises";
import path from "node:path";

import "@noldova/context.core";
import { ProcessIdentity, ProcessTree } from "@noldova/context.processes";

import { AppResources } from "../app.resources.ts";
import { AppException } from "../exceptions/app.exception.ts";
import { Resources } from "../resources.ts";
import { ProgramPathReader } from "./program-path.reader.ts";

/** The processes of an app that a check or a test started on a data folder of its own. */
export class AppProcesses {
  /** Ends the app, its runtime and all they started, whatever state they are in, and waits until they are gone. */
  public static async endAsync(program: number | null, data: string): Promise<void> {
    try {
      const app: ProcessIdentity | undefined = Object.isNull(program) ? undefined : await ProcessIdentity.readAsync(program);
      if (!Object.isUndefined(app))
        await ProcessTree.endAsync(app);
    }
    finally {
      // Looked up only now, since an app that is still starting may start its runtime until it is gone.
      const runtime: ProcessIdentity | null = await AppProcesses.findRuntimeAsync(data);
      if (!Object.isNull(runtime))
        await ProcessTree.endAsync(runtime);
    }
  }

  /**
   * The runtime that holds the data folder, or null when none does. The app names its id and its program in a file there, which outlives a runtime that was
   * ended, so another process can have the id by now: one that runs another program is refused, never taken for the runtime.
   */
  public static async findRuntimeAsync(data: string): Promise<ProcessIdentity | null> {
    const file: string = path.join(data, ...AppResources.runtimeFile);
    try {
      const { mtimeMs: written } = await stat(file);
      const named: unknown = JSON.parse(await readFile(file, Resources.textEncoding));
      const fields: ReadonlyMap<string, unknown> = new Map<string, unknown>(Object.isPlainObject(named) ? Object.entries(named) : []);
      const id: unknown = fields.get(AppResources.runtimeIdField);
      const found: ProcessIdentity | undefined = Object.isNumber(id) ? await ProcessIdentity.readAsync(id) : undefined;
      // A process that started after the file was written took the id of the one that is meant.
      if (Object.isUndefined(found) || found.startTime > written + AppResources.startTolerance)
        return null;
      const program: string | null = await ProgramPathReader.readAsync(found.processId);
      if (await ProgramPathReader.isSameAsync(program, fields.get(AppResources.runtimeProgramField)))
        return found;
      // It can have ended just now.
      if (Object.isUndefined(await ProcessIdentity.readAsync(found.processId)))
        return null;
      throw new AppException(AppResources.formatRuntimeUncertain(found.processId, program));
    }
    catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === Resources.missingCode)
        return null;
      throw error;
    }
  }
}
