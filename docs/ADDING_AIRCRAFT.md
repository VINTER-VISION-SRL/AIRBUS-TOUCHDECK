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
   `aircraft.cfg`. All fields of a rule must match, one rule is enough. Exactly one variant in the whole application may
   match an aircraft: if two do, TouchDeck selects neither. `example` is a title and path the simulator really reports:
   the mock simulator uses it, and a test checks that it is recognised.
3. **Find the variables.** Start with the simulator's own developer mode (Behaviors window: hover a switch, press
   Ctrl+G). Write down for each control what changes when it is moved and what moves it. Do not copy files or code from
   the aircraft.
4. **Write the controls** as described in [CONTROL_MODEL.md](CONTROL_MODEL.md). Use the ids that other aircraft already
   use for the same control: `elec.bat1` is battery 1 everywhere. Set `confidence` honestly and name the `sources`.
5. **Leave out what you do not know.** A missing control is better than one that does nothing.
6. **Run the checks**: `npm test` loads every mapping, moves every writable control in the mock simulator and compares the
   result.
7. **Try it on the tablet**: `npm start -- --mock a330-200`.
8. **Verify in the simulator** with `npm start -- --verify` and commit the report. Only then may the docs say
   SIMULATOR VERIFIED.
9. **Document it** in `docs/<AIRCRAFT>.md`: what works, what does not, and why.

A different cockpit needs no new screens. The tablet draws the pages, panels and control types that the mapping names. If
an aircraft has a control that none of the seven types can show, add a type to
[`src/shared/protocol.ts`](../src/shared/protocol.ts) and [`src/ui/controls`](../src/ui/controls), so that every aircraft
can use it.
