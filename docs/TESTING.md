# Testing

Two different questions, two different answers:

- **Does TouchDeck work?** Automated tests answer that on every change, without a simulator.
- **Is a mapping right for the real aircraft?** Only a run against Microsoft Flight Simulator 2024 answers that.

## Status words

| Word                  | Meaning                                                                           |
| --------------------- | --------------------------------------------------------------------------------- |
| `IMPLEMENTED`         | the control exists in the mapping and on the tablet                               |
| `UNIT TESTED`         | its rules are covered by a unit test                                              |
| `INTEGRATION TESTED`  | moved in both directions through the real bridge and the mock simulator           |
| `SIMULATOR VERIFIED`  | moved in the real aircraft by verify mode or by a person following [QA.md](QA.md) |
| `PARTIALLY SUPPORTED` | only reading or only writing works                                                |
| `BLOCKED`             | the aircraft offers no way to do it                                               |
| `UNKNOWN`             | nobody has found out yet                                                          |

A green test run never makes a control `SIMULATOR VERIFIED`. The mock simulator derives its reactions from the same
mapping that is being tested: it proves the path from the tablet to the simulator and back, not the names in the mapping.

## Automated tests

| Level       | Command            | Covers                                                                                                     |
| ----------- | ------------------ | ---------------------------------------------------------------------------------------------------------- |
| Unit        | `npm test`         | mapping engine, aircraft detection, session, options, addresses, message validation, mock aircraft         |
| Integration | `npm test`         | bridge against the mock simulator, every control of every aircraft in both directions, reconnects, gateway |
| Tablet page | `npm run test:ui`  | touch, drag, guards, navigation, every control type, connection states, screen sizes                       |
| End to end  | `npm run test:e2e` | a browser operating the whole application, and cockpit changes arriving in the browser                     |

`npm run check` runs all of them plus lint and type check. GitHub Actions does the same on Windows and Linux, builds the
Windows package and starts it once.

The integration tests find the aircraft in `config/aircraft` by themselves. A new control is tested as soon as it is in
the mapping:

| Question                                                                    | Test                                   |
| --------------------------------------------------------------------------- | -------------------------------------- |
| Has every readable control a position after loading?                        | `test/integration/controls.test.ts`    |
| Does every operation reach the simulator and come back as the new position? | `test/integration/controls.test.ts`    |
| Does a change in the cockpit reach the tablet?                              | `test/integration/controls.test.ts`    |
| Simulator starts late, crashes, returns; aircraft reloads, changes, unloads | `test/integration/reliability.test.ts` |
| Can a command for one aircraft reach another one?                           | `test/integration/reliability.test.ts` |
| Are unsupported controls marked and refused?                                | unit and tablet page tests             |

## Verify mode: test against the real aircraft

On the PC with the simulator:

1. Load a supported aircraft, parked, engines off.
2. Run `TouchDeck.cmd --verify` (from the sources: `npm start -- --verify`).
3. TouchDeck moves each safe control, waits for the aircraft to report the new position, and puts it back. Controls with
   consequences, such as fire handles and engine masters, are skipped and listed.
4. The report is written to the `reports` folder. Attach it to an issue or a pull request.

The matrices in [A320.md](A320.md), [A340.md](A340.md) and [A350.md](A350.md) are generated from the mappings and from
these reports.

Verify mode cannot see whether the right switch moved: it only knows that the variable changed. The checklists in
[QA.md](QA.md) cover that with human eyes.
