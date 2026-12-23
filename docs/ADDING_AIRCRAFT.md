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
         "match": [{ "title": "a330-200", "path": "a330" }],
         "example": { "title": "A330-200 House", "path": "SimObjects\\Airplanes\\a330-200\\aircraft.cfg" }
       }
     ],
     "pages": [{ "section": "overhead", "title": "Electrical", "panels": ["Elec"] }]
   }
   ```

   `title` and `path` are case-insensitive regular expressions, tested against the aircraft title and the folder of its
   `aircraft.cfg`. Write `/` between folders in `path`: TouchDeck turns the `\` that the simulator reports into `/`
   before it compares. All fields of a rule must match, one rule is enough. Exactly one variant in the whole application
   may match an aircraft: if two do, TouchDeck selects neither. `example` is a title and path the simulator really
   reports: the mock simulator uses it, and a test checks that it is recognised.
3. **Find the variables.** Start with the simulator's own developer mode (Behaviors window: hover a switch, press
   Ctrl+G). Write down for each control what changes when it is moved and what moves it. Do not copy files or code from
   the aircraft.
4. **Write the controls** as described in [CONTROL_MODEL.md](CONTROL_MODEL.md). Use the ids that other aircraft already
   use for the same control: `elec.bat1` is battery 1 everywhere. Name the `sources`, and set `confidence` by how good
   they are, not by whether the control works ([CONTROL_MODEL.md](CONTROL_MODEL.md#confidence)).
5. **Leave out what you do not know.** A missing control is better than one that does nothing.
6. **Run the checks**: `npm test` loads every mapping, moves every writable control in the mock simulator and compares the
   result.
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
   SIMULATOR VERIFIED.

A different cockpit needs no new screens. The tablet draws the pages, panels and control types that the mapping names. If
an aircraft has a control that none of the seven types can show, add a type to
[`src/shared/protocol.ts`](../src/shared/protocol.ts) and [`src/ui/controls`](../src/ui/controls), so that every aircraft
can use it.
