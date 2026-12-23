# Control model

For developers. It describes how a cockpit control is written down in `config/aircraft/<family>/controls.json`, and what
TouchDeck makes of it. The code is [`src/core/mapping.ts`](../src/core/mapping.ts), and
[`src/core/session.ts`](../src/core/session.ts) for the [order of commands](#order-of-commands).

Unit tests cover reading, writing and the order of commands. Nothing here has been tried in the real simulator yet.

## One control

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
  "sources": ["hubhop", "yourcontrols"]
}
```

| Field        | Meaning                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------- |
| `id`         | stable name, lower case, `system.control`. Every aircraft uses the same id for the same control |
| `section`    | `overhead`, `fcu`, `efis`, `pedestal`, `mcdu`, `ecam`, `displays` or `flight`                   |
| `panel`      | panel title. It must appear on a page in `aircraft.json`                                        |
| `label`      | text on the control                                                                             |
| `type`       | see [Types](#types)                                                                             |
| `states`     | position name → raw simulator number, in the order shown. Required for `toggle` and `selector`  |
| `value`      | number controls: `min`, `max`, `step`, `wrap`, `unit`, `decimals`, `scale`                      |
| `read`       | where the position or number comes from                                                         |
| `write`      | what to send                                                                                    |
| `lights`     | legend → condition. The legend is lit while the condition holds                                 |
| `guard`      | `true` asks for a lift of the guard before the control works                                    |
| `only`       | variants that have this control, for example `["a350-1000"]`. Left out: all                     |
| `confidence` | how good the sources are: `high`, `medium` or `low`. Required, see [Confidence](#confidence)    |
| `sources`    | where the names come from                                                                       |
| `note`       | anything a pilot or developer must know. Shown in the details panel                             |

`scale` multiplies the simulator number to get the shown one: raw `2992` with `scale` `0.01` shows `29.92`. A requested
number is divided by it before it is sent.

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
"not zero".

A simulator variable with the unit `bool` or `boolean` counts as 0 or 1. The simulator may report -1 for "yes", and that
is 1 here.

Until the simulator has reported every variable a read needs, the state is `null` and the tablet shows `---`. A number
that matches no position is also `null`. TouchDeck never fills a gap with a guess.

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
such number, so a mapping that uses `{VALUE}` there does not load.

The number can be left out. For `set`, `"L:NAME"` is short for `"L:NAME={VALUE}"`. In `toggle` and in all other
operations the simulator then gets 0.

`H:` events cannot be used, because a program outside the simulator cannot send them. A mapping that names one does not
load.

`write` takes one action, a list of actions, or an object that names operations or positions:

| `write`                          | Operation on the tablet                                                      |
| -------------------------------- | ---------------------------------------------------------------------------- |
| `"L:X"` with `states` or `value` | `set`                                                                        |
| `"L:X=1"`                        | `press`                                                                      |
| `{ "set": … }`                   | `set`, for a control that has other operations too                           |
| `{ "toggle": … }`                | `set`, sent only if the state differs. `press` when the state cannot be read |
| `{ "inc": …, "dec": … }`         | one step up or down                                                          |
| `{ "press": …, "release": … }`   | held for as long as the finger stays down. `release` needs a `press`         |
| `{ "push": …, "pull": … }`       | push and pull of a knob                                                      |
| `{ "OFF": …, "AUTO": … }`        | `set`, with its own actions per position                                     |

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

Commands for one control wait for each other and are 40 ms apart, so that the aircraft sees every click. The actions of a
list go out without a pause, unless there is a `wait:` between them.

- A new `set` replaces one that still waits. `inc` and `dec` add up, and only they can be repeated with a `count`.
- At most five seconds of work can wait for one control, `wait:` included. A command beyond that is refused with
  `NOT_READY`. Two are always accepted: a `release`, and a `set` that replaces a waiting one.
- When the link breaks, the aircraft changes or TouchDeck stops, a running list or count ends before its next action. It
  is not continued later, and what was already sent stays as it is.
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
what was tried is its [status](#status-of-a-control). A control without one of the three words does not load.

## Keyboards

An MCDU is one template per unit and a list of keys, in the `mcdu` part of `controls.json`:

```json
{
  "units": { "1": "L:EXAMPLE_MCDU1_{KEY}=1" },
  "keys": { "DIR": "DIR", "A": "KEY_A" },
  "confidence": "medium",
  "sources": ["hubhop"]
}
```

`keys` is an object: text on the key → name in the aircraft. Every key becomes a button with the id `mcdu1.dir`, on the
panel `MCDU 1`. `confidence`, `sources` and `note` count for all of them.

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
