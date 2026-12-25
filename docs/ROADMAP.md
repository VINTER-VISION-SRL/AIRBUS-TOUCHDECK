# Roadmap

What comes next. No dates, no promises. What does not work today is in [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).

## Next

- Follow the download steps of the [user guide](USER_GUIDE.md#start) once from beginning to end on a Windows PC.
- **Use TouchDeck for the first time with the real simulator and with a physical tablet**, beginning with the A320neo and
  the [first check](QA.md#first-check). Answer the
  [open questions](AIRCRAFT_INTEGRATION.md#not-yet-checked-in-the-simulator).
- Run the guided check of [verify mode](TESTING.md#verify-mode-test-against-the-real-aircraft) with the A320neo,
  correct wrong names and numbers, and add the reports to `docs/verification`, which does not exist yet.
- Find a second source for the controls whose `confidence` is low or medium.
- Before the first release: decide whether "Airbus" stays in the name of the repository and in the titles of the pages
  ([Names](LICENSE_DECISION.md#names)), and name the owner of the copyright in
  [LICENSE](../LICENSE).
- On GitHub, before the first release: switch on private vulnerability reports and Dependabot alerts, and add a description
  and topics.

## Later

- Finish the A340-300, A350-900 and A350-1000. They are parked until the A320neo is checked.
- **Check every control of the A350 again with version 2 of the aircraft.** Version 2.0.0 came out on 18 December 2026,
  only for Microsoft Flight Simulator 2024, with a rebuilt cockpit and without a published list of variables. Everything
  TouchDeck knows about the A350 comes from version 1, up to 1.2.8.
- Show the text of the A340-300 MCDU, which the aircraft publishes itself.
- A small optional module inside the simulator, for events that a program outside cannot send. TouchDeck must keep
  working without it.
- Start TouchDeck together with the simulator.
- More Airbus aircraft, with the same kind of files as the first four ([ADDING_AIRCRAFT.md](ADDING_AIRCRAFT.md)).

## Not planned

- Pictures of the cockpit displays. The simulator has no interface for them, and they are the work of others.
- A cloud service.
- Accounts.
- Tracking of any kind.
