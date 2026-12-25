# Licence decision

TouchDeck is published under the **Apache License 2.0** ([LICENSE](../LICENSE)).

## What had to fit

| Part                     | Licence           | How it is used                                        |
| ------------------------ | ----------------- | ----------------------------------------------------- |
| `node-simconnect`        | LGPL-3.0-or-later | unmodified npm package, loaded at run time            |
| `ws`                     | MIT               | unmodified npm package                                |
| `debug`, `ms`, `ini`     | MIT, MIT, ISC     | unmodified npm packages that `node-simconnect` needs  |
| `qrcode-generator`       | MIT               | bundled into the page shown on the PC                 |
| B612 and B612 Mono fonts | SIL OFL 1.1       | font files copied into the UI, not renamed or changed |
| Node.js                  | MIT and others    | unmodified `node.exe` in the Windows package          |

None of these forces a licence on TouchDeck. The LGPL asks that users can replace the library with their own build: the
Windows package keeps `node-simconnect` as separate files in `app/node_modules`, so replacing the folder is enough. The
package holds the licence texts of all these parts, including the GPL text that the LGPL refers to, in the folder
`licences`.

## Options

| Licence        | For                                                                                            | Against                                                          |
| -------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| MIT            | shortest, best known                                                                           | silent about patents and trademarks                              |
| **Apache-2.0** | patent grant, says clearly that no trademark rights are given, works with LGPL-3.0 and GPL-3.0 | longer text                                                      |
| GPL-3.0        | keeps every derivative open                                                                    | keeps out contributors and add-on makers who cannot use GPL code |

Apache-2.0 fits best. Trademarks matter here because the project names aircraft made by others.

## Where the variable names come from

The mapping files name simulator variables such as `L:INI_…`. Only facts about how an aircraft works were taken: the
names, and which number stands for which position. The mapping format, the definitions and the code are our own.
`sources` of a control says where its name comes from. The sources are:

- HubHop, the preset database of MobiFlight. It publishes no licence for its presets, and
  [its terms](https://hubhop.mobiflight.com/terms/) allow copies only for private use. So no preset code or text was
  taken, only names and numbers.
- Lists of variables that iniBuilds published for the A340-300 and the A350.
- The documentation of the simulator, for variables and events that every aircraft can have.
- Air Manager panels for the A350. Their author published them without a licence, so no code was taken from them.
- Any2GSX, which is under MIT, for the A340-300 and two controls of the A320neo, and Taxi Cam, which is under GPL-3.0,
  for two controls of the A350.
- YourControls, which is under GPL-3.0. For 335 controls of the A320neo its file is the only source of the name. 96 of
  them rest on a part of that file that looks shared by all iniBuilds aircraft, so these names are the least certain. No
  definitions, text or code were taken from it.

No file of any aircraft was opened, extracted or copied.

## Names

Airbus, A320, A340 and A350 are trademarks of Airbus. Microsoft Flight Simulator is a trademark of Microsoft. iniBuilds
is a trademark of its owner. TouchDeck is not affiliated with, endorsed by or supported by any of them. The product is
called TouchDeck. Where "Airbus" stands before that name, it only says which aircraft the panels are for.
