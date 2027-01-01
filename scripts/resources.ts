/**
 * @license
 * Copyright (c) Noldova.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

export class Resources {
  public static readonly empty: string = "";
  public static readonly posixSeparator: string = "/";
  public static readonly windowsSeparator: string = "\\";
  public static readonly lineFeed: string = "\n";
  public static readonly versionSeparator: string = ".";
  public static readonly textEncoding: BufferEncoding = "utf8";
  public static readonly headerEncoding: BufferEncoding = "latin1";
  public static readonly jsonIndent: number = 2;
  public static readonly windowsPlatform: string = "win32";
  public static readonly pathVariable: string = "PATH";
  public static readonly npmPathVariable: string = "npm_execpath";
  public static readonly npmCommand: string = "npm";
  public static readonly ignoredStdio: "ignore" = "ignore";
  public static readonly pipedStdio: "pipe" = "pipe";
  public static readonly inheritedStdio: "inherit" = "inherit";
  public static readonly outputLimit: number = 16 * 1024 * 1024;
  public static readonly signalExitCode: number = 128;
  public static readonly gitCommand: string = "git";
  public static readonly gitTimeout: number = 60_000;
  public static readonly gitSuccessCodes: readonly number[] = [0];
  public static readonly notExecutableCodes: readonly string[] = ["ENOENT", "ENOTDIR", "EACCES"];
  public static readonly npmTimeout: number = 600_000;
  public static readonly npmUnavailable: string = "npm_execpath is not set; run this through npm, such as npm run build or npm test.";
  public static readonly modulesFolder: string = "node_modules";
  public static readonly sourceFolder: string = "src";
  public static readonly apiFolder: string = "api";
  public static readonly moduleFolder: string = "src/noldova.terminal";
  public static readonly protocolFolder: string = "src/noldova.terminal.protocol";
  public static readonly windowFolder: string = "src/noldova.terminal.window";
  public static readonly cliFolder: string = "src/noldova.terminal.cli";
  public static readonly packageFolders: readonly string[] = [Resources.protocolFolder, Resources.windowFolder, Resources.moduleFolder];
  public static readonly archivesFolder: string = "_packages";
  public static readonly workSegments: readonly string[] = ["_build", "packages"];
  public static readonly compiledSegments: readonly string[] = ["_build", "compiled"];
  public static readonly gitFolder: string = ".git";
  public static readonly manifestFile: string = "package.json";
  public static readonly moduleFile: string = "module.json";
  public static readonly versionFile: string = "version.json";
  public static readonly licenseFile: string = "LICENSE";
  public static readonly readmeFile: string = "README.md";
  public static readonly projectFile: string = "tsconfig.json";
  public static readonly baseProjectFile: string = "tsconfig-base.json";
  public static readonly specProjectFile: string = "tsconfig.spec.json";
  public static readonly moduleFiles: readonly string[] = [Resources.moduleFile, "settings.json", "menus.json", "cli.json", "webViews.json"];
  public static readonly windowEntry: string = "window.ts";
  public static readonly sourceExtension: string = ".ts";
  public static readonly declarationExtension: string = ".d.ts";
  public static readonly scriptExtension: string = ".js";
  public static readonly archiveExtension: string = ".tgz";
  public static readonly entryDeclaration: string = `index${Resources.declarationExtension}`;
  public static readonly manifestExport: string = `./${Resources.manifestFile}`;
  public static readonly fileExports: readonly string[] = [Resources.manifestExport, "./menus.json"];
  public static readonly declarationImportPattern: RegExp = /(from\s+"\.{1,2}\/[^"]*)\.d\.ts"/g;
  public static readonly declarationImportReplacement: string = `$1${Resources.scriptExtension}"`;
  public static readonly scope: string = "@noldova";
  public static readonly modulePackageName: string = "@noldova/terminal";
  public static readonly ownPackagePrefix: string = `${Resources.modulePackageName}.`;
  public static readonly protocolPackageName: string = "@noldova/terminal.protocol";
  public static readonly angularPrefix: string = "@angular/";
  public static readonly desktopPrefix: string = "@noldova/desktop.";
  public static readonly contextPrefix: string = "@noldova/context.";
  public static readonly noldovaScope: string = "@noldova/";
  public static readonly rangedPrefixes: readonly string[] = [Resources.desktopPrefix, Resources.contextPrefix];
  public static readonly peerPrefixes: readonly string[] = [Resources.angularPrefix, ...Resources.rangedPrefixes];
  public static readonly uiKitNames: readonly string[] = ["@noldova/ui.components.angular"];
  public static readonly ownPin: string = "*";
  public static readonly versionPlaceholder: string = "__VERSION__";
  public static readonly idField: string = "id";
  public static readonly nameField: string = "name";
  public static readonly versionField: string = "version";
  public static readonly displayNameField: string = "displayName";
  public static readonly descriptionField: string = "description";
  public static readonly partsField: string = "parts";
  public static readonly pseudoTerminalsField: string = "pseudoTerminals";
  public static readonly dependenciesField: string = "dependencies";
  public static readonly devDependenciesField: string = "devDependencies";
  public static readonly optionalDependenciesField: string = "optionalDependencies";
  public static readonly peersField: string = "peerDependencies";
  public static readonly peersMetaField: string = "peerDependenciesMeta";
  public static readonly optionalField: string = "optional";
  public static readonly desktopCoreField: string = "noldovaDesktop";
  public static readonly contributesField: string = "contributes";
  public static readonly exportsField: string = "exports";
  public static readonly privateField: string = "private";
  public static readonly commitField: string = "gitHead";
  public static readonly moduleFields: readonly string[] = [
    Resources.idField,
    Resources.versionField,
    Resources.displayNameField,
    Resources.descriptionField,
    Resources.partsField,
    Resources.pseudoTerminalsField,
    Resources.dependenciesField,
    Resources.desktopCoreField,
    Resources.contributesField
  ];
  public static readonly textFields: readonly string[] = [Resources.displayNameField, Resources.descriptionField];
  public static readonly dependencyFields: readonly string[] = [Resources.dependenciesField, Resources.devDependenciesField, Resources.optionalDependenciesField, Resources.peersField];
  public static readonly partPinFields: readonly string[] = [Resources.dependenciesField, Resources.devDependenciesField, Resources.optionalDependenciesField];
  public static readonly pinFields: readonly string[] = [Resources.dependenciesField, Resources.peersField, Resources.optionalDependenciesField];
  public static readonly partFolders: ReadonlyMap<string, string> = new Map<string, string>([
    ["runtime", `${Resources.moduleFolder}/${Resources.sourceFolder}`],
    ["window", Resources.windowFolder],
    ["cli", Resources.cliFolder]
  ]);
  public static readonly toolsKind: string = "tools";
  public static readonly contributionKinds: readonly string[] = [
    "methods", "events", "commands", "notifications", "views", "documents", "statusBarItems", "topBarActions", "menus", "themes", "settings", "settingScopes",
    "cliCommands", Resources.toolsKind
  ];
  public static readonly reservedModuleId: string = "desktop";
  public static readonly moduleIdSeparator: string = "-";
  public static readonly toolNameSeparator: string = "_";
  public static readonly idPattern: RegExp = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
  public static readonly versionPattern: RegExp = /^(?:0|[1-9][0-9]{0,8})\.(?:0|[1-9][0-9]{0,8})\.(?:0|[1-9][0-9]{0,8})$/;
  public static readonly namePattern: RegExp = /^[a-z][a-zA-Z0-9]*$/;
  public static readonly toolPattern: RegExp = /^[a-z][a-z0-9_]{0,63}$/;
  public static readonly declarationPinPattern: RegExp = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/;
  public static readonly archivePinPattern: RegExp = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
  public static readonly rangePattern: RegExp = /^>=((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)) <((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;
  public static readonly scopePattern: RegExp = /^@([^/]+)\/(.+)$/;
  public static readonly scopeReplacement: string = "$1-$2";
  public static readonly packageManifest: string = "The package's manifest";
  public static readonly windowPackageManifest: string = "The window package's manifest";
  public static readonly rootManifest: string = "The root manifest";
  public static readonly moduleIdInvalid: string = "module.json's id must be lowercase kebab-case and not \"desktop\".";
  public static readonly moduleVersionInvalid: string = "module.json's version must be <major>.<minor>.<patch>, three whole numbers of up to nine digits without leading zeros.";
  public static readonly pseudoTerminalsRequired: string = "module.json's pseudoTerminals must be true, since the runtime part starts its shells in Noldova Desktop's pseudo-terminals.";
  public static readonly moduleDependenciesInvalid: string = "module.json's dependencies must be an object from module ids to exact versions.";
  public static readonly moduleContributesInvalid: string = "module.json's contributes must be an object.";
  public static readonly moduleFieldsInvalid: string = `module.json must have exactly the fields ${Resources.moduleFields.join(", ")}.`;
  public static readonly packageNameRequired: string = `The package's manifest must name it ${Resources.modulePackageName}.`;
  public static readonly packageVersionRequired: string = `The package's manifest must write its version as ${Resources.versionPlaceholder}, which packing sets to version.json's.`;
  public static readonly packagePeersInvalid: string = `The package's manifest's ${Resources.peersField} must be an object.`;
  public static readonly packagePrivate: string = "The package's manifest must not be private: the module ships as published packages.";
  public static readonly desktopCoreInvalid: string = "module.json's noldovaDesktop must be >=<lowest> <first refused>, from the Noldova Desktop version the module builds against to the next minor below 1.0, or the next major from 1.0.";
  public static readonly rangeAlternative: string = " or a range of the form >=<lowest> <first refused>, where the first refused is the next minor below 1.0 and the next major from 1.0";
  public static readonly peerRangeAlternative: string = ", or a range of the form >=<lowest> <first refused>, where the first refused is the next minor below 1.0 and the next major from 1.0,";
  public static readonly angularForm: string = "a range of the form >=<the Angular it builds with> <the next major>";
  public static readonly nothingText: string = "nothing";
  public static readonly missingText: string = "missing";
  public static readonly archiveFolder: string = "package";
  public static readonly manifestEntryName: string = `${Resources.archiveFolder}/${Resources.manifestFile}`;
  public static readonly moduleEntryName: string = `${Resources.archiveFolder}/${Resources.moduleFile}`;
  public static readonly partExports: readonly string[] = ["./runtime", "./window"];
  public static readonly windowSuffix: string = ".window";
  public static readonly archiveBlock: number = 512;
  public static readonly nodeArgumentCodePrefix: string = "ERR_";
  public static readonly archiveNameEnd: number = 100;
  public static readonly archiveSizeStart: number = 124;
  public static readonly archiveSizeEnd: number = 136;
  public static readonly archiveTypeAt: number = 156;
  public static readonly archivePrefixStart: number = 345;
  public static readonly archivePrefixEnd: number = 500;
  public static readonly archiveSizeRadix: number = 8;
  public static readonly archiveFileTypes: readonly string[] = ["0", "\0"];
  public static readonly archiveExtendedType: string = "x";
  public static readonly archivePathRecord: RegExp = /^\d+ path=(.*)$/m;
  public static readonly archiveFieldEnd: RegExp = /\0.*$/s;
  public static readonly packageImportPattern: RegExp = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(["'])((?:@[^/"']+\/)?[^/"'.][^/"']*)(?:\/[^"']*)?\1/g;
  public static readonly quotes: readonly string[] = ["\"", "'", "`"];
  public static readonly escapeCharacter: string = "\\";
  public static readonly commentSlash: string = "/";
  public static readonly commentStar: string = "*";
  public static readonly blockCommentStart: string = "/*";
  public static readonly blockCommentEnd: string = "*/";
  public static readonly packArguments: readonly string[] = ["pack", "--ignore-scripts", "--loglevel=error", "--pack-destination"];
  public static readonly statusArguments: readonly string[] = ["status", "--porcelain"];
  public static readonly commitArguments: readonly string[] = ["rev-parse", "HEAD"];
  public static readonly listCopiesOption: string = "--list-copies";
  public static readonly endOfCopies: string = "end of copies\n";
  public static readonly runThroughNpmRunBuild: string = "Run it with npm run build, which installs the dependencies through npm.";
  public static readonly installingPackages: string = "Installing npm packages…";
  public static readonly cleanInstallArguments: readonly string[] = ["ci", "--ignore-scripts", "--no-audit", "--no-fund"];
  public static readonly projectOption: string = "--project";
  public static readonly typeScriptCompiler: readonly string[] = [Resources.modulesFolder, "typescript", "bin", "tsc"];
  public static readonly protocolProject: string = `${Resources.protocolFolder}/${Resources.projectFile}`;
  public static readonly moduleProject: string = `${Resources.moduleFolder}/${Resources.projectFile}`;
  public static readonly compilerManifest: readonly string[] = [Resources.modulesFolder, "@angular", "compiler-cli", Resources.manifestFile];
  public static readonly compilerCommand: string = "ngc";
  public static readonly compilerProjectOption: string = "-p";
  public static readonly angularWorkPrefix: string = "noldova-angular-package-";
  public static readonly angularCompileTimeout: number = 300_000;
  public static readonly cdkPackage: string = "@angular/cdk";
  public static readonly cdkListArguments: readonly string[] = ["ls", Resources.cdkPackage, "--all", "--json", "--long"];
  public static readonly npmListDependencies: string = "dependencies";
  public static readonly npmListVersion: string = "version";
  public static readonly npmListPath: string = "path";
  public static readonly npmListError: string = "error";
  public static readonly npmListCode: string = "code";
  public static readonly npmListSummary: string = "summary";
  public static readonly npmListProblemsCode: string = "ELSPROBLEMS";
  public static readonly cdkOneCopyAdvice: string = "Install the version the UI kit pins, so npm keeps one copy.\n";
  public static readonly optionPrefix: string = "--";
  public static readonly skipTestDetails: string = "--skip-test-details";
  public static readonly skipCoverageDetails: string = "--skip-coverage-details";
  public static readonly testOptions: readonly string[] = [Resources.skipTestDetails, Resources.skipCoverageDetails];
  public static readonly dotReporter: string = "--reporter=dot";
  public static readonly skipFullCoverage: string = "--coverage.skipFull";
  public static readonly coverageMetrics: readonly string[] = ["statements", "branches", "functions", "lines"];
  public static readonly vitestArguments: readonly string[] = [`${Resources.modulesFolder}/vitest/vitest.mjs`, "run", "--coverage"];
  public static readonly typeScriptCompilerPath: string = Resources.typeScriptCompiler.join(Resources.posixSeparator);
  public static readonly testChecks: readonly (readonly string[])[] = [
    ["scripts/checks/archive-age-check.ts"],
    ["scripts/declarations/declaration-check.ts"],
    ["scripts/checks/test-wait-check.ts"],
    ["scripts/checks/api-declaration-check.ts"],
    ["scripts/checks/api-example-check.ts"],
    [Resources.typeScriptCompilerPath, Resources.projectOption, `scripts/${Resources.projectFile}`],
    [Resources.typeScriptCompilerPath, Resources.projectOption, `e2e/${Resources.projectFile}`],
    [Resources.typeScriptCompilerPath, Resources.projectOption, `${Resources.windowFolder}/scripts/${Resources.projectFile}`],
    [Resources.typeScriptCompilerPath, Resources.projectOption, `${Resources.moduleFolder}/${Resources.specProjectFile}`]
  ];
  public static readonly lineEnd: string = "\n";
  public static readonly protocolTests: string = "scripts/testing/test.ts";
  public static readonly protocolTiming: string = "scripts/testing/test-timing.ts";
  public static readonly protocolTestPrefix: string = `${Resources.protocolFolder}/`;
  public static readonly testWaitSourceFolders: readonly string[] = [Resources.sourceFolder, "scripts", "e2e"];
  public static readonly testWaitSkippedFolders: ReadonlySet<string> = new Set([Resources.modulesFolder, Resources.gitFolder, "_build", "_packages", "dist", ".angular"]);
  public static readonly testWaitExtensions: ReadonlySet<string> = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"]);
  public static readonly testWaitTestFolders: ReadonlySet<string> = new Set(["tests", "e2e", "fixtures"]);
  public static readonly testWaitSpecSuffix: string = ".spec.ts";
  public static readonly testWaitListHeader: string = "| Test file | Why it pauses |";
  public static readonly testWaitListRow: RegExp = /^\| `([^`]+)` \| .+ \|$/;
  public static readonly testWaitTableRowPrefix: string = "|";
  public static readonly testWaitPauses: readonly RegExp[] = [
    /\bimport\s*(?:\{[^}]*\b(?:setTimeout|scheduler)\b[^}]*\}|\*\s*as\s+[\w$]+|[\w$]+)\s*from\s*["'](?:node:)?timers\/promises["']/g,
    /\bscheduler\.wait\s*\(/g,
    /\bAtomics\.wait(?:Async)?\s*\(/g,
    /\bwaitForTimeout\s*\(/g,
    /\brequestAnimationFrame\s*\(/g,
    /(?<![.\w$])setTimeout\(\s*[A-Za-z_$][\w$]*\s*,/g,
    /(?<![.\w$])setTimeout\([^\n]*,\s*\d[\d_]*\s*\)/g,
    /\bnew\s+Promise\b(?:<[^>\n]*>)?\(\s*\(?\s*[A-Za-z_$][\w$]*\s*\)?\s*=>\s*\{?\s*setTimeout\s*\(/g
  ];
  public static readonly testWaitQuotes: readonly string[] = ["\"", "'", "`"];
  public static readonly testWaitEscape: string = "\\";
  public static readonly testWaitWindowFolder: string = "src/noldova.terminal.window/";
  public static readonly testWaitLimitedCalls: RegExp = /\b(?:vi\.waitFor|expect\.poll)(?:<[^()]*>)?\(/g;
  public static readonly testWaitObjectStart: string = "{";
  public static readonly testWaitTimeoutProperty: RegExp = /^\s*(["']?)timeout\1\s*(?::|$)/u;
  public static readonly testWaitOpenings: string = "([{";
  public static readonly testWaitClosings: string = ")]}";
  public static readonly testWaitArgumentSeparator: string = ",";
  public static readonly testWaitRegexDelimiter: string = "/";
  public static readonly testWaitRegexStarts: string = "(,=:[!&|?{};>";
  public static readonly testWaitClassStart: string = "[";
  public static readonly testWaitClassEnd: string = "]";
  public static readonly runnerTempVariable: string = "RUNNER_TEMP";
  public static readonly nodeTypesPackage: string = "@types/node";
  public static readonly installedArchivePrefix: string = "noldova-terminal";
  public static readonly installedPeers: readonly string[] = ["@noldova/desktop.runtime", "@noldova/desktop.protocol", "@noldova/context.core",
    "@noldova/context.exceptions", "@noldova/context.json", "@noldova/context.processes", "@noldova/context.text", "@noldova/context.collections"];
  public static readonly installedWorkPrefix: string = "noldova-terminal-fixture-";
  public static readonly installedAppFolder: string = "fixture-app";
  public static readonly installedPeersFolder: string = "fixture-peers";
  public static readonly installedOpenScript: string = "open-terminal.ts";
  public static readonly installedAppFiles: readonly string[] = [Resources.installedOpenScript, "open-terminal.resources.ts", "installed-part-failed.exception.ts"];
  public static readonly installedServiceModule: string = "read-owners-service.ts";
  public static readonly installedAppManifest: string = `${JSON.stringify({ name: "fixture-app", private: true, type: "module" }, null, 2)}\n`;
  public static readonly installedPackArguments: readonly string[] = ["pack", "--ignore-scripts", "--silent"];
  public static readonly installedInstallArguments: readonly string[] = ["install", "--no-audit", "--no-fund", "--ignore-scripts"];
  public static readonly installedCompileArguments: readonly string[] = ["--noEmit", "--strict", "--module", "nodenext", "--moduleResolution", "nodenext",
    "--target", "es2025", "--lib", "es2025,esnext.disposable", "--types", "node", "--allowImportingTsExtensions", "--verbatimModuleSyntax"];
  public static readonly installedServiceSource: string = [
    "import type { IRuntimePartContext } from \"@noldova/desktop.runtime\";",
    "import { RuntimeTerminalOwners } from \"@noldova/terminal.protocol\";",
    "",
    "export async function closeChatTerminalsAsync(context: IRuntimePartContext, chatId: string): Promise<void> {",
    "  await context.getService(\"terminal.owners\", RuntimeTerminalOwners).closeAsync(`example.chat/${chatId}`);",
    "}",
    ""
  ]
    .join("\n");
  public static readonly installedArchivesMissing: string = "_packages must hold the module's three archives; run npm run build first.";
  public static readonly installedPeersMissing: string = "node_modules must hold Noldova Desktop's runtime and the packages it depends on; run npm ci first.";
  public static readonly installedNodeTypesMissing: string = "The root manifest's devDependencies must pin @types/node, which the fixture app installs to compile against the packages' declarations.";
  public static readonly installedCompiled: string = "Compiled a getService call for the owners service, and the fixture's own script, against the installed packages and their declarations.\n";
  public static readonly installedPackageTest: string = "scripts/tests/installed-package/install-and-open.ts";
  public static readonly vitestFiles: string = "testResults";
  public static readonly vitestTests: string = "assertionResults";
  public static readonly vitestName: string = "fullName";
  public static readonly vitestTitle: string = "title";
  public static readonly vitestStatus: string = "status";
  public static readonly vitestPassed: string = "passed";
  public static readonly vitestFileName: string = "name";
  public static readonly vitestStartTime: string = "startTime";
  public static readonly vitestEndTime: string = "endTime";
  public static readonly unitFileBudget: number = 1_000;
  public static readonly vitestDuration: string = "duration";
  public static readonly timingRuns: number = 3;
  public static readonly timingFactorVariable: string = "NOLDOVA_TIMING_LIMIT_FACTOR";
  public static readonly defaultTimingFactor: number = 1.2;
  public static readonly specMedianBudget: number = 100;
  public static readonly slowComponentTest: number = 1_000;
  public static readonly timingFolder: readonly string[] = ["_build", "timing"];
  public static readonly unitTimingName: string = "unit";
  public static readonly specTimingName: string = "specs";
  public static readonly outputFileJsonOption: string = "--outputFile.json=";
  public static readonly unitTimingArguments: readonly string[] = [`${Resources.modulesFolder}/vitest/vitest.mjs`, "run", "--reporter=dot", "--reporter=json"];
  public static readonly specTimingArguments: readonly string[] = ["test", "--reporters=default", "--reporters=json", "--no-coverage", "--output-file"];
  public static readonly lookTimingName: string = "look";
  public static readonly lookTimingArguments: readonly string[] = ["run", "window:test-look", "--reporters=default", "--reporters=json", "--output-file"];
  public static readonly slowSpecListHeader: string = "| Spec file | Median test | Why |";
  public static readonly testTimesReport: string = "_build/test-times.json";
  public static readonly testTimeCheck: string = "scripts/checks/test-time-check.ts";
  public static readonly defaultReporter: string = "--reporter=default";
  public static readonly jsonReporter: readonly string[] = ["--reporter=json", `--outputFile.json=${Resources.testTimesReport}`];
  public static readonly slowFileListHeader: string = "| Test file | Time | Why |";
  public static readonly slowFileListRow: RegExp = /^\| `([^`]+)` \| [^|]+ \| .+ \|$/;
  public static readonly testTimeUsage: string = "Give the Vitest JSON report, such as: node scripts/checks/test-time-check.ts _build/test-times.json";
  public static readonly shellRunUsage: string = "Give the Vitest JSON report, then each shell whose tests must all pass, such as: node scripts/checks/shell-run-check.ts shells.json bash zsh fish";
  public static readonly requiredShellTests: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
    fish: {
      "src/noldova.terminal/tests/runtime-part.e2e.test.ts": ["[fish] runs fish and closes it"],
      "src/noldova.terminal/tests/services/shell-integration.fish.e2e.test.ts": [
        "[fish] moves fish to a folder whose name holds spaces, quotes, other scripts and its own special characters, and answers with it",
        "[fish] reports fish's working folder whole when its name holds U+009C",
        "[fish] reports fish's working folder whole when its name holds the mark's separator, and a backslash and a tab where the system allows them",
        "[fish] marks fish's prompts and commands after an interrupt right after it opens",
        "[fish] marks fish's prompts and commands after an interrupt when its integration has loaded",
        "[fish] marks fish's prompts and commands after an interrupt of a program its startup file runs",
        "[fish] marks fish's prompts and commands after an interrupt of a loop in its startup file",
        "[fish] marks fish's prompts and commands after an interrupt when its startup file has ended",
        "[fish] marks the next prompt after two interrupts at once, which may take the first prompt's marks",
        "[fish] marks fish's prompts and commands after config.fish, keeps the person's prompts' status, and hands no nonce or folder on",
        "[fish] answers an ask for options with fish's own completions that start with -, the screen unchanged and no other mark sent"
      ]
    }
  };
  public static readonly windowSpecPrefix: string = `${Resources.windowFolder}/`;
  public static readonly lookSpecSuffix: string = "-look.spec.ts";
  public static readonly scalesSpecSuffix: string = "-scales.spec.ts";
  public static readonly angularCompilerEntry: readonly string[] = [Resources.modulesFolder, "@angular", "compiler-cli", "bundles", "src", "bin", "ngc.js"];
  public static readonly angularCliEntry: readonly string[] = [Resources.modulesFolder, "@angular", "cli", "bin", "ng.js"];
  public static readonly playwrightEntry: readonly string[] = [Resources.modulesFolder, "playwright", "cli.js"];
  public static readonly windowTypeCheckArguments: readonly string[] = [Resources.projectOption, Resources.projectFile];
  public static readonly browserInstallArguments: readonly string[] = ["install", "--only-shell", "chromium"];
  public static readonly unitTestArguments: readonly string[] = ["test"];
  public static readonly lookTestArguments: readonly string[] = ["run", "window:test-look"];
  public static readonly scalesTestArguments: readonly string[] = ["run", "window:test-scales"];
  public static readonly noCoverageOption: string = "--coverage=false";
  public static readonly includeOption: string = "--include";
  public static readonly buildFolder: string = "_build";
  public static readonly declarationPurpose: string = "api-declarations";
  public static readonly declarationVerdict: string = "matches its declarations";
  public static readonly exampleVerdict: string = "its examples compile";
  public static readonly listSeparator: string = ", ";
  public static readonly space: string = " ";
  public static readonly mainEntrySubpath: string = ".";
  public static readonly mainEntryName: string = "index";
  public static readonly entrySourcePattern: RegExp = /^\.\/src\/api\/([a-z][a-z0-9-]*)\.ts$/;
  public static readonly entryProjects: ReadonlyMap<string, string> = new Map([[`${Resources.moduleFolder}/window`, Resources.windowFolder]]);
  public static readonly generatedPrefix: string = "ɵ";
  public static readonly prototypeMember: string = "prototype";
  public static readonly constructorMember: string = "__constructor";
  public static readonly exampleTag: string = "example";
  public static readonly exampleTypes: string = "node";
  public static readonly exampleFenceStart: RegExp = /^```(?:ts|typescript)\s*$/;
  public static readonly exampleFenceEnd: RegExp = /^```\s*$/;
  public static readonly exampleUnfenced: string = "This @example has no ```ts code fence, so the example check can't compile it.";
  public static readonly docLinePrefix: RegExp = /^\s*\*(?: |$)/;
  public static readonly lineBreakPattern: RegExp = /\r?\n/;
  public static readonly classKind: string = "class";
  public static readonly interfaceKind: string = "interface";
  public static readonly typeKind: string = "type";
  public static readonly functionKind: string = "function";
  public static readonly variableKind: string = "variable";
  public static readonly propertyKind: string = "property";
  public static readonly methodKind: string = "method";
  public static readonly getKind: string = "get";
  public static readonly setKind: string = "set";
  public static readonly enumKind: string = "enum";
  public static readonly constEnumKind: string = "const enum";
  public static readonly memberKind: string = "member";
  public static readonly namespaceKind: string = "namespace";
  public static readonly optionalKind: string = "optional";
  public static readonly protectedModifier: string = "protected";
  public static readonly staticModifier: string = "static";
  public static readonly abstractModifier: string = "abstract";
  public static readonly readonlyModifier: string = "readonly";
  public static readonly accessorModifier: string = "accessor";
  public static readonly hiddenMembers: ReadonlySet<string> = new Set([Resources.prototypeMember, Resources.constructorMember]);
  public static readonly constructorPath: string = "constructor";
  public static readonly implicitConstructor: string = "()";
  public static readonly newPrefix: string = "new ";
  public static readonly abstractNewPrefix: string = "abstract new ";
  public static readonly protectedPrefix: string = "protected ";
  public static readonly restPrefix: string = "...";
  public static readonly optionalMark: string = "?";

  public static formatAngularCompileFailed(sources: string, exitCode: number | null, output: string): string {
    return `Compiling ${sources} with the Angular compiler failed with exit code ${exitCode}:\n${output}`;
  }

  public static formatAngularCompileTimedOut(sources: string, timeout: number): string {
    return `Compiling ${sources} with the Angular compiler did not finish within ${timeout} ms.`;
  }

  public static formatAngularCompilerCommandMissing(manifest: string, command: string): string {
    return `${manifest} names no ${command} command.`;
  }

  public static formatAngularCompilerMissing(project: string): string {
    return `The Angular project in ${project} has no Angular compiler to run; npm ci installs one.`;
  }

  public static formatAngularEntriesMissing(entries: string): string {
    return `${entries} has no entry files to compile.`;
  }

  public static formatAngularPeerInvalid(archiveName: string, name: string, pin: unknown, field: string): string {
    return `${archiveName} names ${name} at ${String(pin)} in ${field}, not at ${Resources.angularForm}.`;
  }

  public static formatAngularPeerStart(archiveName: string, name: string, pin: unknown, field: string, built: unknown): string {
    return `${archiveName} names ${name} at ${String(pin)} in ${field}, which doesn't start at ${String(built)}, the ${name} the window part builds with.`;
  }

  public static formatArchiveDependencyDiffers(archiveName: string, dependency: string, range: string, version: string): string {
    return `${archiveName}: its dependency ${dependency} is "${range}", not exactly "${version}".`;
  }

  public static formatArchiveEntryMalformed(archive: string, offset: number): string {
    return `${archive} has a malformed or truncated entry at offset ${offset}.`;
  }

  public static formatArchiveEntryPath(prefix: string, name: string): string {
    return `${prefix}${Resources.posixSeparator}${name}`;
  }

  public static formatArchiveExportMissing(archiveName: string, subpath: string, target: string): string {
    return `${archiveName} exports ${subpath} as ${target}, which the archive lacks.`;
  }

  public static formatArchiveExportsNothing(archiveName: string): string {
    return `${archiveName} exports nothing.`;
  }

  public static formatArchiveFieldDiffers(archiveName: string, field: string, found: string, expected: string): string {
    return `${archiveName}: its ${field} is "${found}", not "${expected}".`;
  }

  public static formatArchiveFindings(findings: readonly string[]): string {
    return findings.join(Resources.lineFeed);
  }

  public static formatArchiveFolderMissing(folder: string): string {
    return `There is no folder ${folder} with the archives to release.`;
  }

  public static formatArchiveCommitDiffers(archiveName: string, found: unknown, commit: string): string {
    return `${archiveName}: its ${Resources.commitField} is ${found === undefined ? Resources.missingText : JSON.stringify(found)}, not "${commit}"; ` +
      `a release builds its archives from a clean clone of the commit, which each records as its ${Resources.commitField}.`;
  }

  public static formatArchiveManifestContext(archiveName: string): string {
    return `${archiveName} ${Resources.manifestEntryName}`;
  }

  public static formatArchiveManifestMissing(archiveName: string): string {
    return `${archiveName} has no ${Resources.manifestEntryName}.`;
  }

  public static formatArchiveMarkedPrivate(archiveName: string): string {
    return `${archiveName}: is marked private, so npm would refuse to publish it.`;
  }

  public static formatArchiveMissing(folder: string, archiveName: string): string {
    return `${folder} lacks ${archiveName}.`;
  }

  public static formatArchiveModuleFileInvalid(archiveName: string): string {
    return `${archiveName}'s ${Resources.moduleEntryName} is not a JSON object.`;
  }

  public static formatArchiveModuleFileMissing(archiveName: string): string {
    return `${archiveName} exports the module's parts but lacks module.json at its root.`;
  }

  public static formatArchiveName(name: string, version: string): string {
    return `${name.replace(Resources.scopePattern, Resources.scopeReplacement)}-${version}${Resources.archiveExtension}`;
  }

  public static formatArchiveOutsideScope(archiveName: string, name: string, scope: string): string {
    return `${archiveName}: ${name} is outside the scope ${scope}.`;
  }

  public static formatArchivePeerNotOptional(archiveName: string, peer: string): string {
    return `${archiveName} doesn't mark its peer ${peer} optional, so an app's root install would take a second copy.`;
  }

  public static formatArchivePinInvalid(archiveName: string, name: string, pin: unknown, field: string, isRanged: boolean): string {
    return `${archiveName} names ${name} at ${String(pin)} in ${field}, not at one exact version${isRanged ? Resources.rangeAlternative : ''}.`;
  }

  public static formatArchiveUnexpected(folder: string, fileName: string, version: string): string {
    return `${folder} holds ${fileName}, which is not a package's archive at ${version}.`;
  }

  public static formatArchiveUnreadable(archive: string): string {
    return `${archive} could not be read as a gzipped archive.`;
  }

  public static formatBases(names: readonly string[]): string {
    return `extends ${names.join(Resources.listSeparator)}`;
  }

  public static formatCatalogProblem(title: string, problem: string): string {
    return `${title}: ${problem}`;
  }

  public static formatCatalogVerdict(title: string, verdict: string): string {
    return `${title}: ${verdict}`;
  }

  public static formatCdkCopiesFound(folder: string, count: number): string {
    return `${folder}/ holds ${count} copies of ${Resources.cdkPackage}, so the UI kit's overlays and focus handling and the app's would run from different ones:\n`;
  }

  public static formatCdkCopy(version: string, folder: string): string {
    return `  ${version} at ${folder}\n`;
  }

  public static formatCdkCopyFound(folder: string): string {
    return `Found one copy of ${Resources.cdkPackage} in ${folder}/.\n`;
  }

  public static formatCdkCopyMissing(folder: string): string {
    return `npm ls found no ${Resources.cdkPackage} in ${folder}/, so the check read nothing.\n`;
  }

  public static formatCdkListFailed(folder: string, code: string, summary: string): string {
    return `"${Resources.npmCommand} ${Resources.cdkListArguments.join(" ")}" in ${folder}/ failed (${code}): ${summary}`;
  }

  public static formatCdkListUnreadable(folder: string, output: string): string {
    return `"${Resources.npmCommand} ${Resources.cdkListArguments.join(" ")}" in ${folder}/ gave no list to read: ${output}`;
  }

  public static formatCompiledMissing(folder: string): string {
    return `${folder} doesn't exist; the module's TypeScript build writes it.`;
  }

  public static formatConstructorPath(path: string): string {
    return Resources.formatExportPath(path, Resources.constructorPath);
  }

  public static formatCoreBuildOutsideRange(name: string, pin: string, desktopCore: string): string {
    return `The module builds against ${name} ${pin}, outside module.json's ${Resources.desktopCoreField} ${desktopCore}.`;
  }

  public static formatCorePeerDiffers(archiveName: string, name: string, pin: unknown, field: string, desktopCore: string): string {
    return `${archiveName} names ${name} at ${String(pin)} in ${field}, not at module.json's ${Resources.desktopCoreField}, ${desktopCore}.`;
  }

  public static formatDesktopCoreRangeInvalid(archiveName: string, found: unknown): string {
    return `${archiveName}'s ${Resources.moduleEntryName} names ${Resources.desktopCoreField} ${found === undefined ? Resources.nothingText : JSON.stringify(found)}, ` +
      "not a range of the form >=<lowest> <first refused>.";
  }

  public static formatDesktopCoreRangesDiffer(ranges: readonly string[]): string {
    return `The archives' module.json files name different ${Resources.desktopCoreField} ranges, ${ranges.join(" and ")}; the repository's modules build against one.`;
  }

  public static formatDiagnostic(code: number, message: string): string {
    return `TS${code}: ${message}`;
  }

  public static formatEntryId(id: string, entryName: string): string {
    return `${id}-${entryName}`;
  }

  public static formatEntryNoExports(file: string): string {
    return `${file} exports no entries, so its API cannot be checked.`;
  }

  public static formatEntryNotDeclarations(file: string, subpath: string, target: string): string {
    return `${file} exports ${subpath} as ${target}, which is not a src/api/<entry>.ts file beside its src/api/<entry>.d.ts, so it cannot be checked.`;
  }

  public static formatEntryProject(directory: string, entryName: string): string {
    return `${directory}/${entryName}`;
  }

  public static formatEntryTitle(directory: string, subpath: string): string {
    return `${directory} (${subpath})`;
  }

  public static formatEntryUnreadable(file: string): string {
    return `${file} could not be read as JSON, so the entries whose declarations are checked are unknown.`;
  }

  public static formatEnumDetail(value: string | number | undefined): string {
    return `= ${JSON.stringify(value)}`;
  }

  public static formatExampleFile(declarations: string, line: number): string {
    return `${declarations.slice(0, -Resources.declarationExtension.length)}.example-${line}${Resources.sourceExtension}`;
  }

  public static formatExampleProblem(file: string, line: number, message: string): string {
    return `${file}:${line}: ${message}`;
  }

  public static formatExportPath(path: string, name: string): string {
    return `${path}.${name}`;
  }

  public static formatExportSourceInvalid(file: string, subpath: string): string {
    return `${file}'s export ${subpath} must name a ${Resources.sourceExtension} source.`;
  }

  public static formatExportsInvalid(file: string): string {
    return `${file}'s ${Resources.exportsField} must map each subpath to a source.`;
  }

  public static formatFieldContext(context: string, key: string): string {
    return `${context}.${key}`;
  }

  public static formatFieldNotObject(owner: string, field: string): string {
    return `${owner}'s ${field} must be an object.`;
  }

  public static formatFirstMajorRefused(major: number): string {
    return `${major}.0.0`;
  }

  public static formatFirstMinorRefused(minor: number): string {
    return `0.${minor}.0`;
  }

  public static formatGitFailed(gitArguments: readonly string[], exitCode: number | null, errorOutput: string): string {
    return `"${Resources.gitCommand} ${gitArguments.join(" ")}" failed with exit code ${exitCode}: ${errorOutput}`;
  }

  public static formatGitHubObjectExpected(context: string): string {
    return `${context} must be an object.`;
  }

  public static formatGitHubTextExpected(context: string, key: string): string {
    return `${Resources.formatFieldContext(context, key)} must be text.`;
  }

  public static formatImplicitConstructor(prefix: string): string {
    return `${prefix}${Resources.implicitConstructor}`;
  }

  public static formatJsonObjectRequired(file: string): string {
    return `${file} must be a JSON object.`;
  }

  public static formatJsonObjectUnreadable(context: string): string {
    return `${context} is not a JSON object.`;
  }

  public static formatListedCopy(source: string, name: string, entry: string): string {
    return `${source}\t${name}\t${entry}\n`;
  }

  public static formatManifestOwnPinInvalid(description: string, name: string, field: string): string {
    return `${description} must name ${name} at ${Resources.ownPin} in ${field}, which packing sets to the module's version.`;
  }

  public static formatMemberPath(path: string, name: string): string {
    return `${path}#${name}`;
  }

  public static formatNoDeclarations(declarations: string): string {
    return `no declarations at ${declarations}`;
  }

  public static formatNotModule(file: string): string {
    return `${file} is not an ES module of the project.`;
  }

  public static formatPartNoldovaPinned(folder: string, name: string, field: string): string {
    return `${folder}/${Resources.manifestFile} pins ${name} in ${field}; the root manifest pins every @noldova package the parts build and test against, once, so moving one to its newest version leaves no older copy under a part's folder.`;
  }

  public static formatManifestPinInvalid(description: string, name: string, field: string): string {
    return `${description} must pin ${name} at an exact version in ${field}.`;
  }

  public static formatModuleContributionInvalid(kind: string, name: string, id: string): string {
    return `module.json's ${kind} entry ${name} must have the form ${id}.<camelCaseName>.`;
  }

  public static formatModuleDependencyInvalid(dependency: string): string {
    return `module.json names an invalid dependency: ${dependency}.`;
  }

  public static formatModuleDependencyVersionInvalid(dependency: string): string {
    return `module.json must name ${dependency} at an exact version in dependencies.`;
  }

  public static formatModuleKindUnknown(kind: string): string {
    return `module.json contributes an unknown kind: ${kind}.`;
  }

  public static formatModuleListInvalid(field: string): string {
    return `module.json's ${field} must be a list of names.`;
  }

  public static formatModuleListRepeats(field: string): string {
    return `module.json's ${field} lists a name twice.`;
  }

  public static formatModulePartFolderMissing(part: string, folder: string): string {
    return `module.json's part ${part} has no folder at ${folder}.`;
  }

  public static formatModulePartUnknown(part: string): string {
    return `module.json names an unknown part: ${part}.`;
  }

  public static formatModuleTextBlank(field: string): string {
    return `module.json's ${field} must be text that is not blank.`;
  }

  public static formatModuleVersionDiffers(file: string, found: string, version: string): string {
    return `${file} has the version ${found}; the module's packages are at ${Resources.versionFile}'s version, ${version}.`;
  }

  public static formatNoCoverageGate(metric: string): string {
    return `--coverage.thresholds.${metric}=0`;
  }

  public static formatObjectRequired(path: string): string {
    return `${path} must hold a JSON object.`;
  }

  public static formatOwnPinInvalid(file: string, name: string, pin: string): string {
    return `${file} pins ${name} at ${pin}; it names the module's own packages at ${Resources.ownPin}, which packing sets to the module's version.`;
  }

  public static formatPackFailed(packageName: string, exitCode: number | null, output: string): string {
    return `Packing ${packageName} failed with exit code ${exitCode}:\n${output}`;
  }

  public static formatCompileFailed(project: string, exitCode: number): string {
    return `Compiling ${project} failed with exit code ${exitCode}.`;
  }

  public static formatArchiveInstallFailed(exitCode: number | null, output: string): string {
    return `Installing the packed archives from ${Resources.archivesFolder} failed with exit code ${exitCode}:\n${output}`;
  }

  public static formatPackageCorePeerDiffers(name: string, desktopCore: string): string {
    return `The package's manifest must name ${name} at module.json's ${Resources.desktopCoreField}, ${desktopCore}, in ${Resources.peersField}.`;
  }

  public static formatPackageNameMissing(file: string): string {
    return `${file} has no name.`;
  }

  public static formatPackagePeerPinInvalid(name: string, isRanged: boolean): string {
    return `The package's manifest must pin ${name} at an exact version${isRanged ? Resources.peerRangeAlternative : ''} in ${Resources.peersField}.`;
  }

  public static formatPackagePrivate(file: string): string {
    return `${file} is private, so it can't be packed for publishing.`;
  }

  public static formatPeerUndeclared(name: string, file: string): string {
    return `The window part imports ${name}, which ${file} doesn't declare as a peer.`;
  }

  public static formatPinMissing(name: string, file: string): string {
    return `The window part imports ${name}, which ${file} doesn't pin.`;
  }

  public static formatPrivateConstructor(prefix: string): string {
    return `private ${prefix}${Resources.implicitConstructor}`;
  }

  public static formatProcessNotStarted(command: string): string {
    return `"${command}" could not start.`;
  }

  public static formatProcessOutputTooLong(command: string, limit: number): string {
    return `"${command}" wrote more than ${limit} bytes.`;
  }

  public static formatProcessTimedOut(command: string, timeout: number): string {
    return `"${command}" did not finish within ${timeout} ms.`;
  }

  public static formatProgramUnreadable(projectFile: string, problems: readonly string[]): string {
    return `TypeScript could not read ${projectFile}:${Resources.lineEnd}${problems.join(Resources.lineEnd)}`;
  }

  public static formatProjectJson(project: unknown): string {
    return `${JSON.stringify(project, null, Resources.jsonIndent)}${Resources.lineEnd}`;
  }

  public static formatRange(lowest: string, refused: string): string {
    return `>=${lowest} <${refused}`;
  }

  public static formatReadFailed(path: string, error: unknown): string {
    return `Could not read ${path}: ${String(error)}`;
  }

  public static formatPartPinNotAtRoot(description: string, name: string, pin: string): string {
    return `${description} pins ${name} at ${pin}, but the root manifest's devDependencies don't pin it at that version; the root installs every package the parts build with.`;
  }

  public static formatRootDependencyPinned(name: string): string {
    return `${name} is pinned in the root manifest's dependencies; the package that runs with it pins it, and the root pins only its tools.`;
  }

  public static formatSignature(visibility: string, prefix: string, typeParameters: string, parameters: readonly string[], returned: string): string {
    return `${visibility}${prefix}${typeParameters}(${parameters.join(Resources.listSeparator)}): ${returned}`;
  }

  public static formatSignaturePath(path: string, index: number): string {
    return `${path}(${index})`;
  }

  public static formatSurfaceDiffers(path: string, implemented: string, declared: string): string {
    return `${path}: the implementation has ${implemented}; the declarations have ${declared}`;
  }

  public static formatSurfaceMissing(path: string, implemented: string): string {
    return `${path}: missing from the declarations; the implementation has ${implemented}`;
  }

  public static formatSurfaceUnimplemented(path: string, declared: string): string {
    return `${path}: declared but not implemented; the declarations have ${declared}`;
  }

  public static formatTakesNoOtherOption(option: string): string {
    return `${option} takes no other option.`;
  }

  public static formatTestOptionsRefused(unknown: readonly string[]): string {
    return `npm test takes ${Resources.testOptions.join(" and ")}, then any test files, not ${unknown.join(", ")}.`;
  }

  public static formatNodeTypes(version: string): string {
    return `${Resources.nodeTypesPackage}@${version}`;
  }

  public static formatShellTag(shell: string): string {
    return `[${shell}]`;
  }

  public static formatShellTestNotPassed(shell: string, name: string, status: string): string {
    return `${shell}: "${name}" is ${status}; this job installs ${shell}, so each test tagged ${Resources.formatShellTag(shell)} runs and passes.`;
  }

  public static formatShellUntested(shell: string): string {
    return `${shell}: no test tagged ${Resources.formatShellTag(shell)} passed; this job installs ${shell} to test it.`;
  }

  public static formatShellTestMissing(shell: string, file: string, title: string): string {
    return `${shell}: "${title}" of ${file} isn't in the report; a renamed, moved or removed test also changes Resources.requiredShellTests.`;
  }

  public static formatShellTestUnlisted(shell: string, file: string, title: string): string {
    return `${shell}: "${title}" of ${file} isn't in Resources.requiredShellTests, so nothing would notice if it went; add it there.`;
  }

  public static formatTimingReport(name: string, run: number): string {
    return `${name}-run-${run}.json`;
  }

  public static formatSpecMedian(file: string, median: number, tests: number, isOver: boolean, isAccepted: boolean, factor: number): string {
    const over: string = isAccepted
      ? `, over the ${Resources.specMedianBudget} ms the bar sets, which README.md accepts`
      : `, over the ${Resources.specMedianBudget} ms the bar sets, by more than ${factor} times; make it faster, or have a maintainer accept it in README.md, Spec files over a 100 ms median test`;
    return `${!isOver ? "ok" : isAccepted ? "accepted" : "OVER"} ${file}: median test ${median.toFixed(1)} ms over ${tests} tests${isOver ? over : Resources.empty}.`;
  }

  public static formatNothingTimed(report: string): string {
    return `The timing report ${report} names no test file with its times, so it measured nothing; Vitest's JSON report form may have changed.`;
  }

  public static formatTimingListMissing(header: string): string {
    return `README.md has no table headed "${header}", so the check can't tell which slow files are accepted.`;
  }

  public static formatSlowComponentTest(file: string, title: string, duration: number): string {
    return `  slow: ${file} "${title}" took ${Math.round(duration)} ms; README.md, Component tests over 1 second, gives its spec's cause.`;
  }

  public static formatTypeAliasDetail(parameters: string, type: string): string {
    return `${parameters} = ${type}`;
  }

  public static formatTypeParameterConstraint(type: string): string {
    return ` extends ${type}`;
  }

  public static formatTypeParameterDefault(type: string): string {
    return ` = ${type}`;
  }

  public static formatTypeParameters(descriptions: readonly string[]): string {
    return `<${descriptions.join(Resources.listSeparator)}>`;
  }

  public static formatUnitFileTiming(file: string, time: number, isAccepted: boolean): string {
    return `${isAccepted ? "accepted" : "OVER"} ${file}: ${Math.round(time)} ms, over the ${Resources.unitFileBudget} ms a unit test file may take${isAccepted ? ", which README.md accepts" : "; make it faster, or have a maintainer accept it in README.md, Test files over 1 second"}.`;
  }

  public static formatTimingSummary(slowFiles: number, slowSpecs: number, factor: number): string {
    return `Timing check: ${slowFiles} unit test files over ${Resources.unitFileBudget} ms and not accepted, ${slowSpecs} spec files over a ${Resources.specMedianBudget} ms median test. Each time is the median of ${Resources.timingRuns} runs, so one run slowed by a busy machine doesn't decide it, and a time counts as over only past ${factor} times its bar; this check is apart from npm test, since its pass condition is a time.`;
  }

  public static formatTimingFactorInvalid(value: string): string {
    return `${Resources.timingFactorVariable} is "${value}", but it must be a number of times the bar, 1 or more.`;
  }

  public static formatTestFileSlow(file: string, time: number): string {
    return `${file}: ${Math.round(time)} ms, over the ${Resources.unitFileBudget} ms a unit test file may take; npm run test:timing decides, from the median of several runs.`;
  }

  public static formatTestTimesChecked(files: number, over: number, accepted: number): string {
    return `Timed ${files} test files: ${over} took over ${Resources.unitFileBudget} ms in this run, ${accepted} of them accepted in README.md; this run reports times only, and npm run test:timing checks them.`;
  }

  public static formatShellTested(shell: string, tests: number): string {
    return `${shell}: ${tests} tests passed.`;
  }

  public static formatArchiveAgeChecked(packages: number): string {
    return `Checked that the archives of ${packages} packages are newer than what they pack.`;
  }

  public static formatArchiveAgeMissing(archive: string): string {
    return `${archive} is missing; run npm run build, since the tests use the installed archives.`;
  }

  public static formatArchiveAgeStale(archive: string, file: string): string {
    return `${file} changed after ${archive} was packed; run npm run build, since the tests use the installed archives.`;
  }

  public static formatArchiveAgeVersionMissing(file: string): string {
    return `${file} has no version, so the archives to check can't be named.`;
  }

  public static formatArchiveAgeNameMissing(file: string): string {
    return `${file} has no name, so its archive can't be named.`;
  }

  public static formatTestWaitChecked(testFiles: number, listed: number): string {
    return `Checked ${testFiles} test files for fixed pauses; ${listed} may pause.`;
  }

  public static formatTestWaitPause(file: string, line: number): string {
    return `${file}:${line}: pauses for a fixed time; wait for the event or the promise instead, or list the file in ${Resources.readmeFile}, Fixed pauses, with its reason.`;
  }

  public static formatTestWaitDefaultLimit(file: string, line: number): string {
    return `${file}:${line}: waits on its 1-second default; pass a limit, such as { timeout: SpecWait.milliseconds }.`;
  }

  public static formatTestWaitStale(line: number, file: string): string {
    return `${Resources.readmeFile}:${line}: lists ${file}, which no longer pauses for a fixed time; remove its row.`;
  }

  public static formatToolNameInvalid(name: string, prefix: string): string {
    return `module.json's tools entry ${name} must be a snake_case name of at most 64 characters starting with ${prefix}.`;
  }

  public static formatToolPrefix(id: string): string {
    return `${id.replaceAll(Resources.moduleIdSeparator, Resources.toolNameSeparator)}${Resources.toolNameSeparator}`;
  }

  public static formatValueDetail(type: string): string {
    return `: ${type}`;
  }

  public static formatVersionMissing(file: string): string {
    return `${file} has no version.`;
  }

  public static formatVersionPlaceholderMissing(file: string, found: string): string {
    return `${file} has the version ${found}; it writes ${Resources.versionPlaceholder}, which packing sets to ${Resources.versionFile}'s version.`;
  }

  public static readonly peerInstallArguments: readonly string[] = ["install", "--no-save", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error"];
  public static readonly peerViewCommand: string = "view";
  public static readonly peerVersionsField: string = "versions";
  public static readonly peerJsonOption: string = "--json";
  public static readonly peerScopePrefix: string = `${Resources.scope}${Resources.posixSeparator}`;
  public static readonly missingCode: string = "ENOENT";
  public static readonly rootPinFields: readonly string[] = [Resources.dependenciesField, Resources.devDependenciesField];
  public static readonly rootManifestContext: string = "The root package.json";

  public static formatPackageSpec(name: string, version: string): string {
    return `${name}@${version}`;
  }

  public static formatPeerMoved(packageName: string, version: string): string {
    return `Moved ${packageName} to ${version}, the newest published version inside the packages' peer ranges.`;
  }

  public static formatPeerMoveFailed(exitCode: number | null, output: string): string {
    return `Installing the newest peers inside their ranges at the root failed with exit code ${exitCode}:\n${output}`;
  }

  public static formatPeerNotMoved(packageName: string, installed: string, version: string): string {
    return `The root's node_modules holds ${packageName} ${installed} after the move, not ${version}.`;
  }

  public static formatPeerVersionsUnread(packageName: string, exitCode: number | null, output: string): string {
    return `npm view ${packageName} versions failed with exit code ${exitCode}:\n${output}`;
  }

  public static formatPeerVersionsNotJson(packageName: string, output: string): string {
    return `npm view ${packageName} versions gave output that is not JSON:\n${output}`;
  }

  public static formatPeerManifestUnreadable(packageName: string, file: string): string {
    return `The root's node_modules holds no readable manifest of ${packageName} after the move: ${file} is missing or not JSON.`;
  }

  public static formatPeerNoCommonVersion(packageNames: readonly string[]): string {
    return `npm view gives no version that ${packageNames.join(", ")} have all published inside the packages' peer ranges.`;
  }

  public static formatPeerNoVersion(packageName: string, ranges: readonly string[]): string {
    return `npm view gives no published version of ${packageName} inside ${ranges.join(" and ")}.`;
  }

  public static formatPeerRangeInvalid(file: string, packageName: string, taken: string): string {
    return `${file} takes the peer ${packageName} at ${taken}, not ">=<lowest version> <first version refused>" with the lowest version below the first refused.`;
  }
}
