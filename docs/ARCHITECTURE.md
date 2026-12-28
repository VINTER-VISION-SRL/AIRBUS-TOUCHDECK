# Architecture

TouchDeck is one Node.js process on the simulator PC and one web page on each tablet.
Nothing leaves the local network.

```
 tablet browser ──HTTP + WebSocket──▶ TouchDeck server (PC) ──SimConnect──▶ MSFS 2024
   src/ui            JSON messages      src/server, src/core      src/bridge
```

The simulator is the only source of truth. The tablet never shows a position the simulator has not reported.

## Layers

| Layer             | Folder                     | Knows about                            | Must not know about                                    |
| ----------------- | -------------------------- | -------------------------------------- | ------------------------------------------------------ |
| Tablet UI         | `src/ui`                   | sections, pages, control types, states | variables, events, SimConnect, aircraft names in logic |
| Contract          | `src/shared/protocol.ts`   | messages between UI and server         | anything else                                          |
| Core              | `src/core`                 | mappings, session, detection, log      | SimConnect, HTTP                                       |
| Aircraft adapters | `config/aircraft/<family>` | what each control reads and writes     | code: they are data                                    |
| Simulator bridge  | `src/bridge`               | SimConnect                             | controls, UI                                           |
| Server            | `src/server`               | HTTP, WebSocket, options               | mappings, SimConnect                                   |
| Mock simulator    | `src/mock`                 | SimConnect wire protocol, adapters     | the rest of the app                                    |

There is no `if (aircraft === …)` outside the adapter data.

## Data flow

Command: the tablet sends `cmd {n, epoch, id, op, value}` → `Session.command` checks the epoch, the control and the
value → `Control.plan` turns it into simulator actions → `Bridge.execute` sends them → the simulator reports new values
→ `Session` sees the wanted state and answers `ack {confirmed: true}`. If the state never arrives, the tablet gets
`NO_RESPONSE` and keeps showing the real position.

State: the bridge reports only changed variables → `Session` recomputes only the controls that read them → every tablet
gets one `state` message with only the controls that changed.

## Aircraft adapters

`config/aircraft/<family>/aircraft.json` holds the variants, how to recognise them, one example of what the simulator
reports for each, and the page layout.
`config/aircraft/<family>/controls.json` holds the controls. The format is described in [CONTROL_MODEL.md](CONTROL_MODEL.md),
and adding a family in [ADDING_AIRCRAFT.md](ADDING_AIRCRAFT.md).

`src/core/mapping.ts` compiles the data once at start. A control with a mistake is reported and left out.
A family is left out only when one of its files cannot be understood; the others load.

## Session (`src/core/session.ts`)

- One command lane per control. Repeated `set` commands collapse to the latest, `inc`/`dec` counts add up. Plain keys
  share one lane with their panel, so that what is typed arrives in that order. No more than five seconds of work can
  wait in one lane; a command beyond that is refused.
- Every aircraft load gets a new `epoch`. A command that carries an old epoch is refused with `STALE_AIRCRAFT`, and the
  rest of a running sequence never goes to another aircraft. This rests on the simulator, which announces the change. If
  it did not, the bridge would see the new aircraft only when it asks, up to about five seconds later.
- An aircraft must match exactly one variant. No match, or more than one, gives `AIRCRAFT_UNSUPPORTED`; the user may then
  pick a layout by hand. A recognised aircraft cannot be overridden.
- A lost link cancels everything that is waiting. The last layout stays on the tablets, disabled, while reconnecting. A
  button that was held down is let go when the same aircraft is ready again. A sequence that was in a `wait:` is not
  repeated, but what stands after the `wait:` is then sent, once and without pauses, because it lets the button go. The
  same happens when TouchDeck stops.
- The link also counts as lost when the simulator has not answered for about 30 seconds, although the connection is
  still open.
- With every aircraft the session also reads `A:SIM ON GROUND,Bool`. It belongs to no control and no tablet hears of it;
  verify mode uses it, because it moves controls only on the ground.

