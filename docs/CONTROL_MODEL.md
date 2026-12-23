# Control model

For developers. It describes how a cockpit control is written down in `config/aircraft/<family>/controls.json`, and what
TouchDeck makes of it. The code is [`src/core/mapping.ts`](../src/core/mapping.ts).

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
| `confidence` | `high`: two independent sources agree. `medium`: one good source. `low`: inferred               |
| `sources`    | where the names come from                                                                       |
| `note`       | anything a pilot or developer must know. Shown in the details panel                             |

`scale` multiplies the simulator number to get the shown one: raw `2992` with `scale` `0.01` shows `29.92`.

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

Until the simulator has reported every variable a read needs, the state is `null` and the tablet shows `---`. A number
that matches no position is also `null`. TouchDeck never fills a gap with a guess.

## Writing

An action is a target, with an optional fixed number:

| Form                         | Effect                                 |
| ---------------------------- | -------------------------------------- |
| `"L:NAME=1"`                 | write 1 to the variable                |
| `"L:NAME"`                   | write the requested position or number |
| `"K:EVENT"` or `"K:EVENT=1"` | send a simulator event                 |
| `"B:NAME=1"`                 | set an input event                     |
| `"H:EVENT"`                  | send an H event                        |
| `"wait:100"`                 | pause, in milliseconds                 |

`write` takes one action, a list of actions, or an object that names operations or positions:

| `write`                          | Operation on the tablet                                                      |
| -------------------------------- | ---------------------------------------------------------------------------- |
| `"L:X"` with `states` or `value` | `set`                                                                        |
| `"L:X=1"`                        | `press`                                                                      |
| `{ "toggle": … }`                | `set`, sent only if the state differs. `press` when the state cannot be read |
| `{ "inc": …, "dec": … }`         | one step up or down                                                          |
| `{ "press": …, "release": … }`   | held for as long as the finger stays down                                    |
| `{ "push": …, "pull": … }`       | push and pull of a knob                                                      |
| `{ "OFF": …, "AUTO": … }`        | `set`, with its own actions per position                                     |

## Capability

Worked out from the definition, never typed in by hand:

| Capability    | When                      | On the tablet                                       |
| ------------- | ------------------------- | --------------------------------------------------- |
| `READ_WRITE`  | can be read and operated  | works, and every touch is confirmed by the aircraft |
| `WRITE`       | can be operated, not read | works, marked "no feedback"                         |
| `READ`        | can only be read          | shown, not operable                                 |
| `UNSUPPORTED` | neither                   | greyed out and marked                               |

## Keyboards

An MCDU is one template and a list of keys, in the `mcdu` part of `controls.json`:

```json
{ "units": { "1": "L:EXAMPLE_MCDU1_{KEY}=1" }, "keys": { "DIR": "DIR", "A": "KEY_A" } }
```

Every key becomes a button with the id `mcdu1.dir`, on the panel `MCDU 1`.

## Status of a control

| Status                | Meaning                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------- |
| `IMPLEMENTED`         | in the mapping, loads without error                                                          |
| `INTEGRATION TESTED`  | both directions pass against the mock simulator. This proves our code, not the variable name |
| `SIMULATOR VERIFIED`  | passed in the real simulator, with a check report                                            |
| `PARTIALLY SUPPORTED` | works in one direction or with a known gap, named in `note`                                  |
| `BLOCKED`             | no known way to read or write it                                                             |
| `UNKNOWN`             | not researched                                                                               |
