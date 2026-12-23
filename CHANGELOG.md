# Changelog

All notable changes. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

First version. Nobody has tried it with the real simulator, on a Windows PC or on a physical tablet yet.

### Added

- Tablet page with sections for overhead, FCU, EFIS, pedestal, MCDU, ECAM, displays and flight controls
- SimConnect bridge with automatic reconnect
- Aircraft adapters for the A320neo, A340-300, A350-900 and A350-1000
- Aircraft detection with a safe manual choice
- Mock simulator for use and tests without Microsoft Flight Simulator
- Verify mode that operates the controls in the simulator, asks whether the cockpit reacted and writes a report
- Windows package: a folder with an unmodified Node.js, nothing to install
