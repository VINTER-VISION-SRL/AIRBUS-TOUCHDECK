# TouchDeck

[![CI](https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/actions/workflows/ci.yml?query=branch%3Amain)

TouchDeck turns a tablet into a touch panel for the cockpit of the A320neo in Microsoft Flight Simulator 2024.

![The FCU page on a tablet: windows and knobs for speed, heading, altitude and vertical speed, with AP1 and A/THR lit](docs/images/fcu.png)

_The FCU page, 1180 × 820 pixels, with TouchDeck's own simulated aircraft._

Touch a switch on the tablet and it moves in the cockpit. Move it in the cockpit and the tablet follows. The tablet
shows only what the simulator reports, never what it hopes has happened.

New to airliners? The section GUIDE [leads you through a whole flight](docs/USER_GUIDE.md#fly-with-the-guide), one step
at a time, in the order of the A320neo checklist by [Cédric Barthez](https://www.youtube.com/@cedBarthez). For the
simulator only.

## Where the project stands

**Nobody has used TouchDeck with the real simulator or with a real tablet yet.** The names of the switches come from
published information. Everything was tested only with the simulated aircraft that is part of TouchDeck. That one is
made from the same names, so it cannot show whether a name is right. In the real cockpit a control may do nothing, or
move the wrong thing. Try everything on the ground first and watch the cockpit.

The automated tests and the Windows package have run on GitHub's Windows machines, which have no simulator.

## Aircraft

| Aircraft                              | Controls | Operate and report back | Operate only | Show only | Not supported | Seen working in the real simulator |
| ------------------------------------- | -------: | ----------------------: | -----------: | --------: | ------------: | ---------------------------------: |
| [A320neo](docs/A320.md), in MSFS 2024 |      790 |                     362 |          304 |       115 |             9 |                                  0 |

The app also contains the iniBuilds [A340-300](docs/A340.md), [A350-900 and A350-1000](docs/A350.md). They are
unfinished, untested and parked: only the A320neo is being finished now. iniBuilds released version 2 of the A350 with
a rebuilt cockpit on 18 December 2026, and our names have not been checked against it.

The app also has names for the [Fenix A320](docs/A320.md), not confirmed in the real simulator.

## What you need

- Microsoft Flight Simulator 2024 on a Windows PC. MSFS 2020 and Xbox do not work.
- A tablet with a modern browser, in the same home network. Nothing is installed on it.

## Install and connect

There is no release yet. The newest version comes from the automated build, and GitHub asks you to sign in for it.

1. Sign in to GitHub. Open the
   [list of successful builds](https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/actions/workflows/ci.yml?query=branch%3Amain+is%3Asuccess)
   and choose the first line, which is the newest.
2. Scroll down to "Artifacts" and download `TouchDeck-0.1.0-windows-x64.zip`.
3. Extract the whole zip file and double-click `TouchDeck.cmd` in the folder `TouchDeck`.
4. A page with a QR code opens on the PC. Scan it with the tablet.
5. Start the simulator and load the A320neo. The tablet shows READY.

There is nothing to set in the simulator. The [user guide](docs/USER_GUIDE.md) explains every step, the questions of
Windows, and what to do if something does not work.

![The page on the PC: use the same network, scan the QR code or type the address, add TouchDeck to the home screen](docs/images/connect.png)

_The page on the PC. The address is an example._

## Try it without the simulator

Open the folder `TouchDeck`, type `cmd` in the address bar, press Enter and run `TouchDeck.cmd --mock`. The tablet then
shows a simulated aircraft under a "MOCK SIMULATOR" banner. Its switches move, but there are no systems behind them.

## What it looks like

All pictures show TouchDeck's own simulated aircraft, not the real simulator.

|                                                                                                                             |                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| ![Overhead panel: batteries, generators, emergency electrical power and APU](docs/images/overhead.png) Overhead, electrical | ![Overhead panel: switches for the exterior lights and the signs](docs/images/overhead-lights.png) Overhead, lights and signs |
| ![EFIS panel of the captain: barometer, ND mode, ND range and filters](docs/images/efis.png) EFIS                           | ![Pedestal: engine masters under red guards, parking brake and cockpit door](docs/images/pedestal.png) Pedestal               |
| ![Both MCDUs with their screens and keys. The mock screens say NOT A REAL SCREEN](docs/images/mcdu.png) MCDU                | ![ECAM control panel with the keys for the system pages](docs/images/ecam.png) ECAM control panel                             |
| ![Values of the engines, the fuel tanks and the APU](docs/images/displays.png) Engine and fuel values                       | ![The FCU page on a screen of 960 × 600 pixels](docs/images/small-tablet.png) FCU on an 8-inch tablet                         |

## Known limits

- The names are not checked in the real simulator, see above.
- The tablet does not show the pictures of the PFD, ND or ECAM. It shows the screen of an MCDU: the PC opens that
  screen in a window of the simulator by itself. This works with a stand-in for the simulator on Windows. Nobody has seen
  it work in MSFS 2024 yet.
- Controls marked NO FEEDBACK can be operated, but the tablet cannot tell whether it worked.
- Everyone in your home network can operate the panel. Do not use it in a public network.

All of them, and what you can do about them: [Known limitations](docs/KNOWN_LIMITATIONS.md).

## The best way to help

Check the real aircraft and send us the result, also a bad one. You need no programming.
[Checking TouchDeck in the simulator](docs/QA.md) leads you through it, beginning with the
[first check](docs/QA.md#first-check). TouchDeck moves the switches by itself and writes a report. Attach it to an
[issue](https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/issues). Everything else is in
[CONTRIBUTING.md](CONTRIBUTING.md).

## For developers

You need Node.js 24.3 or newer. Windows and the simulator are needed only for the check of a real aircraft.

```bash
npm ci
npm run mock    # start with the simulated A320neo
npm run check   # lint, types and all tests
```

One Node.js process on the PC talks to the simulator through SimConnect and to the tablets through a web page. An
aircraft is a folder of data files, without code.

| Question                            | Document                                                |
| ----------------------------------- | ------------------------------------------------------- |
| How do the parts fit together?      | [ARCHITECTURE.md](docs/ARCHITECTURE.md)                 |
| How do I set up, build and package? | [DEVELOPMENT.md](docs/DEVELOPMENT.md)                   |
| What is tested, and how?            | [TESTING.md](docs/TESTING.md)                           |
| What did the last review find?      | [FINAL_AUDIT.md](docs/FINAL_AUDIT.md)                   |
| How is a control described?         | [CONTROL_MODEL.md](docs/CONTROL_MODEL.md)               |
| How do I add an aircraft?           | [ADDING_AIRCRAFT.md](docs/ADDING_AIRCRAFT.md)           |
| How does the simulator let us in?   | [AIRCRAFT_INTEGRATION.md](docs/AIRCRAFT_INTEGRATION.md) |
| How does the tablet page work?      | [UI_ARCHITECTURE.md](docs/UI_ARCHITECTURE.md)           |
| What is TouchDeck meant to do?      | [PRODUCT_REQUIREMENTS.md](docs/PRODUCT_REQUIREMENTS.md) |
| What comes next?                    | [ROADMAP.md](docs/ROADMAP.md)                           |
| What has changed?                   | [CHANGELOG.md](CHANGELOG.md)                            |
| How safe is it?                     | [SECURITY.md](SECURITY.md)                              |

## Licence

[Apache License 2.0](LICENSE). The Windows package also contains Node.js and packages of others under their own
licences. Why this licence, and where the names come from: [LICENSE_DECISION.md](docs/LICENSE_DECISION.md).

## Names and trademarks

TouchDeck is an independent project. It is not affiliated with, endorsed by or supported by Airbus, Microsoft, Asobo
Studio or iniBuilds. Their names belong to them and are used only to say which aircraft and which simulator TouchDeck
is made for. TouchDeck is for flight simulation only. Never use it for real aviation or training.
