# Checking TouchDeck in the simulator

This document is for a person who sits at the simulator with a tablet. You need no knowledge of the program. It covers
one aircraft, the A320neo by Microsoft and Asobo in Microsoft Flight Simulator 2024.

TouchDeck was built and tested against its own simulated aircraft. Nobody has checked it against the real one yet, so
every result helps, also a bad one.

| You have                   | Do                                                            |
| -------------------------- | ------------------------------------------------------------- |
| the simulator, first time  | [First check](#first-check)                                   |
| 5 minutes                  | [Smoke test](#smoke-test-5-minutes)                           |
| half an hour               | [Connection](#connection) and [Tablet pages](#tablet-pages)   |
| time for a flight          | [One flight with the A320neo](#one-flight-with-the-a320neo)   |
| a new version to publish   | [Before a release](#before-a-release)                         |
| a report from someone else | [From a result to the project](#from-a-result-to-the-project) |

## First check

For one person, before anything else. TouchDeck moves the switches by itself and writes down what the simulator answers.
You need no tablet for steps 1 to 6. TouchDeck is not on the PC yet? See [Start](USER_GUIDE.md#start) in the user guide.

**Before you start:** the A320neo stands parked, parking brake set, engines off, external power or the APU on. **The
switches in the cockpit will really move.** Do not use a flight that you want to keep.

1. Close TouchDeck if it is running. Sit in the cockpit and wait until the flight has loaded completely.
2. Open the folder `TouchDeck` in the Windows Explorer, type `cmd` in the address bar and press Enter. In the black
   window type `TouchDeck.cmd --verify` and press Enter.
3. Wait for the line that starts with `Found: A320neo`. If it does not come within a few minutes, copy what the window
   says and stop here. If it says that the aircraft is not recognised, also start `TouchDeck.cmd` in the normal way, tap
   the name of the aircraft on the tablet and send the text from `Copy details`. If your Windows user name is in it,
   replace it.
4. **Automatic check:** type `1` and Enter, then Enter once more for `Everything`. You need not watch. Displays may go
   dark for a moment near the end, when the switches for electrical power are tried.
5. Read the end of the list. If it says `NOT PUT BACK`, or the cockpit looks different from before, load the flight
   again.
6. **Guided check:** start `TouchDeck.cmd --verify` again and type `2`. At the next question type the number in front of
   `FCU`. After each control TouchDeck asks what you saw. Look at the **cockpit** and type `y` (yes), `n` (no), `r`
   (repeat), `s` (skip) or `q` (stop). If you have time, do other parts of the cockpit in the same way.
7. **With the tablet:** start `TouchDeck.cmd` without anything behind it, open it on the tablet and go through
   [Check first](#check-first).

Keep this order. An automatic check that is newer than a guided one takes the "yes" of the guided check away. You can
stop at any time with Ctrl+C. If Windows then asks `Terminate batch job (Y/N)?`, type `Y`.

**Where the reports are:** in the folder `TouchDeck`, under `app\reports`. Each check writes its own file, for example
`verify-a320neo-2026-12-26-0930.json`. The last lines in the window name the file.

**What to send back:**

- all files from `app\reports`, also those of a check that you stopped
- your results from "Check first", with the version of TouchDeck and of the simulator
- if something failed: a photo of the cockpit and of the tablet, and the text from `Copy details`. You find it on the
  tablet when you tap the name of the aircraft at the top.

What the words in the list mean:

| Word       | Meaning                                                                             |
| ---------- | ----------------------------------------------------------------------------------- |
| `SEEN`     | you saw it move in the cockpit: this one works                                      |
| `OK`       | the simulator reported it, but nobody confirmed it in the cockpit                   |
| `NOT SEEN` | you answered "no"                                                                   |
| `FAILED`   | the simulator did not react as expected                                             |
| `BY HAND`  | TouchDeck cannot tell, try it yourself. Many of these are normal, they are no error |
| `SKIPPED`  | not touched, for example everything about fire, the engines and the landing gear    |

## Check first

The controls whose failure tells the most. Each line stands for a different kind of name inside the aircraft. Parked,
parking brake set, engines off, external power on; for line 13 the APU has to run. Put each control back after its line.

**Watch the cockpit, not the tablet.** The simulator can store a wrong name and report it back. The tablet then looks
right although nothing has moved.

|     | On the tablet                                     | In the cockpit                                        | If it fails                                            |
| --- | ------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------ |
| 1   | OVHD, ELEC: `BAT 1` **OFF**, then **AUTO**        | the pushbutton changes                                | your version uses other names: stop, and tell us       |
| 2   | OVHD, HYD: `ENG 1 PUMP` **OFF**, then **ON**      | the same, and OFF is really OFF                       | pushbuttons may work the wrong way round               |
| 3   | OVHD, EXT LT: `STROBE` **ON**, `WING` **ON**      | both go to ON, not to OFF                             | switches may work the wrong way round                  |
| 4   | OVHD, SIGNS: `SEAT BELTS` **ON**                  | the switch goes to ON, not to OFF                     | as line 3                                              |
| 5   | FCU, FCU: `ALT`, turn, then PUSH and PULL         | the number changes, push and pull do what they should | the knobs of the FCU                                   |
| 6   | EFIS, EFIS CAPT: `ARPT`, twice                    | its light comes on and goes out                       | pushbuttons with a light                               |
| 7   | EFIS, EFIS CAPT: `BARO`, turn                     | the number on the PFD follows                         | the simulator's standard commands                      |
| 8   | EFIS, EFIS F/O: `ND RANGE` one step               | the first officer's knob moves                        | the first officer's side, whose names are less certain |
| 9   | ECAM, ECAM CP: `HYD`                              | the HYD page appears                                  | the ECAM keys                                          |
| 10  | MCDU, MCDU 1: `DIR`, then `A` and `1`             | the page opens, "A1" stands in the bottom line        | the MCDU keys                                          |
| 11  | PED, VHF 1: `VHF 1 STBY`, turn, then `VHF 1 SWAP` | the radio panel shows the new frequency               | the simulator's standard radios                        |
| 12  | PED, WX RADAR: `PWS` **AUTO**, then **OFF**       | the switch follows                                    | names that may belong to another aircraft              |
| 13  | DISP, SD APU: read `EGT`                          | the APU page of the ECAM shows the same number        | values taken over from other aircraft                  |
| 14  | F/CTL, FLAPS: look at `FLAPS`, touch nothing      | the lever stands where the tablet shows it            | positions of levers                                    |
| 15  | MCDU: pop out its screen as the page says         | a new window; the tablet shows the same screen        | the picture of the MCDU; its keys work without it      |

Line 1 fails: do not go on, most of the rest will not work either. Another line fails: note it and go on.

## How to use this document

**The names.** `OVHD, ELEC: BAT 1` means: tap `OVHD` on the left edge of the tablet, swipe until you see the panel with
the title ELEC, and take the control `BAT 1`. Some names occur more than once, `ENG 1` for example, so always look at
the title of the panel. A position or a light is written in **bold**.

**Three questions for every control:**

1. Does the control in the cockpit move, in the right direction?
2. Does the aircraft do what belongs to it, for example does the light come on?
3. Does the tablet show the position that the cockpit has?

**Write down one line for each step:**

```text
TouchDeck 0.1.0, simulator 1.x.x.x, tablet and browser, date
Before start, 3   PASS
Before start, 4   FAIL   tablet: STROBE ON. Cockpit: went to OFF. Second try the same.
Before start, 5   NOT TESTED   no time
```

- **PASS** only if you saw it in the cockpit, not only on the tablet.
- **FAIL** with three things: what you touched, what the cockpit did, what the tablet showed.
- **NOT TESTED** is a good answer. Never guess.
- Not sure? Try once more, then write down both results.

These are no errors: `NO FEEDBACK` (the aircraft does not report this position), `UNSUPPORTED` or a crossed-out key (the
aircraft offers no known way), `NO DATA` and `---` as long as the cockpit has no power.

## Smoke test (5 minutes)

Aircraft parked, parking brake set, engines off, external power or APU on, TouchDeck started, tablet connected.

|     | Do                                           | Must happen                                                       |
| --- | -------------------------------------------- | ----------------------------------------------------------------- |
| 1   | Look at the top of the tablet                | the name of the aircraft and **READY**                            |
| 2   | Tap all eight sections on the left edge      | each one shows panels, nothing is empty                           |
| 3   | OVHD, INT LT: `DOME`, one position further   | the switch in the cockpit moves, the light changes                |
| 4   | Move the same switch back **in the cockpit** | the tablet follows within a second or two                         |
| 5   | FCU, FCU: `ALT`, drag up                     | the number in the cockpit rises, then the tablet shows the same   |
| 6   | EFIS, EFIS CAPT: `CSTR`, twice               | the light in the cockpit comes on and goes out, on the tablet too |
| 7   | MCDU, MCDU 1: `PERF`                         | the PERF page opens in the cockpit                                |
| 8   | ECAM, ECAM CP: `DOOR`                        | the DOOR page opens in the cockpit                                |

One of these fails: stop, write it down and report it. The longer tests would only repeat it.

## Connection

Aircraft parked. Words like `READY` stand at the top of the tablet.

|     | Do                                                                                                    | Must happen                                                                                                                               |
| --- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Start order:** start TouchDeck first, open the tablet, then start the simulator                     | first `NO SIMULATOR`, then `CONNECTED` in the menu, `READY` when you sit in the cockpit. You touch nothing for it                         |
| 2   | Close TouchDeck. With the flight loaded, start it again                                               | the tablet says `NO CONNECTION`, then comes back to `READY` by itself                                                                     |
| 3   | **Simulator closed:** close the simulator while the tablet is on                                      | `RECONNECTING` or `NO SIMULATOR`, the controls are dimmed and do nothing                                                                  |
| 4   | Start the simulator again and load the flight                                                         | back to `READY` without a new start of TouchDeck. The positions are those of the new flight                                               |
| 5   | **Flight ended:** go back to the menu of the simulator                                                | the controls are locked, at the latest after about half a minute. No old position can be operated                                         |
| 6   | Load the A320neo again, at another airport                                                            | `READY`, and the positions agree with the cockpit                                                                                         |
| 7   | **Wrong aircraft:** load an aircraft that is no Airbus                                                | `NOT SUPPORTED`, the message names the aircraft. Do **not** pick a layout by hand                                                         |
| 8   | **Aircraft changed:** load the A320neo after it                                                       | the tablet shows the A320neo and `READY`                                                                                                  |
| 9   | **Wi-Fi lost:** switch the Wi-Fi of the tablet off, wait for the message, tap a switch                | `NO CONNECTION`, the controls are dimmed, nothing moves in the cockpit                                                                    |
| 10  | Move a switch in the cockpit, then switch the Wi-Fi on                                                | back to `READY` by itself. The tablet shows the new position. Your tap from step 9 does **not** come through late                         |
| 11  | **Tablet asleep:** switch the screen off for 5 minutes, move a switch in the cockpit, wake the tablet | back to `READY` by itself within a few seconds, with the new position. Write down how long it took and whether you had to reload the page |
| 12  | The same with only 10 seconds                                                                         | as step 11                                                                                                                                |
| 13  | **Two tablets** (or a tablet and a browser on the PC): move a switch on one                           | both show the new position                                                                                                                |
| 14  | Touch different controls on both at the same time                                                     | both work                                                                                                                                 |

### Pause

Nobody knows yet what the simulator does with a tap during a pause. Please find out. Do it on the ground with OVHD, EXT
LT: `STROBE`, once with the pause key and once with the Esc menu.

1. Pause the simulator. Tap another position of `STROBE`, once.
2. What does the tablet say? Expected after two seconds: `… did not move. Is the simulator paused?`
3. Leave the pause on for one minute. Write down what stands at the top of the tablet.
4. End the pause and touch nothing. **Does the switch in the cockpit move now, by itself?** Write down yes or no.
5. Does the tablet show the same position as the cockpit?

Until this is known, do not tap while the simulator is paused.

## Tablet pages

Most of this also works without the simulator: `TouchDeck.cmd --mock a320neo`. The tablet then shows `MOCK SIMULATOR`.
Such a result says something about the pages, nothing about the aircraft. With the simulator, do it parked, with the
engines off.

|     | Test              | Do                                                                                  | Must happen                                                                                                  |
| --- | ----------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 1   | Landscape         | go through all pages                                                                | nothing cut off, nothing on top of another control, all texts readable                                       |
| 2   | Portrait          | turn the tablet, then turn it back                                                  | upright is not made for it, write down what you see. Back in landscape everything is as before               |
| 3   | Small tablet      | about 8 inches: tap keys of MCDU 1 with the thumb                                   | you hit the key you mean                                                                                     |
| 4   | Large tablet      | about 13 inches: go through all pages                                               | nothing looks lost or blurred                                                                                |
| 5   | Swipe             | swipe left and right, also when the finger starts on a button. Then start on a knob | the page changes, no control moves. On a knob or a lever the page stays, and nothing moves either            |
| 6   | Quick tap         | tap a button at once after a swipe, and very briefly with another finger            | each tap counts once                                                                                         |
| 7   | Direct navigation | tap the sections on the left edge, then the page names of a section                 | the page opens at once, the section is marked                                                                |
| 8   | Guarded control   | OVHD, HYD: `BLUE ELEC PUMP`, tap once and wait                                      | only the red cover opens, and closes by itself after 4 seconds. Nothing moves in the cockpit                 |
| 9   |                   | tap twice very quickly                                                              | the cover opens, the control does **not** move                                                               |
| 10  |                   | tap, wait a second, tap again. Then put it back to **AUTO** in the same way         | now it moves                                                                                                 |
| 11  | Rotary control    | FCU, FCU: `HDG TRK`, drag up, drag down, tap **−** and **+**, hold **+**            | up is more. One tap is one step, holding goes on. While you drag, the wanted number stands dimmed beside it  |
| 12  |                   | FCU, FCU: `HDG TRK`, PUSH and PULL                                                  | each does only its own thing                                                                                 |
| 13  | Two fingers       | hold **+** of one knob and tap another control                                      | both react                                                                                                   |
| 14  | Unsupported       | OVHD, INT LT: find the control that is marked as unsupported and tap it             | a message says that TouchDeck cannot operate it on this aircraft yet                                         |
| 15  | Only shown        | DISP, SD FUEL: `FOB`, tap it                                                        | nothing happens                                                                                              |
| 16  | Locked controls   | close the simulator, or TouchDeck, and tap a switch                                 | the controls are dimmed and do not react, a message says why                                                 |
| 17  | Colours           | look at lights that are on and off, in a bright and in a dark room                  | you can tell on from off at a glance, also without looking at the colour: the state stands under it in words |
| 18  | Night             | tap `NIGHT` at the top, reload the page                                             | the page gets darker and stays so, you can still read it                                                     |
| 19  | Text size         | set the text of the tablet or the browser one step larger                           | nothing is cut off. Write down which size still works                                                        |
| 20  | Messages          | cause a message, for example with step 14                                           | it goes away after about 6 seconds, or when you tap it                                                       |

## One flight with the A320neo

A short flight in good weather is enough. You can stop after any part.

**Rules for this flight:**

- This is a test, not a procedure for a real aircraft. Fly as you always do and take the steps in between.
- Something else than expected moves: put it right **in the cockpit**, then write it down.
- Do not touch the tablet from take-off power to 1,000 ft, and from 1,000 ft down to the runway.
- Fire, engines, electrical power, hydraulics, fuel pumps, packs and flight control computers are tested on the ground
  only. The landing gear is moved in the cockpit only.
- Do not do it online with other people the first time.

### Cold and dark

Start with a parked, cold and dark aircraft and the parking brake set.

|     | On the tablet                                                     | In the cockpit                       | The tablet then shows                                    |
| --- | ----------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------- |
| 1   | PED, PARK BRK: look at `PARKING BRK`                              | the brake is set                     | **ON**                                                   |
| 2   | PED, ENG: look at `ENG 1 MASTER` and `ENG 2 MASTER`               | both levers are off                  | **OFF** on both                                          |
| 3   | F/CTL, LDG GEAR: look at `L/G LEVER`, touch nothing               | the lever is down                    | **DOWN**                                                 |
| 4   | OVHD, ELEC: `BAT 1` and `BAT 2` to **AUTO**                       | both pushbuttons go in, OFF goes out | **AUTO** on both, `BAT 1 V` and `BAT 2 V` show a voltage |
| 5   | **The other way:** move `BAT 2` in the cockpit to OFF and to AUTO |                                      | OVHD, ELEC: `BAT 2` follows, **OFF**, then **AUTO**      |

### Power up

|     | On the tablet                                                 | In the cockpit                                      | The tablet then shows                                 |
| --- | ------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------- |
| 1   | DISP, GROUND: `GPU` to **CONNECTED**                          | AVAIL lights up on the EXT PWR pushbutton           | **CONNECTED**. OVHD, ELEC: `EXT PWR` lights **AVAIL** |
| 2   | OVHD, ELEC: `EXT PWR` to **ON**                               | the displays start                                  | **ON**                                                |
| 3   | DISP, SD ELEC: look at `AC 1 POWERED`                         | the ELEC page shows AC 1 with power                 | **POWERED**                                           |
| 4   | OVHD, INT LT: `ANN LT` to **TEST**, then **BRT**              | all lights come on, then go back                    | **TEST**, then **BRT**                                |
| 5   | OVHD, INT LT: `DOME` to **DIM**, then **OFF**                 | the cockpit light follows                           | **DIM**, then **OFF**                                 |
| 6   | OVHD, ADIRS: `IR 1 MODE`, `IR 2 MODE`, `IR 3 MODE` to **NAV** | the three knobs go to NAV, ON BAT lights up briefly | **NAV** on all three                                  |
| 7   | OVHD, OXYGEN: `CREW SUPPLY` to **ON**                         | the OFF light goes out                              | **ON**                                                |
| 8   | OVHD, EXT LT: `NAV & LOGO` to **NAV 1**                       | the switch goes to 1, the lights outside are on     | **NAV 1**                                             |

### Before start

|     | On the tablet                                                                    | In the cockpit                                      | The tablet then shows                     |
| --- | -------------------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------- |
| 1   | OVHD, APU: `MASTER SW` to **ON**                                                 | ON lights up, the APU page appears                  | **ON**                                    |
| 2   | OVHD, APU: `START`                                                               | ON lights up, later AVAIL                           | the light **ON**, later **AVAIL**         |
| 3   | DISP, SD APU: read `N` and `EGT`                                                 | the APU page shows the same                         | the same numbers, rising                  |
| 4   | OVHD, AIR COND: `APU BLEED` to **ON**                                            | ON lights up                                        | **ON**                                    |
| 5   | OVHD, FUEL: `L TK PUMP 1`, `L TK PUMP 2`, `R TK PUMP 1`, `R TK PUMP 2` to **ON** | the OFF lights go out                               | **ON** on all four                        |
| 6   | DISP, SD FUEL: read `FOB`                                                        | the same number as on the ECAM                      | mind the unit, kg or lb                   |
| 7   | OVHD, SIGNS: `SEAT BELTS` to **ON**, `NO SMOKING` to **AUTO**                    | both switches follow                                | **ON** and **AUTO**                       |
| 8   | OVHD, SIGNS: `EMER EXIT LT` to **ARM**                                           | the switch follows, its OFF light goes out          | **ARM**                                   |
| 9   | MCDU, MCDU 1: `INIT`, then letters and numbers of your route                     | the page opens, each key writes one character       | the same, if its window is open           |
| 10  | MCDU, MCDU 1: `CLR`, `FPLN`, `PERF`, `L1`                                        | each key does what it does in the cockpit           |                                           |
| 11  | EFIS, EFIS CAPT: `BARO`, turn to the pressure of the airport                     | the PFD shows the same number                       | the number, always in hPa                 |
| 12  | EFIS, EFIS CAPT: `FD` off and on                                                 | its light and the bars on the PFD follow            | **OFF**, then **ON**                      |
| 13  | FCU, FCU: `ALT` to your first altitude                                           | the FCU shows the same number                       | the number                                |
| 14  | **The other way:** turn the heading knob in the cockpit                          |                                                     | FCU, FCU: `HDG TRK` shows the same number |
| 15  | PED, ATC/TCAS: `IDENT`                                                           | the ATC panel reacts                                | write down what you see                   |
| 16  | PED, VHF 1: `VHF 1 STBY` to another frequency, then `VHF 1 SWAP`                 | the radio panel changes, the new one becomes active | `VHF 1 ACTIVE` shows the new frequency    |

### Engine start

|     | On the tablet                                                             | In the cockpit                              | The tablet then shows                    |
| --- | ------------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------- |
| 1   | OVHD, ELEC: `EXT PWR` to **OFF**                                          | the displays stay on, the APU supplies them | **OFF**, the light **AVAIL**             |
| 2   | DISP, GROUND: `GPU` to **REMOVED**                                        | AVAIL goes out                              | **REMOVED**                              |
| 3   | OVHD, EXT LT: `BEACON` to **ON**                                          | the switch goes to ON                       | **ON**                                   |
| 4   | PED, ENG: `ENG MODE` to **IGN/START**                                     | the knob follows, the ENG page appears      | **IGN/START**                            |
| 5   | PED, ENG: `ENG 2 MASTER`: open the cover, tap again                       | the lever goes up, the engine starts        | **ON**                                   |
| 6   | DISP, E/WD: read `N2 2`, `EGT 2` and `N1 2`                               | the E/WD shows the same                     | the same numbers, `AVAIL 2` when it runs |
| 7   | PED, ENG: `ENG 1 MASTER`: open the cover, tap again                       | the first engine starts                     | **ON**                                   |
| 8   | PED, ENG: `ENG MODE` to **NORM**                                          | the knob goes back                          | **NORM**                                 |
| 9   | OVHD, AIR COND: `APU BLEED` to **OFF**, OVHD, APU: `MASTER SW` to **OFF** | both lights go out                          | **OFF** on both                          |

Step 5 did not start the engine: move the lever in the cockpit, go on and write it down.

### Taxi

Stand still while you look at the tablet. Never while the aircraft rolls.

|     | On the tablet                                                            | In the cockpit                          | The tablet then shows                            |
| --- | ------------------------------------------------------------------------ | --------------------------------------- | ------------------------------------------------ |
| 1   | OVHD, EXT LT: `NOSE` to **TAXI**, `RWY TURN OFF` to **ON**               | both follow, the lights outside are on  | **TAXI** and **ON**                              |
| 2   | F/CTL, SPEED BRAKE: `GND SPLRS ARM` to **ARMED**                         | the lever is pulled up into ARM         | **ARMED**                                        |
| 3   | F/CTL, FLAPS: `FLAPS` to **1**                                           | the lever goes to 1, the E/WD shows 1+F | **1**                                            |
| 4   | **The other way:** move the flap lever in the cockpit to 2 and back      |                                         | F/CTL, FLAPS: `FLAPS` follows, **2**, then **1** |
| 5   | F/CTL, AUTO BRK: `MAX`                                                   | ON lights up                            | the light **ON**                                 |
| 6   | F/CTL, TRIM: look at `PITCH TRIM`                                        | the same as on the trim wheel           | a percentage, not degrees                        |
| 7   | PED, PARK BRK: `PARKING BRK` to **OFF**, then **ON**, feet on the brakes | the handle follows                      | **OFF**, then **ON**                             |
| 8   | ECAM, ECAM CP: `T.O CONFIG`                                              | the E/WD shows the answer               | the key shows no state                           |

### Take-off

Before you line up. After that, hands off the tablet until you are above 1,000 ft.

|     | On the tablet                                                                                                   | In the cockpit                              | The tablet then shows                                                               |
| --- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------- |
| 1   | PED, ATC/TCAS: `STBY/TA/TA-RA` to **TA/RA**                                                                     | the switch follows                          | **TA/RA**                                                                           |
| 2   | OVHD, EXT LT: `STROBE` to **ON**                                                                                | the switch follows                          | **ON**                                                                              |
| 3   | OVHD, EXT LT: `LAND L` and `LAND R` to **ON**, `NOSE` to **T.O**                                                | all three follow, the lights outside are on | **ON**, **ON** and **T.O**                                                          |
| 4   | **The other way:** raise the gear in the cockpit after take-off. Look at the tablet when you are above 1,000 ft | the gear goes up                            | F/CTL, LDG GEAR: `L/G LEVER` shows **UP**, `LEFT`, `NOSE` and `RIGHT` show no light |

### Climb

|     | On the tablet                                                                | In the cockpit                         | The tablet then shows                 |
| --- | ---------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------- |
| 1   | FCU, FCU: `AP1`                                                              | AP1 lights up, the PFD shows AP1       | the light **ON**                      |
| 2   | FCU, FCU: `ALT` to a higher altitude, then PUSH                              | the aircraft climbs, the PFD shows CLB | the new number                        |
| 3   | FCU, FCU: `HDG TRK`, PULL, then turn 10 degrees                              | the aircraft turns to the heading      | the new number                        |
| 4   | FCU, FCU: `HDG TRK`, PUSH                                                    | the aircraft follows the route again   |                                       |
| 5   | **The other way:** pull and turn the speed knob in the cockpit, then push it |                                        | FCU, FCU: `SPD` shows the same number |
| 6   | EFIS, EFIS CAPT: `BARO`, PULL                                                | the PFD shows STD                      | `QNH/STD` shows **STD**               |
| 7   | OVHD, EXT LT: `LAND L` and `LAND R` to **RETRACT**, above 10,000 ft          | both follow                            | **RETRACT** on both                   |

### Cruise

|     | On the tablet                                                 | In the cockpit                             | The tablet then shows                   |
| --- | ------------------------------------------------------------- | ------------------------------------------ | --------------------------------------- |
| 1   | EFIS, EFIS CAPT: `ND MODE` to **PLAN**, then **NAV**          | the ND changes its picture                 | **PLAN**, then **NAV**                  |
| 2   | EFIS, EFIS CAPT: `ND RANGE` to **160**, then **40**           | the ND changes its range                   | **160**, then **40**                    |
| 3   | **The other way:** turn the range knob in the cockpit         |                                            | EFIS, EFIS CAPT: `ND RANGE` follows     |
| 4   | EFIS, EFIS CAPT: `WPT`, `VOR.D`, `NDB`, one after the other   | only one of them has a light at a time     | the same lights as in the cockpit       |
| 5   | ECAM, ECAM CP: `ENG`, `BLEED`, `PRESS`, `ELEC`, `FUEL`, `STS` | each page opens                            | the light **ON** at the key of the page |
| 6   | DISP, SD PRESS: read `CAB ALT` and `DELTA P`                  | the PRESS page shows the same              | the same numbers                        |
| 7   | DISP, E/WD: read `N1 1` and `FUEL FLOW 1`                     | the E/WD shows the same                    | the same numbers                        |
| 8   | OVHD, SIGNS: `SEAT BELTS` to **OFF**, then **ON**             | the switch follows, you hear the chime     | **OFF**, then **ON**                    |
| 9   | PED, WX RADAR: `TILT` one step up and back                    | the knob follows                           | the number                              |
| 10  | PED, WX RADAR: `SYS 1/OFF/2` to **SYS 1**                     | the switch follows, the ND shows the radar | **SYS 1**                               |

### Descent

|     | On the tablet                                                           | In the cockpit                              | The tablet then shows   |
| --- | ----------------------------------------------------------------------- | ------------------------------------------- | ----------------------- |
| 1   | FCU, FCU: `ALT` to a lower altitude, then PULL                          | the aircraft descends, the PFD shows OP DES | the new number          |
| 2   | FCU, FCU: `V/S FPA`, PULL, then turn                                    | the PFD shows V/S and the same number       | the same number         |
| 3   | F/CTL, SPEED BRAKE: `SPEED BRAKE` to **1/2**, then **RET**              | the lever follows, then goes back in        | **1/2**, then **RET**   |
| 4   | F/CTL, AUTO BRK: `LO`                                                   | ON lights up                                | the light **ON**        |
| 5   | EFIS, EFIS CAPT: `BARO`, PUSH, then turn to the pressure of the airport | STD goes away, the PFD shows the number     | `QNH/STD` shows **QNH** |
| 6   | OVHD, EXT LT: `LAND L` and `LAND R` to **ON**                           | both follow                                 | **ON** on both          |

### Approach

Finish all of this above 1,000 ft.

|     | On the tablet                                          | In the cockpit                                      | The tablet then shows                                                                                |
| --- | ------------------------------------------------------ | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 1   | EFIS, EFIS CAPT: `LS`                                  | its light comes on, the PFD shows the ILS scales    | the light **ON**                                                                                     |
| 2   | F/CTL, FLAPS: `FLAPS` to **1**, below the speed for it | the lever follows                                   | **1**                                                                                                |
| 3   | FCU, FCU: `APPR`                                       | its light comes on, the PFD shows LOC and G/S armed | the light **ON**                                                                                     |
| 4   | **The other way:** lower the gear in the cockpit       |                                                     | F/CTL, LDG GEAR: `L/G LEVER` shows **DOWN**, `LEFT`, `NOSE` and `RIGHT` show **UNLK**, then **DOWN** |
| 5   | **The other way:** set the flaps to 2 in the cockpit   |                                                     | F/CTL, FLAPS: `FLAPS` shows **2**                                                                    |
| 6   | F/CTL, SPEED BRAKE: `GND SPLRS ARM` to **ARMED**       | the lever is pulled up into ARM                     | **ARMED**                                                                                            |

### Landing

Hands off the tablet. Fly and brake in the cockpit. When you stand still, clear of the runway, look at these:

|     | On the tablet                                                                      | In the cockpit                            | The tablet then shows |
| --- | ---------------------------------------------------------------------------------- | ----------------------------------------- | --------------------- |
| 1   | F/CTL, AUTO BRK: look at `LO`                                                      | the light is out after you braked by foot | no light              |
| 2   | F/CTL, FLAPS: look at `FLAPS`                                                      | the lever stands where you left it        | the same position     |
| 3   | If a second person can watch the tablet during the roll-out: F/CTL, AUTO BRK: `LO` | DECEL lights up while the aircraft brakes | the light **DECEL**   |

### After landing

Stand still, clear of the runway.

|     | On the tablet                                                                            | In the cockpit       | The tablet then shows                   |
| --- | ---------------------------------------------------------------------------------------- | -------------------- | --------------------------------------- |
| 1   | F/CTL, SPEED BRAKE: `GND SPLRS ARM` to **DISARMED**                                      | the lever goes down  | **DISARMED**                            |
| 2   | F/CTL, FLAPS: `FLAPS` to **0**                                                           | the lever goes to 0  | **0**                                   |
| 3   | OVHD, EXT LT: `STROBE` to **AUTO**, `LAND L` and `LAND R` to **OFF**, `NOSE` to **TAXI** | all follow           | **AUTO**, **OFF**, **OFF** and **TAXI** |
| 4   | PED, ATC/TCAS: `STBY/TA/TA-RA` to **STBY**                                               | the switch follows   | **STBY**                                |
| 5   | OVHD, APU: `MASTER SW` to **ON**, then `START`                                           | as before the flight | **ON**, later the light **AVAIL**       |

### Shutdown

At the stand.

|     | On the tablet                                                               | In the cockpit             | The tablet then shows |
| --- | --------------------------------------------------------------------------- | -------------------------- | --------------------- |
| 1   | PED, PARK BRK: `PARKING BRK` to **ON**                                      | the handle is set          | **ON**                |
| 2   | PED, ENG: `ENG 1 MASTER` and `ENG 2 MASTER` to **OFF**, each with its cover | both engines stop          | **OFF** on both       |
| 3   | OVHD, EXT LT: `BEACON` to **OFF**                                           | the switch follows         | **OFF**               |
| 4   | OVHD, SIGNS: `SEAT BELTS` to **OFF**                                        | the switch follows         | **OFF**               |
| 5   | DISP, GROUND: `DOOR 1L` to **OPEN**                                         | the front left door opens  | **OPEN**              |
| 6   | DISP, GROUND: `CHOCKS` to **PLACED**                                        | chocks stand at the wheels | **PLACED**            |

### Critical controls, last of all

Only at the stand: parking brake set, engines off, APU running, and a flight that you do not need any more. Some of
these cannot be undone, so load the flight again afterwards. **Never try them in the air.**

|     | On the tablet                                                           | In the cockpit                                                   | The tablet then shows                          |
| --- | ----------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------- |
| 1   | OVHD, FLT CTL: `ELAC 1`, `SEC 1`, `FAC 1` to **OFF**, then **ON**       | OFF lights up, then goes out                                     | **OFF**, then **ON**                           |
| 2   | OVHD, HYD: `PTU` to **OFF**, then **AUTO**                              | OFF lights up, then goes out                                     | **OFF**, then **AUTO**                         |
| 3   | OVHD, AIR COND: `PACK 1` to **OFF**, then **ON**                        | OFF lights up, then goes out                                     | **OFF**, then **ON**                           |
| 4   | OVHD, ELEC: `GEN 1` to **OFF**, then **ON**                             | the pushbutton follows                                           | **OFF**, then **ON**                           |
| 5   | OVHD, ENG 1 FIRE: `ENG 1 TEST`, hold it                                 | the fire warning comes on, and stops when you let go             | OVHD, ENG 1 FIRE: `ENG 1 FIRE` lights **FIRE** |
| 6   | OVHD, ENG 1 FIRE: `ENG 1 FIRE`, with its cover                          | the pushbutton is released                                       | **RELEASED**, not **IN**                       |
| 7   | OVHD, ENG 1 FIRE: `ENG 1 AGENT 1`, with its cover                       | the bottle is empty, DISCH lights up                             | the light **DISCH**                            |
| 8   | OVHD, ENG 2 FIRE: `ENG 2 FIRE`, then `ENG 2 AGENT 1`, with their covers | as steps 6 and 7, on engine 2                                    | **RELEASED** and the light **DISCH**           |
| 9   | OVHD, APU FIRE: `APU FIRE`, with its cover                              | the pushbutton is released, the APU stops, the cockpit goes dark | **RELEASED**, not **IN**                       |

Not in this list: the landing gear lever on the tablet, the thrust levers and the pushback. The parked aircraft could
sink or roll away. TouchDeck uses the simulator's standard commands for some of them, and the aircraft may not follow.

## Before a release

1. On the development computer: `npm run check` and `node scripts/matrix.ts --check` end without an error.
2. Build the Windows package and unpack it into a **new** folder on the simulator PC. Start `TouchDeck.cmd` there.
3. [Smoke test](#smoke-test-5-minutes): all steps.
4. [Connection](#connection): steps 1, 4, 8, 10 and 11.
5. [Tablet pages](#tablet-pages): steps 1, 5, 6, 8, 9 and 11, on the smallest and the largest tablet you have.
6. [Check first](#check-first): all lines.
7. Everything that changed since the last release, and everything that failed then.
8. After an update of the simulator or the aircraft also [One flight with the A320neo](#one-flight-with-the-a320neo).

Do not publish when one of these happens: a control moves that nobody touched, a tap comes through late, a guard opens
and operates with one tap, the tablet shows `READY` with old positions, or line 1 of "Check first" fails. Other failures
go into the release notes.

## From a result to the project

### You tested

1. Take the report from `app\reports`. It holds the versions of TouchDeck and the simulator, the name of the aircraft
   and its folder, the time and the results. The folder is cut so that your Windows user name is not in it. Open the
   file in a text editor first if you want to be sure.
2. Did you check a control by hand? Find its id in the tables of [A320.md](A320.md) and add your answer next to that id
   in the report: `"seen": true` if the cockpit reacted, `"seen": false` if not. If you do not want to edit the file,
   write the names and your results into the issue instead.
3. Open an [issue](https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/issues) and choose "A control is wrong or
   missing", or "Something does not work" for the connection and the pages. Drag the report file into the text. Add your
   lines from this document.

### You maintain the project

1. Read the report. Do not change `detected`: it shows which aircraft it was, and the tables refuse a report without it.
2. Copy the file to `docs/verification`. Create the folder if it does not exist yet. The file can keep its name.
3. Do not add an automatic check that is newer than a guided one: it takes the "yes" away. It never hides a "no".
4. Run `npm run matrix`. It writes the tables in the document of the aircraft, here [A320.md](A320.md). It refuses
   damaged reports, reports from the mock simulator (`verify-mock-…`) and aircraft that TouchDeck does not know.
5. Look at the controls in the table:

   | In the report                                 | Status in the table     |
   | --------------------------------------------- | ----------------------- |
   | `"seen": true`                                | SIMULATOR VERIFIED      |
   | `"seen": false`, or the result `fail`         | FAILED IN SIMULATOR     |
   | the simulator reported it, but nobody watched | as before, not verified |

6. Commit the report and the changed document together. The automatic checks on GitHub fail when they do not match.

A result counts for the way in which TouchDeck operates the control today. When that changes, the table says so, and the
control needs a new check. More about this: [TESTING.md](TESTING.md#from-a-report-to-the-tables).
