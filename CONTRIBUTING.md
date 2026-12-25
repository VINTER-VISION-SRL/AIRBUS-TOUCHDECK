# Contributing

Thank you for helping. The most useful contributions right now need a simulator, not code: run `TouchDeck.cmd --verify`
with a supported aircraft, choose the guided check and attach the report to an issue
([how](docs/USER_GUIDE.md#check-the-controls-in-the-simulator)). [docs/QA.md](docs/QA.md) lists what to check, from cold
and dark to landing. Do not change the report: TouchDeck needs the folder of
the aircraft in it. The part of the folder that can contain your Windows user name is left out.

## Report a problem

Use the bug form. In TouchDeck tap the aircraft name, then "Copy details", and paste the result. It holds the aircraft
and its folder, the versions, the state of the connection, the last control you touched and the last log lines. Read it
before you post it: it can contain addresses of devices in your network, names of computers and your Windows user name.

## Fix or add a control

1. Read [docs/CONTROL_MODEL.md](docs/CONTROL_MODEL.md). For a new aircraft read
   [docs/ADDING_AIRCRAFT.md](docs/ADDING_AIRCRAFT.md).
2. Change `config/aircraft/<family>/controls.json`. Most fixes need no code.
3. Say in `sources` how you know: the simulator's developer mode, documentation, or a public project.
4. Set `confidence` by how good your sources are, not by whether somebody has tried the control.
   [docs/CONTROL_MODEL.md](docs/CONTROL_MODEL.md#confidence) explains both.
5. Run `npm run matrix`, which updates the tables of controls in `docs/`, and then `npm run check`.

## Change code

1. Set up as described in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).
2. Write a test that fails without your change.
3. Keep it small. One subject per pull request.
4. Run `npm run check`.
5. Write commit messages like `fix(a320): correct APU bleed light` or `feat(ui): add rudder trim`.

## What cannot be accepted

- Files, code, textures, sounds or text taken from aircraft products or from the simulator, in any form.
- SDK headers or libraries.
- Code under a licence that does not allow use in an Apache-2.0 project. Names of variables are facts and may be used;
  preset collections and source files may not be copied.
- Accounts, telemetry, cloud services.
- Passwords, keys or personal data, also in logs and screenshots.

Contributions are licensed under [Apache-2.0](LICENSE).
