# Final audit

25 December 2026, version 0.1.0 before its first release: commit `07a33c4` and the repairs made right after it, up
to `5d05873`. Only the A320neo was audited.

**In short: TouchDeck works with its own simulated aircraft. Whether it works with the real A320neo is not known,
because nobody has tried.**

## Ratings

- **PASS**: checked, nothing important is open.
- **PARTIAL**: checked, something is open or could not be checked.
- **FAIL**: does not work today.
- **NOT VERIFIED**: only the real simulator can answer it, and nobody has tried.

| Category              | Rating       | Evidence                                                                                                                                                                                                                   |
| --------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Architecture          | PASS         | Every command takes one path to the simulator and back, and in a simulated flight of 81 steps the tablet page agreed with the simulated aircraft at the end.                                                               |
| Code quality          | PASS         | The type check and the style check report nothing, and the faults that the reviewers found in the code are repaired and have tests.                                                                                        |
| Dependency quality    | PASS         | Only two packages are needed at run time, `npm audit` finds no known fault, and the checksum of the packed Node.js is compared at every build.                                                                             |
| Security              | PARTIAL      | The checks in [SECURITY.md](../SECURITY.md) are in the code, but everyone in your network can operate the panel, nobody has attacked it from a second computer, and GitHub's private form for reporting a weakness is off. |
| Licensing             | PARTIAL      | The package holds the licence texts of everything in it, but no owner of the copyright is named and the use of "Airbus" in the name is undecided.                                                                          |
| Installation          | PARTIAL      | The download steps lead to a package that GitHub built from the main branch and started on its own Windows machine, but nobody has followed them on a PC of their own.                                                     |
| User experience       | PARTIAL      | A simulated flight from cold and dark to landing worked with taps only, in Chrome on a computer and in two tablet sizes; no real tablet was used.                                                                          |
| Simulator integration | NOT VERIFIED | TouchDeck has never been connected to Microsoft Flight Simulator 2024.                                                                                                                                                     |
| Aircraft support      | NOT VERIFIED | None of the 790 controls was tried in the real A320neo, and for 526 of them our own [table](A320.md) calls the evidence for the name or the positions low.                                                                 |
| Tests                 | PARTIAL      | All 535 automated tests pass on the computer of the audit and on GitHub's Linux and Windows machines, but they know only the simulated aircraft and only Chrome.                                                           |
| Documentation         | PASS         | The commands, numbers and names that were compared agree with the program, and the links that led nowhere lead to their pages now.                                                                                         |
| Git cleanliness       | PASS         | The search found no passwords or keys, the commit messages follow one pattern, and the checks of the main branch pass. One small question about an old commit is with the owner.                                           |

## What is open

The most important comes first.

1. **Nobody has tried TouchDeck in the real simulator.** A control may do nothing or move the wrong thing. Start with
   the [first check](QA.md#first-check).
2. **Nobody has used a real tablet.** Touch, Safari, sleep and wake, and a real Wi-Fi are untested.
3. **Nobody has followed the download steps or started TouchDeck on a Windows PC of their own.** The questions of
   Windows and its firewall are described, but nobody has seen them with TouchDeck.
4. **Decisions of the owner before a release:** the name in the copyright line, and whether "Airbus" stays in the name.
5. **Settings on GitHub:** private reports of weaknesses and warnings about faults in packages are off, and the page has
   no description.

9 of the 790 controls are marked UNSUPPORTED, and the cockpit displays are not shown. [Known limitations](KNOWN_LIMITATIONS.md)
says why.

The A340-300, A350-900 and A350-1000 are parked and were not part of this audit.

## How it was checked

The reviewers were AI agents (Claude), not people. They were not the ones that wrote the program.

**First audit**, commit `5fd9b4b`, 25 December 2026. It covered the program without the tablet page: architecture, code,
security, licences and packages, the link to the simulator, and the aircraft data against their sources. The faults were
repaired, except for decisions of the owner and what concerns the parked aircraft. Another agent then took 70 repairs
out again to see whether a test notices. The tests noticed 69.

**Second audit**, commit `07a33c4`, 25 December 2026. It looked at what had changed since then and at the whole from
outside:

- One reviewer flew the simulated flight in Chrome, followed 25 A320neo controls from the source to the tablet page, and
  broke the program on purpose in 20 places. The tests noticed 17. The other 3 have tests now.
- One reviewer took a fresh copy, built the package, and compared the documents, the licences, the history and the
  settings on GitHub with what they should be.
- Another agent repaired what could be repaired here.
- A last one checked the repairs. It ran all tests again, built, unpacked and started the package on a Mac, and broke
  six of the repaired or newly tested places again. A test noticed each one. The repaired timing test also passed 24
  times on a busy computer. This agent wrote the first version of this page.
- After that the repairs went into the main branch. GitHub ran all checks on Linux and Windows, built the package and
  started it on Windows ([run 51853070722](https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/actions/runs/51853070722)). The
  agent that leads the work then brought this page up to date, including the ratings of installation, documentation and
  Git cleanliness. It is Claude as well and not independent.

## What nobody has tested

- Any control, light or number in the real simulator.
- Any real tablet, and any browser other than Chrome.
- A Windows PC with the simulator. The automated tests and the package have run on GitHub's Windows machines, which have
  no simulator.
- The automatic release on GitHub. It has never run.
- An attack from a second computer in the network.
- Legal questions. Nothing here is legal advice.
