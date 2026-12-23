# Development

For people who want to change TouchDeck. To use it, read the [user guide](USER_GUIDE.md).

## Set up

You need Node.js 24 or newer. Everything except the check against the real simulator works on Windows, macOS and Linux.

```bash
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
| `npm run check`     | everything a pull request must pass                              |
| `npm run lint`      | formatting and lint rules (Biome); `npm run format` repairs them |
| `npm run typecheck` | TypeScript; nothing is compiled, Node runs the sources directly  |
| `npm test`          | unit and integration tests                                       |
| `npm run test:ui`   | the tablet page in a real browser, with a scripted server        |
| `npm run test:e2e`  | browser, server, bridge and mock simulator together              |
| `npm run package`   | the Windows folder and zip in `dist/`                            |

The browser tests use the Chrome that is installed on the machine.

## Where things are

| Folder             | Content                                                  |
| ------------------ | -------------------------------------------------------- |
| `config/aircraft/` | the aircraft: pages, controls, variables. No code        |
| `src/core/`        | mapping engine, aircraft detection, session, log         |
| `src/bridge/`      | the only code that speaks SimConnect                     |
| `src/server/`      | HTTP, WebSocket, options                                 |
| `src/ui/`          | the tablet page                                          |
| `src/mock/`        | a simulator stand-in that speaks the SimConnect protocol |
| `src/shared/`      | the messages between tablet and server                   |
| `test/`            | `unit`, `integration`, `ui`, `e2e`, fixtures             |
| `scripts/`         | build, packaging, generated documentation                |

Read [ARCHITECTURE.md](ARCHITECTURE.md) first, then [CONTROL_MODEL.md](CONTROL_MODEL.md) for the aircraft data and
[UI_ARCHITECTURE.md](UI_ARCHITECTURE.md) for the tablet page.

## Rules of the code base

- Sources run without a build step, so only TypeScript syntax that can be erased is allowed: no enums, no parameter
  properties. Imports end in `.ts`.
- Aircraft knowledge belongs into `config/aircraft`. Code that asks which aircraft is loaded is a bug.
- Three runtime dependencies are enough. A new one needs a reason that a few lines of code cannot replace, and a licence
  that fits [LICENSE_DECISION.md](LICENSE_DECISION.md).
- The tablet shows only what the simulator reports.

## Work with the real simulator

Run `npm start` on the PC with MSFS 2024. To find out what a control does:

1. Tap the aircraft name on the tablet. The panel shows the aircraft title and path, the state of the link and a live
   log of every command and its result.
2. `npm start -- --verify` operates the safe controls one by one, reads them back, restores them and writes a report.
   Only this makes a control count as simulator verified. See [TESTING.md](TESTING.md).

## Package

`npm run package` puts the official, unmodified `node.exe`, the sources, the built page and the runtime dependencies into
`dist/TouchDeck`, and zips it. It downloads Node.js from nodejs.org and checks its SHA-256. To change the Node.js version,
change version and checksum in `scripts/package.ts` together.
