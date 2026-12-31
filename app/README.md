# Noldova Terminal app

**Scope:** The app that runs Terminal's module on Noldova Desktop, `app/`, started in development.

## What it is

`app/` is a project of its own: its `package.json` declares the app under `desktop`, as Noldova Desktop's [BUILD.md](https://github.com/noldova-com/desktop/blob/main/documents/BUILD.md#an-apps-inputs) says, and lists this repository's `@noldova/terminal` as its one module, a module from a package, as Noldova Desktop's [MODULES.md](https://github.com/noldova-com/desktop/blob/main/documents/MODULES.md#modules-from-packages) says.
It installs Noldova Desktop's packages and `@noldova/desktop.build` at exact versions from the registry, and Terminal's packages from the checkout's build at the version it pins, `version.json`'s, and `@noldova/desktop.build` builds and starts it from those.
`src/noldova.terminal.window.app/` is the window app, the npm workspace `package.json` names: its entry, `src/main.ts`, starts the window with what the build generates in `_build/generated/`.
`tsconfig-base.json` holds the strict TypeScript options the window app's `tsconfig.json` extends; `@noldova/desktop.build` also hashes it, with `package.json` and `package-lock.json`, which `npm run lock:app` writes, into its build inputs, and fails when one is missing.
The app's program, window, dock and tray icons come from `@noldova/brand`, pinned by version: `desktop.product.icons` names the package and its `terminal` icons, which Desktop's build reads, and `assets/dictionaries` holds the spelling dictionaries Electron's spell checker reads: the en-US Hunspell dictionary from SCOWL, under the terms in `en-US-SCOWL.txt` and `HUNSPELL-DICTIONARIES-COPYING.txt` beside it.

## Starting it in development

The app takes Terminal's packages from the checkout's build, so it starts from the repository's root, after the build:

```bash
npm run build
npm start
```

That installs the app with `npm run install:app`, which also runs `npm run install:window` here, and builds it with `npm run build` here.
`npm run install:window` installs the window app's workspace, `src/noldova.terminal.window.app/`, and `npm run build` installs the module's packages into it, checks the modules' declarations, writes `_build/product.json` and the generated window sources, and builds the window into `_build/window`.
`npm start` then runs the app from that build on a copy of Electron's program that carries Noldova Terminal's name, version and icon, in `_build/development-app`.
On a Linux system that restricts unprivileged user namespaces, it prints the commands Chromium's sandbox needs instead of starting, as Noldova Desktop's [README](https://github.com/noldova-com/desktop#starting-an-app-in-development) says.

`npm run start:check`, from the root after `npm run build:app`, starts that build once on data and device folders of its own and fails unless, within 120 seconds, `noldova-desktop status` shows the terminal module `Active` and the window painted, and within 30 seconds more the module has saved a terminal that opens a tab; it then quits the app, fails when the app refuses, doesn't end within 30 seconds, ended by itself before or ends with a failure, and removes the folders once nothing of the app runs any more.

## Its lockfile

`npm run lock:app` writes `package-lock.json` from a copy of `app/`, with Terminal's packages at their archives in `_packages/` without a checksum, since each build packs them again.
`npm run relock:app` first installs the root's locked packages, moves the module's `noldovaDesktop` range to the peer range of its `package.json`, and builds Terminal's packages, so it also works right after a pin moved.
`.github/workflows/relock.yml`, which runs when a package this repository pins is released, writes the lockfile with it too, so the pull request that moves the pin keeps Terminal's packages at their archives.
`npm run install:app` refuses to install without the lockfile, when the archives are older than their sources, or when the lockfile takes one of Terminal's packages from anywhere but its archive in `_packages/` at the checkout's version, and checks after the install that the lockfile locks every package it put in `node_modules`.
