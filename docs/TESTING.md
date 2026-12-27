# Testing

Two different questions, two different answers:

- **Does TouchDeck work?** Automated tests answer that on every change, without a simulator.
- **Is a mapping right for the real aircraft?** Only a person who watches the cockpit in Microsoft Flight Simulator 2024
  can answer that. [QA.md](QA.md) leads that person through it, step by step.

The status of every control in [A320.md](A320.md), [A340.md](A340.md) and [A350.md](A350.md) says which of the two has
been answered. The words are explained in [CONTROL_MODEL.md](CONTROL_MODEL.md#status-of-a-control).

A green test run never makes a control `SIMULATOR VERIFIED`. The mock simulator derives its reactions from the same
mapping that is being tested: it proves the path from the tablet to the simulator and back, not the names in the
mapping.

## What nobody has tested yet

- The real simulator. No control of any aircraft has been tried in Microsoft Flight Simulator 2024.
- A pause of the simulator. What it does with a tap while it is paused is unknown.
- A Windows PC with the simulator. The automated tests and the Windows package have run on GitHub's Windows machines, but
  nobody has used `TouchDeck.cmd` or verify mode on a PC of their own, or seen the question of the Windows firewall.
- A physical tablet. The tablet page is tested only in Google Chrome on a computer, with simulated touch and in the
  sizes of five tablets. It has never been opened in Safari, and no tablet has gone to sleep with it.

## Automated tests

| Level       | Command            | Covers                                                                                                               |
| ----------- | ------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Unit        | `npm test`         | mapping engine, aircraft detection, session, options, addresses, message validation, verify mode, tables of controls |
| Integration | `npm test`         | the bridge against the mock simulator, every control of every aircraft in both directions, reconnects, gateway       |
| Tablet page | `npm run test:ui`  | touch, drag, guards, navigation, every control type, connection states, screen sizes                                 |
| End to end  | `npm run test:e2e` | the whole application with every aircraft: a browser as the tablet, the server, the bridge and the mock simulator    |

`npm run check` runs all of them plus lint and type check. GitHub Actions is set up to do the same on Windows
and Linux, to build the Windows package and to start it once.

The integration and end-to-end tests find the aircraft in `config/aircraft` by themselves. A new control is tested as
soon as it is in the mapping:

| Question                                                                    | Test                                   |
| --------------------------------------------------------------------------- | -------------------------------------- |
| Has every readable control a position after loading?                        | `test/integration/controls.test.ts`    |
| Does every operation reach the simulator and come back as the new position? | `test/integration/controls.test.ts`    |
| Does a change in the cockpit reach the tablet?                              | `test/integration/controls.test.ts`    |
| Simulator starts late, crashes, returns; aircraft reloads, changes, unloads | `test/integration/reliability.test.ts` |
| Can a command for one aircraft reach another one?                           | `test/integration/reliability.test.ts` |
| Are unsupported controls marked and refused?                                | unit and tablet page tests             |
| Does a touch move the aircraft, and does the page wait for its answer?      | `test/e2e/variants.test.ts`            |
| Refusals, tablet lost or asleep, restarts, two tablets, unknown aircraft    | `test/e2e/reliability.test.ts`         |
| Does the program itself start, end, name its problems and run verify mode?  | `test/e2e/program.test.ts`             |
| Can TouchDeck take a picture of a covered window? (only on Windows)         | `test/integration/mcdu.test.ts`        |

## Verify mode: test against the real aircraft

`TouchDeck.cmd --verify` (from the sources: `npm start -- --verify`) operates the controls of the loaded aircraft one
after another and writes a report. The [user guide](USER_GUIDE.md#check-the-controls-in-the-simulator) describes how to
start it. A person chooses the kind of check and the part of the cockpit, for example only the overhead panel. There are
two kinds of check:

| Check     | What it does                                                                                                          | What a `pass` proves                                                                         |
| --------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Automatic | moves every switch that can be read and moved back, and puts it back                                                  | the simulator took a new value and reported it back; for a display, that it reported a value |
| Guided    | the same, and also presses buttons and turns knobs once; asks a person after each control whether the cockpit reacted | with the answer "yes": the control works                                                     |

Only the answer "yes" makes a control `SIMULATOR VERIFIED`. The simulator may accept a value for a misspelt `L:` name,
keep it and report it back, so an automatic check cannot notice a wrong name.

- The check waits while the simulator reports that the aircraft is in the air (`SIM ON GROUND`), and it ends before the
  next control when the aircraft takes off. If the simulator does not report it, the check runs all the same.
- Never touched: fire and evacuation controls, landing gear, parking brake, pushback, engine masters, manual engine
  start, thrust, ram air turbine (RAT), emergency generator, generator drive disconnect (IDG), fuel jettison, ditching,
  oxygen masks, everything under a guard, and every control that has a `risk` in its file. Also not moved, because
  nobody could put it back: a switch or lever whose position cannot be read. At the end TouchDeck lists all of these
  controls and explains how to check them by hand.
- Buttons and knobs without a readable position are tried only in the guided check.
- A switch that jumps back by itself has a spring or does not work. The guided check asks which; the automatic check
  leaves it open.
- The switches for electrical power, the APU and ground power come last, because without power the rest shows nothing.
- A control that does not go back to its old position is marked `NOT PUT BACK` in the report, and TouchDeck names it at
  the end.
- Ctrl+C or closing the window ends the check; a control that is being moved is put back first. When the connection to
  the simulator is lost, TouchDeck names the control that may not be back. In these cases and after a take-off it says
  INCOMPLETE and saves a report with the controls that were checked.
- The exit code is 1 when the check is incomplete, a control failed or a person answered "no". Otherwise it is 0, also
  when the person cancelled at the start.
- `--verify --mock` checks the mock aircraft. It tests verify mode itself, nothing else. Its reports start with
  `verify-mock-`, and the tables refuse them.

### From a report to the tables

TouchDeck writes `reports/verify-<variant key>-<date>.json` (in the Windows package: `app\reports`). A report becomes
part of the documentation like this:

1. Read it. `detected.path` starts at the folder of the packages, for example `Community`, so that it does not contain a
   Windows user name. Do not change it: it shows which aircraft it was, and the tables refuse a report without it.
2. For each control that you checked by hand, add `"seen": true` or `"seen": false` next to its `id`.
3. To send it in, attach it to an [issue](https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/issues). A maintainer
   does the rest.
4. Copy it to `docs/verification`. It can keep its name. An aircraft can have several reports, for example one for each
   part of the cockpit, and an incomplete report counts for the controls in it.
5. Run `npm run matrix`. [`scripts/matrix.ts`](../scripts/matrix.ts) refuses a damaged report and a report from the mock
   simulator or from an aircraft that TouchDeck does not recognise. Then it writes the tables:
   - For each control the newest check that tried it counts. An automatic check that is newer than a guided one takes
     its "yes" away, so do not add it. It never hides a "no", because only a person can see that the cockpit moves.
   - A check stops counting when the mapping of the control changes. The table then says so, and the control needs a new
     check.
6. Commit the report and the changed documents together. CI runs `node scripts/matrix.ts --check` and fails when they do
   not match.
