# Control model

For developers. It describes how a cockpit control is written down in `config/aircraft/<family>/controls.json`, and what
TouchDeck makes of it. The other file, `aircraft.json`, is described in [ADDING_AIRCRAFT.md](ADDING_AIRCRAFT.md). The
code is [`src/core/mapping.ts`](../src/core/mapping.ts), and [`src/core/session.ts`](../src/core/session.ts) for the
[order of commands](#order-of-commands).

Unit tests cover reading, writing and the order of commands. Nothing here has been tried in the real simulator yet.

## One control

`controls.json` holds a list, `{ "controls": [ … ] }`. This is one entry of it:

```json
{
  "id": "elec.bat1",
  "section": "overhead",
  "panel": "Elec",
  "label": "BAT 1",
  "type": "korry",
  "states": { "OFF": 0, "AUTO": 1 },
  "read": "L:EXAMPLE_BAT1",
  "write": { "toggle": "L:EXAMPLE_BAT1_COMMAND=1" },
  "lights": { "FAULT": "L:EXAMPLE_BAT1_FAULT", "OFF": "L:EXAMPLE_BAT1 == 0" },
  "confidence": "high",
  "sources": ["hubhop:A320", "yourcontrols:1234"]
}
```

| Field        | Meaning                                                                                                                                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`         | stable name, lower case, `system.control`. Every aircraft uses the same id for the same control                                                                                                                                       |
| `section`    | `overhead`, `fcu`, `efis`, `pedestal`, `mcdu`, `ecam`, `displays` or `flight`                                                                                                                                                         |
| `panel`      | panel title. It must appear on a page of the same section in `aircraft.json`                                                                                                                                                          |
| `label`      | text on the control                                                                                                                                                                                                                   |
| `type`       | see [Types](#types)                                                                                                                                                                                                                   |
| `states`     | position name → raw simulator number, in the order shown. Required for `toggle` and `selector`                                                                                                                                        |
| `value`      | number controls: `min`, `max`, `step`, `stepFrom`, `wrap`, `unit`, `decimals`, `scale`. All but `stepFrom`, `unit` and `wrap` are numbers without quotes; `decimals` is from 0 to 100. A number that can be set needs `min` and `max` |
| `read`       | where the position or number comes from                                                                                                                                                                                               |
| `write`      | what to send                                                                                                                                                                                                                          |
| `lights`     | legend → condition, see [Reading](#reading). The legend is lit while the condition holds                                                                                                                                              |
| `guard`      | `true` asks for a lift of the guard before the control works                                                                                                                                                                          |
| `risk`       | why the check in the simulator must never touch this control, for example `"it stops an engine"`                                                                                                                                      |
| `only`       | variants that have this control, for example `["a350-1000"]`. Left out: all                                                                                                                                                           |
| `confidence` | how good the sources are: `high`, `medium` or `low`. Required, see [Confidence](#confidence)                                                                                                                                          |
| `sources`    | where the names come from, in short codes, see [Sources](#sources)                                                                                                                                                                    |
| `note`       | anything a pilot or developer must know. Shown in the details panel                                                                                                                                                                   |

What can be read or operated needs `sources`. A control without `read`, `write` and `lights` needs a `note`, and so does
one with the confidence `low`. `npm test` checks both.

`scale` multiplies the simulator number to get the shown one: raw `2992` with `scale` `0.01` shows `29.92`. A requested
number is divided by it before it is sent. `min`, `max` and `step` belong to the number that is shown: here `28`, `31`
and `0.01`, not `2800`, `3100` and `1`.

`stepFrom` is for a knob whose click depends on the position of another control, as the altitude knob with its 100/1000
ring: `"stepFrom": { "id": "fcu.alt_step", "at": { "100": 100, "1000": 1000 } }`. `at` gives the size of one click in
each position, always a multiple of `step`, and a click lands on a round number of that size. In a position that `at`
does not list, nobody knows what the knob turns, for example a Mach number or an angle: the tablet then only sends
single clicks, for which the knob needs `inc` and `dec`, and shows no number that it asks for. If the simulator does not
report the other control, or does not move it, the clicks go by the last tap on it, and the words under the number say
so: `±1000 ft`.

Positions with a whole number as their name come first, the lowest one at the front, wherever they stand in the file.

## Types

| Type       | Real thing                                | Needs                                      |
| ---------- | ----------------------------------------- | ------------------------------------------ |
| `toggle`   | two-position switch                       | `states` with 2 positions                  |
| `selector` | three or more positions, turned or tapped | `states`                                   |
| `korry`    | lit pushbutton                            | `lights`, often `states`                   |
| `button`   | momentary pushbutton                      | `write`                                    |
| `rotary`   | knob, with optional push and pull         | `value` or `inc`/`dec`                     |
| `lever`    | flaps, speed brake, gear, trim            | `states` for detents, `value` for a slider |
| `display`  | read-only number or light                 | `read` or `lights`, never `write`          |

## Reading

| Form                         | Example                                                                      |
| ---------------------------- | ---------------------------------------------------------------------------- |
| L variable                   | `"L:NAME"`                                                                   |
| Simulator variable with unit | `"A:LIGHT BEACON,bool"`, `"A:GENERAL ENG MASTER ALTERNATOR:1,bool"`          |
| Input event                  | `"B:NAME"`                                                                   |
| Choice                       | `{ "if": "L:NAME == 1", "then": "L:OTHER", "else": 0 }`, which may be nested |

A condition is a variable, or a variable, an operator (`==` `!=` `>=` `<=` `>` `<`) and a number. A variable alone means
"not zero". Several conditions can be joined by `&&`, and then all of them must hold. For example, this AVAIL light goes
out while ON is lit: `"AVAIL": "L:EXAMPLE_EXT_AVAIL && L:EXAMPLE_EXT_ON == 0"`. There is no "or", and there are no
brackets.

A simulator variable with the unit `bool` or `boolean` counts as 0 or 1. The simulator may report -1 for "yes", and that
is 1 here.

Until the simulator has reported every variable a read needs, the state is `null` and the tablet shows `---`. A number
that matches no position is also `null`. TouchDeck never fills a gap with a guess.
The same goes for lights: where a control has only lights, the tablet shows `NO DATA` until they are reported.

## Writing

An action is a target and a number:

| Form                  | Effect                                                                           |
| --------------------- | -------------------------------------------------------------------------------- |
| `"L:NAME=1"`          | write 1 to the variable                                                          |
| `"L:NAME={VALUE}"`    | write the requested position or number                                           |
| `"A:NAME,unit=1"`     | write to a simulator variable. The simulator allows this only for some of them   |
| `"B:NAME=1"`          | set an input event                                                               |
| `"K:EVENT=1"`         | send a simulator event                                                           |
| `"K:EVENT={VALUE},1"` | send a simulator event with several numbers, at most five. Only `K:` can do this |
| `"wait:100"`          | pause, in milliseconds                                                           |

`{VALUE}` is the requested position or number as the simulator counts it: the number from `states`, or the number from
the tablet divided by `scale`. It works wherever the operation is `set` in the table below. The other operations have no
such number, so `{VALUE}` is a [mistake](#mistakes) there.

The number can be left out. For `set`, `"L:NAME"` is short for `"L:NAME={VALUE}"`. In `toggle` and in all other
operations the simulator then gets 0.

`H:` events cannot be used, because a program outside the simulator cannot send them. They are a [mistake](#mistakes)
too.

`write` takes one action, a list of actions, or an object that names operations or positions:

| `write`                          | Operation on the tablet                                                                              |
| -------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `"L:X"` with `states` or `value` | `set`                                                                                                |
| `"L:X=1"`                        | `press`                                                                                              |
| `{ "set": … }`                   | `set`, for a control that has other operations too                                                   |
| `{ "toggle": … }`                | `set`, sent only if the state differs. `press` when the state cannot be read. Only for two positions |
| `{ "inc": …, "dec": … }`         | one step up or down                                                                                  |
| `{ "press": …, "release": … }`   | held for as long as the finger stays down. `release` needs a `press`                                 |
| `{ "push": …, "pull": … }`       | push and pull of a knob                                                                              |
| `{ "OFF": …, "AUTO": … }`        | `set`, with its own actions per position                                                             |

A simulator event takes whole numbers. This barometer is read and written in sixteenths of a millibar, so 1013 hPa is
16208 both ways. The `1` after the comma names the altimeter, like the `:1` in `read`:

```json
{
  "value": { "unit": "hPa", "decimals": 0, "scale": 0.0625 },
  "read": "A:KOHLSMAN SETTING MB:1,millibars scaler 16",
  "write": "K:KOHLSMAN_SET={VALUE},1"
}
```

## Order of commands

Commands for one control wait for each other and are 40 ms apart, so that the aircraft sees every click. Plain keys (only
`press`, without a pause in their plan) wait for all plain keys of their panel, so that typing keeps its order. The
actions of a list go out without a pause, unless there is a `wait:` between them.

- A new `set` replaces one that still waits. `inc` and `dec` add up, and only they can be repeated with a `count`.
- At most five seconds of work can wait for one control, `wait:` included. A command beyond that is refused with
  `NOT_READY`. Two are always accepted: a `release`, and a `set` that replaces a waiting one.
- When the link breaks, the aircraft changes or TouchDeck stops, a running list or count ends before its next action.
  What was already sent stays as it is. Only the rest of a list that was in a `wait:` is still sent, once and without its
  pauses, because it lets the button go: when the same aircraft is ready again, before another aircraft is chosen by
  hand, or when TouchDeck stops. It never goes to another aircraft.
- A button that is down when the link breaks or the aircraft loads again gets its `release` once, as soon as the same
  aircraft is ready. If another aircraft is loaded, the button is forgotten. After a broken link, an aircraft that was
  chosen by hand has to be back within ten seconds, because the choice ends then.
- Whoever chooses another aircraft by hand, or none, releases the buttons that are down. That happens at once, without
  any `wait:` of the release. The choice is refused while the link is broken.

## Capability

Worked out from the definition, never typed in by hand:

| Capability    | When                      | On the tablet                               |
| ------------- | ------------------------- | ------------------------------------------- |
| `READ_WRITE`  | can be read and operated  | works, and shows what the simulator reports |
| `WRITE`       | can be operated, not read | works, marked "no feedback"                 |
| `READ`        | can only be read          | shown, not operable                         |
| `UNSUPPORTED` | neither                   | greyed out and marked                       |

The tablet shows a new position only after the simulator has reported it. Until then, a number that was asked for stands
dimmed below the reported one. If a control that can be read has not reached the position two seconds after a `set`, the
tablet says that it did not move.

A reported position is no proof that the mapping is right. The simulator most likely accepts a mistyped `L:` name, keeps
the number and reports it back. Only a person who sees the cockpit react proves a control.

## Confidence

`confidence` says how good the sources for the names are:

| Confidence | Sources                                                                     |
| ---------- | --------------------------------------------------------------------------- |
| `high`     | two independent sources agree, or the maker of the aircraft lists the names |
| `medium`   | one good source                                                             |
| `low`      | inferred, for example from another variant                                  |

It is about the sources only. A control with `high` may never have been tried, and one with `low` may turn out to work:
what was tried is its [status](#status-of-a-control). A control without one of the three words has a
[mistake](#mistakes).

## Sources

`sources` has one short code for each place where the names of the control were found:

| Code                      | Place                                                                                                                         |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `hubhop:<set>`            | HubHop, the presets of MobiFlight. The set names the aircraft, and sometimes the simulator: `A350-2024`                       |
| `yourcontrols:<line>`     | YourControls: the line in its file for the A320neo of MSFS 2024, in the version that [C2] in AIRCRAFT_INTEGRATION.md links to |
| `inibuilds:<list>:<NAME>` | a list of variables that iniBuilds published, and the name in it                                                              |
| `sdk:<NAME>`              | the documentation of the simulator: a variable or an event                                                                    |
| `any2gsx:<plugin>:<NAME>` | a plugin of Any2GSX, and the name in it                                                                                       |
| `airmanager:<id>`         | an Air Manager panel, by its id                                                                                               |
| `taxicam:<file>:<line>`   | Taxi Cam: a file of the project, and the line in it                                                                           |

What stands behind the codes that occur most:

- **HubHop sets:** `A320`, `A330`, `A340`, `A380` and so on are presets that people made for that aircraft. A set with
  a year is for one simulator: `A350-2024` for Microsoft Flight Simulator 2024, `A350-2020` for the one before.
  `MS-A320-2024` is for the A320neo that comes with Microsoft Flight Simulator 2024.
- **iniBuilds lists:** `key-lvars-2025-02` was published for the A350, `A340-LVARs-V1.0` for the A340-300.
- A source for another aircraft is only a hint. iniBuilds often uses the same name in several aircraft, but not always.
  That is why such controls have a low confidence until somebody has tried them.

If you found a name yourself, the code says how, in one word: `developer-mode`. The end of
[AIRCRAFT_INTEGRATION.md](AIRCRAFT_INTEGRATION.md#sources) links to these places, and
[LICENSE_DECISION.md](LICENSE_DECISION.md#where-the-variable-names-come-from) says what was taken from them.

## Keyboards

An MCDU is one template per unit and a list of keys. Both stand in `mcdu`, next to the list `controls`:

```json
{
  "units": { "1": "L:EXAMPLE_MCDU1_{KEY}=1" },
  "keys": { "DIR": "DIR", "A": "KEY_A" },
  "confidence": "medium",
  "sources": ["hubhop:A320"]
}
```

`keys` is an object: text on the key → name in the aircraft. Every key becomes a button with the id `mcdu1.dir`, on the
panel `MCDU 1`. `confidence`, `sources` and `note` count for all of them.

If the keyboards of the aircraft are no MCDUs, say what they are called: with `"name": "KCCU"` the panels are `KCCU 1`
and `KCCU 2`. Use these titles in `aircraft.json` too. The ids stay the same, `mcdu1.dir`.

## Drawn panels

A page in `aircraft.json` has a `section`, a `title` and one of these two:

- `panels`: the names of panels. The page lists their controls.
- `board`: the name of a drawing. The page looks like that piece of the real cockpit. The drawing is the file
  `boards/<name>.json` next to `controls.json`.

```json
{
  "size": [220, 120],
  "plates": [{ "at": [0, 0, 220, 120] }],
  "texts": [{ "at": [40, 12], "text": "SPD", "size": 4 }],
  "controls": [
    { "id": "fcu.spd", "at": [40, 40], "size": [28, 28], "look": "fcu" },
    { "id": "fcu.ap1", "at": [90, 40], "size": [18, 18], "look": "key", "text": "AP 1", "bars": "green" }
  ],
  "dummies": [{ "at": [180, 40], "size": [18, 18], "look": "korry" }]
}
```

- All lengths are in mm of the real panel. `at` is the middle of a part, measured from the top left corner of the board.
- `look` says what the part looks like: `korry`, `key`, `light`, `fire`, `toggle`, `knob`, `dial`, `fcu`, `wheel`,
  `lever` or `window`. All fields stand in [`src/shared/board.ts`](../src/shared/board.ts).
- A board never says what a control does. That comes from `controls.json` through the `id`.
- `dummies` are parts that the real panel has and TouchDeck cannot operate.
- A control may be on several boards, but it has to be on at least one page.
- TouchDeck checks a board when it starts: no unknown `id`, no part outside, no two parts that a finger cannot tell
  apart, and no text or touch area that gets too small on a tablet with 1024 x 768 px.

## Mistakes

TouchDeck checks the files when it starts. It never guesses what a mistake was meant to be:

- **A control with a mistake is left out**, and the rest of the aircraft works. One line in the log names the file, the
  control and the reason: `a330/controls.json: elec.bat1: states are required. TouchDeck leaves this out.`
  A field that TouchDeck does not know is a mistake too, and so is a name of more than 240 characters.
  So are two ways to move one control (`toggle` next to `set`, `press` or a position, or `set` next to a position), a
  list that sends nothing, two positions with the same number, an id of more than 64 characters and a position of more
  than 32. So is a `stepFrom` with a control or a position that does not exist.
- **An id that occurs twice is left out altogether**, because nobody can tell which one is right. Two controls may share
  an id only if `only` gives them to different variants.
- **The whole folder is left out** if one of its two files is missing or is not JSON, or if `aircraft.json` has a
  mistake. TouchDeck must be sure which aircraft is loaded, and for that it needs every rule. If two folders have the
  same aircraft, for example a folder and its copy, TouchDeck uses only the first one.

`npm test` fails as long as there is one of these lines.

## Status of a control

The status says what was tried. [`scripts/matrix.ts`](../scripts/matrix.ts) works it out for the tables of controls in
the aircraft documents, from the mapping and from the reports of checks in the real simulator. The first line that fits
counts:

| Status                | Meaning                                                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------------------- |
| `UNSUPPORTED`         | can be neither read nor operated. The note gives the reason                                                     |
| `FAILED IN SIMULATOR` | the check in the real simulator failed, or a person saw that the cockpit did not match                          |
| `SIMULATOR VERIFIED`  | in the real simulator a person saw the cockpit react, or show the same value. The note names what was not tried |
| `PARTIALLY SUPPORTED` | can be operated, but neither a position nor a light can be read                                                 |
| `INTEGRATION TESTED`  | all others: they work with TouchDeck's own simulator (mock). This proves our code, not the names in the mapping |