| State                   | Meaning                                                                                         |
| ----------------------- | ----------------------------------------------------------------------------------------------- |
| `DISCONNECTED`          | the server is stopped                                                                           |
| `CONNECTING`            | looking for the simulator                                                                       |
| `CONNECTED`             | simulator found, no aircraft loaded                                                             |
| `RECONNECTING`          | the link dropped a moment ago                                                                   |
| `SIMULATOR_UNAVAILABLE` | the simulator is not running; retrying in the background                                        |
| `AIRCRAFT_UNSUPPORTED`  | an aircraft is loaded that no adapter recognises                                                |
| `AIRCRAFT_LOADING`      | aircraft recognised, waiting for its first values; after 30 seconds the message says what to do |
| `AIRCRAFT_READY`        | controls are live                                                                               |

The tablet adds one state of its own, "no link to the TouchDeck server", which the server cannot report.

## Server (`src/server`)

- `main.ts` loads the adapters and wires bridge, session and gateway together.
- `options.ts` reads the command line and `touchdeck.json`.
- `gateway.ts` serves the built UI, the `/connect` page with QR codes, the pictures of the MCDU at `/api/mcdu`, and the
  WebSocket at `/ws`.
- `mcdu.ts` takes those pictures with a small helper, `mcdu-window.cs`, which the PowerShell of Windows compiles. It runs
  only while a tablet looks at an MCDU, and it sees only windows of the simulator, never the main one.
- `messages.ts` checks every message from a tablet before anything else sees it.
- `network.ts` lists the addresses a tablet can use and decides which `Host` names are accepted.
- `verify.ts` is the conversation of `--verify` in the terminal. It operates the controls of the loaded aircraft with
  the code in `src/core/verify.ts` and writes a report. The gateway does not run during a check, so no tablet can
  connect.
- Every `Session` message goes to every tablet. A new tablet first gets `hello`, then `session.snapshot()`.
- Buttons that a tablet holds down (`press` without `release`) are released when that tablet disconnects.
- Log entries go only to tablets that asked for them (`debug {on: true}`).

Default port: **8320**. Options: `--port`, `--mock [variant]`, `--sim-host`, `--sim-port`, `--verify`, `--debug`,
`--no-open`, `--help`, `--version`. `--sim-host` and `--sim-port` must be given together.

The same names work in an optional `touchdeck.json` in the folder that holds `src` and `config`: the project folder, or
`app` in the Windows package. The command line wins over the file. Verify mode writes its reports to `reports` in the
same folder.

### Trust boundary

TouchDeck has no accounts: anyone on the same network can use it, like a physical panel in the room. What the server
does check is listed in [SECURITY.md](../SECURITY.md): the `Origin` and `Host` headers (so a web page on the internet
cannot reach the simulator through the user's browser), message size and rate, and the shape of every message.

## Mock simulator (`src/mock`)

`--mock` starts a small server that speaks the SimConnect wire protocol on 127.0.0.1 and points the real bridge at it.
The app therefore runs the same code with the mock as with the simulator. The mock announces itself, `hello.mode` is
`mock`, and the tablet shows a permanent MOCK SIMULATOR banner. Mock results never count as simulator verification.

## Windows package

`npm run package` builds a folder that runs without installing anything: the official, unmodified `node.exe`, the
TypeScript sources, `config/`, the built tablet page, the runtime dependencies in their own `node_modules`, the licences
and `TouchDeck.cmd`. Nothing is compiled or bundled into the program, so a user can read and correct every file, and the
LGPL library stays replaceable. See [LICENSE_DECISION.md](LICENSE_DECISION.md).

## Decisions

| Decision                                      | Why                                                                                                                         | Rejected                                                        |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Node.js + TypeScript for everything on the PC | one language for server and tablet, runs without a compiler step in development, a pure JavaScript SimConnect client exists | C#/.NET (needs Windows to build and test), Python (AGPL client) |
| Web page as the tablet app                    | works on iPad and Android with nothing to install                                                                           | native apps                                                     |
| No UI framework                               | hundreds of controls that each update alone; a control is a few DOM nodes                                                   | React and similar                                               |
| Adapters as JSON                              | adding or fixing a control needs no code, and a wrong name cannot run code                                                  | adapter classes                                                 |
| Mock at protocol level                        | tests cover the real bridge                                                                                                 | a second bridge implementation                                  |
