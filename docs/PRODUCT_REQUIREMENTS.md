# Product requirements

TouchDeck turns a tablet into a cockpit control panel for Airbus aircraft in Microsoft Flight Simulator 2024.
Touch a switch on the tablet and the switch in the simulated aircraft moves. Move it in the aircraft and the tablet
follows. The simulator is always right: TouchDeck shows what the aircraft reports, not what it hopes happened.

## Who it is for

A person flying MSFS 2024 on a Windows PC with a tablet beside the keyboard. They are not a developer. They should get
from download to a working panel without editing a file or learning what a simulator variable is.

## Aircraft

The first version is made for one aircraft: the Airbus A320neo that comes with MSFS 2024 (`config/aircraft/a320`).

The app also contains the iniBuilds A340-300 (`config/aircraft/a340`), A350-900 and A350-1000 (`config/aircraft/a350`).
They are unfinished and untested, and work on them is parked. Other Airbus types can be added as data, without touching
the core.

## Must

| #   | Requirement                                                                                                                                                       |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | A touch changes the real control in the aircraft, and the tablet shows the state the aircraft reports back                                                        |
| R2  | A change made in the aircraft appears on every connected tablet without a touch                                                                                   |
| R3  | The loaded aircraft is recognised by itself. If it is not, the user can pick a layout by hand after a warning                                                     |
| R4  | A command meant for one aircraft is never sent to another                                                                                                         |
| R5  | A control without a known variable is marked unsupported and cannot be operated. One that gives no feedback is marked too                                         |
| R6  | Overhead, FCU, EFIS, pedestal, MCDU, ECAM, displays and flight controls are each one tap away                                                                     |
| R7  | Every control type can be used with a finger: toggle, selector, rotary with push and pull, guarded switch, lit button, momentary button, lever, read-only display |
| R8  | The link recovers by itself after a network drop, a simulator restart, an aircraft reload, a TouchDeck restart and tablet sleep                                   |
| R9  | Messages say what is wrong and what to do next, in plain English                                                                                                  |
| R10 | Works on a local network with no internet, no account and no data leaving the network                                                                             |
| R11 | A simulator stand-in for development and tests that cannot be mistaken for the real simulator                                                                     |
| R12 | Every control has a tracked status: unsupported, tested against the stand-in, confirmed or failed in the simulator                                                |

R5 has a limit: TouchDeck cannot notice a wrong name by itself, because the simulator may accept a value under a
misspelt name and report it back. So only a control that a person saw reacting in the real simulator counts as verified.

R4 has a limit too: it rests on the simulator announcing a new aircraft. Without that, TouchDeck notices the change only
up to about five seconds later.

## Should

- Tablet joins by scanning a QR code shown on the PC.
- One PC serves several tablets at once, all in step.
- A details panel for troubleshooting: aircraft, adapter, capabilities, last events, last answer.
- A check mode that operates the controls in the real simulator, asks a person whether the cockpit reacted, and writes a
  report.

## Will not

- Imitate PFD, ND, ECAM or MCDU screen pictures. MSFS offers no interface to read them. The tablet shows the MCDU only
  as a picture of the window that the simulator opens for it (see [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md)).
- Contain aircraft files, cockpit textures, SDK binaries or other people's code without a matching licence.
- Use a cloud service, an account system, analytics or a database.
- Be used for real-world flight or training.

## Definition of done for a control

1. It is on the tablet with the right control type.
2. The variable or event is identified from evidence that is named in the mapping.
3. Writing works, reading works, and both directions stay in step.
4. An automated test covers it.
5. A person saw it react in the real simulator and confirmed that in a check report.

Steps 1 to 4 can be reached without a simulator. Step 5 cannot, and nothing in this repository claims it without a check
report from a PC that runs MSFS 2024, in which a person confirmed it.
