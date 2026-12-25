# Development

For people who want to change TouchDeck. To use it, read the [user guide](USER_GUIDE.md).

## Set up

You need Node.js 24.3 or newer. Only the check against the real simulator needs Windows and Microsoft Flight Simulator
2024; everything else is made to run on Windows, macOS and Linux.

```bash
git clone https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK.git
cd AIRBUS-TOUCHDECK
npm ci
```

```bash
npm run mock
```

This builds the tablet page and starts TouchDeck with the mock simulator and the A320neo. Open the printed address in a
browser. `npm start -- --mock a350-900` starts with another aircraft, `npm start` alone looks for the real simulator.

## Commands

| Command             | What it does                                                     |
| ------------------- | ---------------------------------------------------------------- |
| `npm start`         | build the tablet page, then start the server                     |
| `npm run mock`      | the same with the mock simulator                                 |
| `npm run check`     | lint, type check and all tests                                   |
| `npm run lint`      | formatting and lint rules (Biome); `npm run format` repairs them |
| `npm run typecheck` | TypeScript; nothing is compiled, Node runs the sources directly  |
| `npm test`          | unit and integration tests                                       |
| `npm run test:ui`   | the tablet page in a real browser, with a scripted server        |
| `npm run test:e2e`  | browser, server, bridge and mock simulator together              |
| `npm run package`   | the Windows folder and zip in `dist/`                            |
| `npm run matrix`    | the tables of controls in `docs/A320.md`, `A340.md`, `A350.md`   |

The browser tests use the Google Chrome that is installed on the machine. A pull request must also pass two checks that
`npm run check` leaves out: the tables of controls match the mappings, and the Windows folder can be built and started.

## Where things are

| Folder               | Content                                                  |
| -------------------- | -------------------------------------------------------- |
| `config/aircraft/`   | the aircraft: pages, controls, variables. No code        |
| `src/core/`          | mapping engine, aircraft detection, session, log         |
| `src/bridge/`        | the only code that speaks SimConnect                     |
| `src/server/`        | HTTP, WebSocket, options                                 |
| `src/ui/`            | the tablet page                                          |
| `src/mock/`          | a simulator stand-in that speaks the SimConnect protocol |
| `src/shared/`        | the messages between tablet and server                   |
| `test/`              | `unit`, `integration`, `ui`, `e2e`, fixtures             |
| `scripts/`           | build, packaging, generated documentation                |
| `docs/verification/` | check reports from the real simulator. None yet          |
| `reports/`           | new check reports from verify mode. Not in git           |

Read [ARCHITECTURE.md](ARCHITECTURE.md) first, then [CONTROL_MODEL.md](CONTROL_MODEL.md) for the aircraft data and
[UI_ARCHITECTURE.md](UI_ARCHITECTURE.md) for the tablet page.

## Rules of the code base

- Sources run without a build step, so only TypeScript syntax that can be erased is allowed: no enums, no parameter
  properties. Imports end in `.ts`.
- Aircraft knowledge belongs into `config/aircraft`. Code that asks which aircraft is loaded is a bug.
- Two runtime dependencies are enough. A new one needs a reason that a few lines of code cannot replace, and a licence
  that fits [LICENSE_DECISION.md](LICENSE_DECISION.md).
- The tablet shows only what the simulator reports.

## Work with the real simulator

Run `npm start` on the PC with MSFS 2024. To find out what a control does:

1. Tap the aircraft name on the tablet. The panel shows the aircraft title and path, the state of the link and a live
   log: what each command sent to the simulator, and which commands failed.
2. `npm start -- --verify` starts verify mode instead of the tablet server. The guided check operates one control after
   another and asks you whether the cockpit reacted. Only your "yes" gives a control the status SIMULATOR VERIFIED,
   because the simulator may accept a value under a misspelt name and report it back. See
   [TESTING.md](TESTING.md#verify-mode-test-against-the-real-aircraft).

## Package

`npm run package` puts the official, unmodified `node.exe`, the sources, the built page and the runtime dependencies into
`dist/TouchDeck`, and zips it. It works on Windows and macOS; Linux needs `bsdtar` for the zip.

It downloads `node.exe` and the licence texts of Node.js, the GPL and `qrcode-generator`, and compares each file with a
SHA-256 in `scripts/package.ts`. To change the Node.js version, change it there together with the checksums of
`node.exe` and of its licence.

`node scripts/smoke.ts dist/TouchDeck` starts the package with and without the mock simulator, opens its pages and moves
a switch. On Windows it uses the `node.exe` of the package, elsewhere your own. CI is set up to do this on Windows after
every push, in a folder with a space and an umlaut in its name, and to keep the zip file with the run.

## Release

1. Look for known security faults, because nothing reports them by itself: run `npm audit --omit=dev`, and compare
   `NODE` in `scripts/package.ts` with the newest Node.js 24 on [nodejs.org](https://nodejs.org/en/blog/release). When
   Node.js 24 gets a security release, make a new release of TouchDeck too, because the package contains Node.js.
2. Write the new version into `CHANGELOG.md`, and into `package.json` and `package-lock.json` with
   `npm version 0.2.0 --no-git-tag-version`. Commit all three.
3. Push a tag with the same version on that commit: `v0.2.0`.
4. The workflow Release runs all checks and makes a draft with the zip file and its SHA-256. Read it on GitHub and
   publish it there by hand.
