# Adding an aircraft

For developers. An aircraft is data: no core code changes. Budget most of the time for finding out how the aircraft
exposes its cockpit, not for typing.

1. **Create the folder** `config/aircraft/<family>/` with `aircraft.json` and `controls.json`.
2. **Describe how to recognise it** in `aircraft.json`:

   ```json
   {
     "family": "A330",
     "variants": [
       {
         "key": "a330-200",
         "name": "A330-200",
         "match": [{ "path": "/a330-200/" }],
         "example": { "title": "A330-200 House", "path": "SimObjects\\Airplanes\\a330-200\\aircraft.cfg" }
       }
     ],
     "pages": [{ "section": "overhead", "title": "Electrical", "panels": ["Elec"] }]
   }
   ```

   `key` is the short name of the variant. No other aircraft may have the same one.

   `match` is a list of rules, and one that fits is enough. `path` is a case-insensitive regular expression for the path
   of the `aircraft.cfg`. Write `/` between folders: TouchDeck turns the `\` that the simulator reports into `/` before
   it compares. Be exact, `a330` alone would also fit the A330-300: if two variants in the whole application match an
   aircraft, TouchDeck selects neither. A rule can test the `title` too, and then both must match. But the title can
   change with the livery, so `npm test` wants every aircraft to be recognised by its path alone.

   `example` is a title and path the simulator really reports: the mock simulator uses it, and a test checks that it is
   recognised. The details on the tablet show both. There the path starts at the folder with the packages, because the
   part before it can contain the name of a person.
3. **Find the variables.** Start with the simulator's own developer mode (Behaviors window: hover a switch, press
   Ctrl+G). Write down for each control what changes when it is moved and what moves it. Do not copy files or code from
   the aircraft.
4. **Write the controls** as described in [CONTROL_MODEL.md](CONTROL_MODEL.md). Use the ids that other aircraft already
   use for the same control: `elec.bat1` is battery 1 everywhere. Name the [sources](CONTROL_MODEL.md#sources), and set
   the [confidence](CONTROL_MODEL.md#confidence) by how good they are, not by whether the control works.

   If a control can move the aircraft, stop an engine or cannot be put back, add `risk` with the reason in a few words,
   for example `"risk": "it stops an engine"`. The guided check of step 9 then leaves it alone. Without `risk` the check
   leaves alone only what is under a guard, and the risky controls that the first four aircraft have, by their ids (such
   as `eng.master1`).

   The names for `section` are fixed and come from an Airbus: `overhead`, `fcu`, `efis`, `pedestal`, `mcdu`,
   `ecam`, `displays` and `flight`. Put the parts of another cockpit where they fit best, for example the autopilot
   panel of a Boeing under `fcu` and its CDUs under `mcdu`. The titles of pages and panels are free.
5. **Never guess.** A missing control is better than one that does nothing.
   - Not looked for yet: leave the control out.
   - Looked for, but no name is known: write the control without `read`, `write` and `lights`, with the confidence
     `low`, and give the reason in `note`. The tablet shows it greyed out, and your note in the details, so everybody
     sees that it is a known gap.
6. **Run the checks**: `npm test` loads every mapping, moves every writable control in the mock simulator and compares the
   result. A control with a mistake is left out, and a line says which one and why
   ([CONTROL_MODEL.md](CONTROL_MODEL.md#mistakes)).
7. **Try it on the tablet**: `npm start -- --mock a330-200`.
8. **Document it** in `docs/<FAMILY>.md`, with the family in capital letters, for example `docs/A330.md`: what works,
   what does not, and why. Put these two lines where the tables of controls belong, then run `npm run matrix`. CI fails
   while the file or the lines are missing or the tables are out of date.

   ```md
   <!-- matrix:start -->
   <!-- matrix:end -->
   ```

9. **Check it in the simulator** with the guided check of `npm start -- --verify`, and commit the report as described in
   [TESTING.md](TESTING.md#from-a-report-to-the-tables). Only a control that a person saw reacting gets the status
   SIMULATOR VERIFIED. The check moves every other control that can be operated, so make sure first that no risky one is
   without `risk`.

A different cockpit needs no new screens. The tablet draws the pages, panels and control types that the mapping names. A
page can also look like the real panel: see [Drawn panels](CONTROL_MODEL.md#drawn-panels). If
an aircraft has a control that none of the seven types can show, add a type to
[`src/shared/protocol.ts`](../src/shared/protocol.ts) and [`src/ui/controls`](../src/ui/controls), so that every aircraft
can use it.
