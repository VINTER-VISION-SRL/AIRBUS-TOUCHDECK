# Licence decision

TouchDeck is published under the **Apache License 2.0** ([LICENSE](../LICENSE)).

## What had to fit

| Part                     | Licence           | How it is used                                        |
| ------------------------ | ----------------- | ----------------------------------------------------- |
| `node-simconnect`        | LGPL-3.0-or-later | unmodified npm package, loaded at run time            |
| `ws`                     | MIT               | unmodified npm package                                |
| `qrcode-generator`       | MIT               | bundled into the page shown on the PC                 |
| B612 and B612 Mono fonts | SIL OFL 1.1       | font files copied into the UI, not renamed or changed |
| Node.js                  | MIT and others    | unmodified `node.exe` in the Windows package          |

None of these forces a licence on TouchDeck. The LGPL asks that users can replace the library with their own build: the
Windows package keeps `node-simconnect` as separate files in `node_modules`, so replacing the folder is enough.

## Options

| Licence        | For                                                                                            | Against                                                          |
| -------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| MIT            | shortest, best known                                                                           | silent about patents and trademarks                              |
| **Apache-2.0** | patent grant, says clearly that no trademark rights are given, works with LGPL-3.0 and GPL-3.0 | longer text                                                      |
| GPL-3.0        | keeps every derivative open                                                                    | keeps out contributors and add-on makers who cannot use GPL code |

Apache-2.0 fits best. Trademarks matter here because the project names aircraft made by others.

## Where the variable names come from

The mapping files name simulator variables such as `L:INI_…`. The names were collected from public community sources and
each control lists its evidence in `sources`. Names are facts about how an aircraft works; the mapping format, the
definitions and the code are our own.

- HubHop (MobiFlight's preset database) publishes no licence for its presets. We took names, not preset code or text.
- YourControls is GPL-3.0. We used it to confirm names and copied nothing from it.
- No file of any aircraft was opened, extracted or copied.

## Names

Airbus, A320, A340 and A350 are trademarks of Airbus. Microsoft Flight Simulator is a trademark of Microsoft. iniBuilds
is a trademark of its owner. TouchDeck is not affiliated with, endorsed by or supported by any of them.
