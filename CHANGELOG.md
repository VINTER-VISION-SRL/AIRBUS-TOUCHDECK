# Changelog

All notable changes. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions follow
[Semantic Versioning](https://semver.org/).

## [0.1.0] - not released yet

The first version, made for the A320neo in Microsoft Flight Simulator 2024. It has been tested only with TouchDeck's own
simulated aircraft. Nobody has used it with the real simulator or with a real tablet yet. The automated tests and the
Windows package have run on GitHub's Windows machines, which have no simulator.

### Added

- Panels for the A320neo: overhead, FCU, EFIS, pedestal, MCDU keys, ECAM keys, values of the displays and flight
  controls. [A320.md](docs/A320.md) lists every control and says how sure its name is.
- The screens of the MCDU as a live picture. The PC opens them in the simulator by itself when you go to the MCDU page.
  This works with a stand-in for the simulator on Windows. Nobody has seen it work in the real simulator yet, and the MCDU
  of the A320neo may not allow it.
- The tablet shows what the simulator reports. It marks controls that give no feedback or are not supported.
- Tablets connect with a QR code, several at the same time. Nothing is installed on them.
- TouchDeck recognises the aircraft by itself. If it does not, all controls stay locked until you choose a layout.
- The connection comes back by itself after a restart of the simulator or of TouchDeck, or when the tablet wakes up.
- Red guards: the first tap opens the guard, the next one operates the control.
- Night mode with a darker panel.
- A simulated aircraft (`--mock`) to try TouchDeck without the simulator.
- A check mode (`--verify`) that operates the controls in the simulator, asks whether the cockpit reacted and writes a
  report.
- A Windows package that needs no installation.

### Known problems

- Any control may do nothing or move the wrong thing, because no name has been checked in the real simulator.
- The panels for the iniBuilds A340-300, A350-900 and A350-1000 are unfinished and untested, and work on them is parked.
  The names for the A350 are from before its version 2 of 18 December 2026.
- Everything else is in [KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md).
