# Aircraft integration

How a program outside MSFS 2024 reads and moves the controls of an aircraft, and what TouchDeck uses of it. For
developers.

**Nothing on this page has run against the real simulator.** It is what the documentation, the makers and other projects
say. What still has to be tried out is under [Not yet checked in the simulator](#not-yet-checked-in-the-simulator).

Statements about the simulator and the aircraft have a mark that links to the source:

| Mark           | Where it comes from                                                             |
| -------------- | ------------------------------------------------------------------------------- |
| D              | Microsoft's documentation of MSFS 2024                                          |
| S              | Staff of Asobo, the developer of the simulator, in the official developer forum |
| P              | iniBuilds, the maker of the aircraft                                            |
| **C**          | **Community knowledge only:** other projects, shared presets, posts by users    |
| our conclusion | No source says it. We derived it from the others                                |

"(MSFS 2020)" means that the source speaks about the older simulator. All sources are listed [at the end](#sources).

## In short

- TouchDeck is a program beside the simulator. It uses SimConnect, the simulator's interface for other programs, and
  installs nothing inside the simulator.
- It uses four kinds of names: `A:`, `L:`, `K:` and `B:`. It does not use `H:` events and calculator code, because a
  program outside cannot send them.
- Reading and writing are two separate entries of a control. What moves a switch is often not what knows its position.
- The aircraft is recognised by the path of its `aircraft.cfg`.
- A value that comes back proves nothing. The simulator may keep a number under a misspelt name and report it
  faithfully.
- **All we know about the A350 comes from version 1**, up to 1.2.8. Version 2 (2.0.0) came out on 18 December 2026, only
  for MSFS 2024 and with a rebuilt cockpit [P3]. We found no list of its variables, so every control of the A350 has to
  be checked again ([question 9](#9-only-for-the-a350-do-the-names-of-version-2-still-fit)).

## What a program outside can do

| Kind                    | What it is                                                                                                                                        | Read     | Move                                     | TouchDeck            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------- | -------------------- |
| `A:` simulator variable | A value of the simulation, with a unit                                                                                                            | yes [D3] | only some; the others give an error [D4] | reads, rarely writes |
| `L:` local variable     | A number that the maker of the aircraft added. One value for the whole simulator [D2]                                                             | yes [D2] | yes; the last writer wins [D2]           | reads and writes     |
| `K:` key event          | A command of the simulator. A name with a period is an event that another program defined [D5], here the aircraft, such as `INIB.TOGGLE_GPU` [C2] | no       | yes, with up to five numbers [D6]        | writes               |
| `B:` input event        | A control in the 3D cockpit. The simulator lists those of the loaded aircraft [D7]                                                                | yes [D8] | yes, with a number [D9]                  | writes, can read     |
| `H:` event              | A message to the program of a cockpit display [D15]                                                                                               | no       | no [D1]                                  | not used             |
| Calculator code         | A line in the simulator's own small language [D15]                                                                                                | no       | no [D1]                                  | not used             |

[CONTROL_MODEL.md](CONTROL_MODEL.md#reading) describes how these names are written in `controls.json`. A user reports
that a plain program reads local variables in MSFS 2024 [C8]. The library that TouchDeck uses sends such a name on as it
is [C9].

### Why no `H:` events and no calculator code

SimConnect has no function for them [D1]. Only code inside the simulator can use them [D15] [D16], so TouchDeck
would need a module there. A request from 2023 to allow calculator code from outside has no answer from staff [C23].

Such a module exists: the one of the MobiFlight project runs calculator code that another program sends to it [C19].
TouchDeck does not use it. It would be one more thing to install and to keep up to date, and no control found so far
needs an `H:` event. Whether it works with these aircraft is
[question 8](#8-can-a-module-inside-the-simulator-send-the-rest).

## Which one to prefer

The evidence for the aircraft comes first: a name that two independent sources agree on is better than any rule. If
there is a choice, take them in this order (our conclusion):

1. **Input event.** It is the control itself, so the aircraft should react as it does to a click. Staff recommended it
   for a button of a Boeing 737 that ignored key events [S3].
2. **Local variable.** It can be read and written directly. But some variables only drive a lamp: in MSFS 2020 a user
   wrote one and got the lamp of the button without its function, while the input event worked [C10].
3. **Key event.** Only for what the simulator runs itself, such as radios, transponder and external power, and for
   events that the aircraft defined itself. Sent from outside, a key event skips the JavaScript and the input events
   with which an aircraft can catch it [S1] (MSFS 2020). In MSFS 2024 the 737 MAX does not react to `AP_ALT_VAR_DEC`
   from outside, because it handles this event in its own code [S2]. In MSFS 2020 the battery events did not move the
   buttons of the A320neo [C11].

For the first four aircraft the sources mostly name local variables. That is why TouchDeck uses these most
([overview](#what-each-aircraft-uses)).

## Input events: from the ending to the number

Presets name input events with an ending, for example `AIRLINER_APU_MASTER_TOGGLE` [C1]. A program outside cannot use
the ending. The simulator lists only the base name [S4] [S5] (both MSFS 2020), and the release notes up to SDK 1.8.2
report no change [D28]. So TouchDeck has to send the base name with the right number. In the simulator's
own templates an ending works out the number and then sets it [D12].

| Ending                                         | Number to send                                                                                 | Source |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------ |
| `_Set`                                         | the number itself                                                                              | [D11]  |
| `_On`, `_Off`                                  | 1, 0. The maker can rename these endings                                                       | [D12]  |
| `_Toggle`                                      | the opposite of the current value: read first, then send                                       | [D12]  |
| `_Inc`, `_Dec`                                 | the current value plus or minus the step (normally 1), within the range                        | [D12]  |
| `_Inc`, `_Dec` of a button without a position  | 1, 0                                                                                           | [D12]  |
| `_Inc`, `_Dec` of an endless knob              | the step itself, with plus or minus. There is no value to read                                 | [D12]  |
| `_Push`, `_Release`                            | 1, 0                                                                                           | [D13]  |
| `_0`, `_1`, `_2` or another name of a position | the place of the position, counted from 0. The maker chooses the name, so `_1` need not mean 1 | [D12]  |
| `_STATE1`, `_TOGGLE_1` and the like            | **no general rule**, see below                                                                 | [C1]   |

The templates that are new in MSFS 2024 count in other ways [D14]:

| Control                                   | Number to send                                                                              | Number to read                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Switch with named positions, button       | the place of the position, counted from 0. A button returns by itself after at least 0.15 s | the same                                            |
| "Numerical" switch with several positions | a fraction: place ÷ (number of positions − 1)                                               | the same                                            |
| Lever or knob with end stops              | a fraction of the way, 0 to 1 or −1 to 1                                                    | **other units**, for example 0 to 100 or 0 to 16384 |

All these are rules of the simulator's own templates. A maker can write code that works differently (our conclusion).
That a number sent from outside does the same as `_Set` is what a user says [C30]; staff answered only that the
behaviour is by design [S5].

**`_STATE1` and `_TOGGLE_1` are names that iniBuilds chose.** The strobe switch shows that the position cannot be
guessed from the name [C1]:

| Aircraft | ON                                  | AUTO                                | OFF                                 |
| -------- | ----------------------------------- | ----------------------------------- | ----------------------------------- |
| A330     | `AIRLINER_STROBE_TOGGLE_0`          | `AIRLINER_STROBE_TOGGLE_1`          | `AIRLINER_STROBE_TOGGLE_2`          |
| A340-300 | `AIRLINER_STROBE_TOGGLE_1`          | `AIRLINER_STROBE_TOGGLE_2`          | `AIRLINER_STROBE_TOGGLE_3`          |
| A350     | `AIRLINER_LIGHTS_EXT_STROBE_STATE3` | `AIRLINER_LIGHTS_EXT_STROBE_STATE2` | `AIRLINER_LIGHTS_EXT_STROBE_STATE1` |

The safe way: put the switch in each position by hand, read the input event and note the number (our conclusion).

## Reading and writing are kept apart

- **The event is often only the trigger.** On the iniBuilds A330 and A340 a program writes 1 to place the chocks and 1
  again to remove them. On the A340 the state is in another variable, `L:INI_CHOCKS_ENABLED` [C3]. In the same way
  `AIRLINER_APU_MASTER_TOGGLE` moves the APU master switch of the A340-300, and `L:INI_APU_MASTER_SWITCH` holds its
  position [C1].
- **Some local variables are triggers too.** They go back by themselves after a moment. iniBuilds marks them in its
  lists for the A340 and the A350 [P1] [P2]. Such a variable cannot show a position. The marks do not always fit: the
  lists mark the TRUE/MAG button like this, but presets for the A350 by two authors use it as a switch that stays [C1].
- **The number to read can differ from the number to send**, as with the levers above [D14].
- **The value of an input event can be old.** It changes only with the event itself and with variables that its author
  chose [D11].
- **Nobody confirms a command.** The simulator sends no answer when it accepts an input event [D9], and one user saw
  that the sender gets no message about the change either [C12].

So TouchDeck reads the position from the variable that holds it. After a command that asks for a position it waits until
that position is reported. If it does not come in time, the tablet says so
([session](ARCHITECTURE.md#session-srccoresessionts)). What is read is the position of the switch, not the state of the
system behind it [C13].

## How the aircraft is recognised

SimConnect gives the path of the loaded aircraft on request [D19] and again when it changes [D20]. The documentation
still speaks of an `.AIR` file; users get the path of an `aircraft.cfg` [C6]. TouchDeck compares it with the rules in
`aircraft.json` ([ADDING_AIRCRAFT.md](ADDING_AIRCRAFT.md)). These parts of the path are known:

| Aircraft  | Part of the path                                                            | How sure                                                                                                                    |
| --------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| A320neo   | `microsoft-a320neo\presets\inibuilds\a20n`                                  | logged by a user in November 2024 [C6]                                                                                      |
| A340-300  | `inibuilds-a340\presets\inibuilds\a340-300_eis2`                            | logged by another project in September 2026 [C5]. The aircraft has six variants [P4]; the paths of the others are not known |
| A350-900  | `a350\presets\inibuilds\a350-900`, also with `_default_cabin_ulr` behind it | only in the test data of another project, not logged [C5]; not known for version 2                                          |
| A350-1000 | `a350\presets\inibuilds\a350-1000`                                          | the same [C5]                                                                                                               |

The path leads to the small file of the chosen variant, not to the complete `aircraft.cfg` [C27]. It arrives in several
forms: complete or starting with `.\LocalState\` [C6], or starting at `SimObjects\` [C7]. For streamed aircraft the file
itself could not be found there [C6] [C7], and the contents of protected packages stay closed to other programs [S10].
So compare only a part of the text, without regard to capital letters and the direction of the slashes (our conclusion).

**Why not the title?** We found no source for the titles of these aircraft. A title belongs to a livery, so it can
change with the paint (our conclusion). The type that the aircraft gives to air traffic control (`ATC TYPE`) is no
better: the A340 and the A380 of iniBuilds both say only `Airbus` [C5].

## What happens when

| Moment                                  | What the simulator does                                                                                                                                           | What TouchDeck does                                                                                                                                               |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Another aircraft is loaded              | The connection stays open (our conclusion). The new path arrives [D20]. The list of input events belongs to the new aircraft [D7]                                 | Refuses commands for the old aircraft and reads everything again, at the latest [about five seconds later](#10-what-if-the-simulator-says-nothing)                |
| Back to the menu                        | Sends flow events such as `BACK_TO_MAIN_MENU` [D21] [D22], since Sim Update 3 [S11]. In an early version a user got neither `Sim` nor `SimStop`, only pause [C17] | Shows no controls after `BACK_TO_MAIN_MENU` and while no aircraft is loaded. Whether that is enough is [still open](#6-which-signal-says-that-the-flight-is-over) |
| Pause                                   | Reports the kind of pause with `Pause_EX1` [D20]                                                                                                                  | A switch that does not move within two seconds brings a message that asks about pause                                                                             |
| Simulator is closed                     | Sends a message [D23], then the connection ends (our conclusion)                                                                                                  | Locks the last page, says that the connection was lost and tries again. After ten seconds it removes the page and asks to start the simulator                     |
| Simulator crashes, or the network fails | Perhaps no message; the connection just ends [C9] [C18]                                                                                                           | The same                                                                                                                                                          |
| Simulator hangs, or the network is dead | Perhaps nothing at all; the connection stays open (our conclusion)                                                                                                | The same, after about 30 seconds without any answer ([is that long enough?](#10-what-if-the-simulator-says-nothing))                                              |

The simulator can reset local variables, and only a module inside is told about it [D18]. That is one more reason to
read everything again after a change (our conclusion).

## Connection

**On the same PC** SimConnect uses a named pipe by default [S12]. The user has nothing to set up.

**From another computer** TouchDeck needs the address: the options `--sim-host` and `--sim-port`
([USER_GUIDE.md](USER_GUIDE.md#options)), or a file `SimConnect.cfg` in the current folder or in the home folder. The
simulator must first be opened by hand: an entry with IPv4, address and port in `SimConnect.xml` [D24].

| Simulator from  | Folder of `SimConnect.xml` [D24]                                        |
| --------------- | ----------------------------------------------------------------------- |
| Microsoft Store | `%LOCALAPPDATA%\Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache\` |
| Steam           | `%APPDATA%\Microsoft Flight Simulator 2024\`                            |

- Which `Scope` another computer needs is not clear. The documentation knows `local` and `global` [D24]; a published
  example for another computer uses `local` [C9].
- The documentation calls these files legacy and warns that they may change or go away [D24].
- No SimConnect page mentions a login [D1]. So an open port gives everyone in the network control of the simulator (our
  conclusion). It is better to run TouchDeck on the PC with the simulator. See
  [SECURITY.md](../SECURITY.md#what-it-trusts).

## Cockpit displays

There is no function that gives a picture of a cockpit display [D1]. A question from November 2026, how to get the
picture of the weather radar out of the simulator, had no answer when we read it [C24]. Others hook into the simulator
[C5] [C22]. TouchDeck does not.

For the MCDU it does what [C21] does for the A330: a click on the display with right Alt held makes the simulator open a
window for it, and Windows gives TouchDeck a picture of that window (`PrintWindow` with the flags 1 and 2, or Windows
Graphics Capture when that picture stays empty). TouchDeck makes the click itself: it presses a letter on the MCDU and
looks where the letter appears in the window of the simulator. When it finds nothing, the user taps the display once in a
picture of the cockpit on the tablet. The window has the title `WASMINSTRUMENT` and the class `AceApp`. Other windows may cover it; while it is minimised
the simulator does not draw it [C21].

Whether the MCDU of the A320neo can be popped out is open. In April 2025 a user reported that the click does nothing
[C27]. In December 2026 a free program came out that shows this MCDU on a tablet together with a tool for popped-out
windows [C28]. Several users had to hold right Alt before the pointer was on the display [C29].

Of the four aircraft only the A340-300 publishes the text of its MCDU. It is in two SimConnect data areas, `A340MCDU`
for the captain and `iniAirbusMCDU_2` for the first officer: 14 rows of 24 characters, with colour and size. The user
has to switch the export on in the tablet (EFB) of the aircraft [C20] [C21]. TouchDeck does not use it yet
([ROADMAP.md](ROADMAP.md#later)).

For the A350 we found nothing, and for the A320neo only a program that loads its own code into the simulator [C22]. In
October 2025 iniBuilds called a remote MCDU for the A340 and the A350 not a priority, and in September 2026 there was no
news [P5].

## Traps

Each point says what can go wrong and what follows for TouchDeck.

### Names and numbers

- **A misspelt local variable gives no error.** In the simulator's own language an unknown name is created with the
  value 0 [D15]. We expect the same through SimConnect: the name reads 0 and may accept and return any number (our
  conclusion). Only a module inside the simulator can ask whether a name exists [D17]. So "sent, and the same number
  came back" is no proof, and [verify mode](TESTING.md#verify-mode-test-against-the-real-aircraft) needs a person who
  looks at the cockpit.
- **The same name can have other numbers.** `INI_STROBE_LIGHT_SWITCH` is 0 for ON on the A320neo [C1] and 0 for OFF on
  the A340-300 [P2]. `INI_AUTOBRAKE_LEVEL` is 1, 2, 3 for LO, MED, MAX on the A320neo and 5, 3, 4 on the A340-300 [C1].
  Never copy `states` from one aircraft to another.
- **"Yes" is not always 1.** Only 0 is surely "no"; "yes" can be 1 or −1 [D3]. Treat everything except 0 as "yes".
- **Other programs write too**, and the last one wins [D2]. An aircraft that sets a variable all the time undoes our
  number (our conclusion). Show what the simulator reports, never what was sent.
- **An aircraft can ignore a correct command** without any error [S2] [C28]. Say that the control did not move.

### Input events

- **They may be missing right after the aircraft loads.** In MSFS 2020 the list was unreliable until the model was
  complete; that was fixed later [S8]. A project for MSFS 2024 still waits and asks again [C14]. Do the same, and only
  then believe that there are none.
- **An aircraft without input events can answer with a general error** instead of an empty list. This is reported for
  one aircraft, and staff only think that it is expected [S9]. The error is not a broken connection.
- **The list can hold a name two or three times** [C15]. Drop the doubles.
- **They want numbers of 8 bytes** [D10] [S7]. With 4 bytes a user got erratic values [C16] (MSFS 2020). Send every
  number as FLOAT64.
- **Some buttons want two numbers**: pressed or not, and the time [D13] [S6]. The mapping format has only one number for
  an input event, so such a button cannot be described yet.

### Key events

- **They carry whole numbers of 32 bits** [D6]. The library refuses a negative number and cuts off a fraction (our
  conclusion from its code). Round first, and convert negative numbers in the bridge.
- **Events with an index differ in the order.** `MASTER_BATTERY_SET` takes the index first, `APU_GENERATOR_SWITCH_SET`
  the value first [D27]. Look up each event and write the numbers in its order
  ([CONTROL_MODEL.md](CONTROL_MODEL.md#writing)).

### Connection and library

- **There are limits:** 1,000 entries in one data definition [D2], 1,000 requests and 1,000 events [D29]. Read many
  variables with one request.
- **The first attempt to connect can fail** when many programs connect at once [S13]. Try again.
- **The library must open the connection as MSFS 2024** (protocol `SunRise`), otherwise it refuses flow events [C9].
- **The library repeats a message when our code throws while handling it**, and later messages never arrive (our
  conclusion from its code). Catch every error in the bridge.

## What each aircraft uses

State of the research in December 2026. The files in `config/aircraft` are what counts.

| Aircraft                                 | Moved mostly through | Also                                                                                                       | Names come from |
| ---------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------- | --------------- |
| A320neo ([A320.md](A320.md))             | `L:`                 | `K:` for radios, transponder, barometer, flight controls, landing gear, thrust, doors and ground equipment | [C1] [C2]       |
| A340-300 ([A340.md](A340.md))            | `L:`                 | `B:` for about one control in four, `K:` for radios, flight controls and landing gear                      | [C1] [C3] [P2]  |
| A350-900, A350-1000 ([A350.md](A350.md)) | `L:`                 | `K:` for flight controls, landing gear and radio frequencies, `B:` and `A:` for single controls            | [C1] [C4] [P1]  |

All of them are read through `L:`, a few standard values through `A:`, and 21 controls of the A340-300 through input
events (`B:`).

- iniBuilds published lists of variables for the A350 [P1] and the A340 [P2]. For the A320neo we found none, so its
  names rest on community sources only. One of them, the A320neo file of YourControls [C2], mixes the names of all
  iniBuilds aircraft: a name that comes only from there may not exist in the A320neo.
- **The names of the A350 come from version 1**, up to 1.2.8. Version 2.0.0 came out on 18 December 2026, only for MSFS
  2024 and with a rebuilt cockpit [P3]. Every control has to be checked again with it:
  [question 9](#9-only-for-the-a350-do-the-names-of-version-2-still-fit).
- Updates change things. One of them corrected the three-position switch of the taxi light in the A350 [P6].

## Not yet checked in the simulator

Nobody has tried these points for TouchDeck. The first ones matter most. Number 9 concerns only the A350, but all of its
controls.

### 1. What does each aircraft report about itself?

Without the right path TouchDeck does not recognise the aircraft. The user then has to choose a layout by hand.

- **Do:** load every aircraft, all six variants of the A340-300 and version 2 of the A350. Note the path, `TITLE`,
  `ATC TYPE` and `ATC MODEL`, and the name and version with which the simulator answers the connection.
- **If the path contains the part in [the table above](#how-the-aircraft-is-recognised):** write path and title as
  `example` into `aircraft.json`.
- **If not:** correct `match` in that file.
- **If the path is of no use:** add a rule for the title.

### 2. What happens with a misspelt local variable?

- **Do:** read a name that cannot exist, for example `L:TOUCHDECK_NO_SUCH_NAME`. Write 1 to it and read it again. Load
  another aircraft and read it once more.
- **If an error comes back:** the bridge can report wrong names by itself, and verify mode can fail them without asking
  anybody.
- **If it takes the number and returns it** (expected): nothing changes. Only a person at the cockpit can confirm a
  control.
- **If the number survives the change of aircraft:** the first values after loading can belong to the aircraft before.
  TouchDeck then has to wait until the new aircraft has set its variables.

### 3. What is in the list of input events?

- **Do:** save the complete list with the parameters for each aircraft. Look for names with an ending, such as
  `AIRLINER_APU_MASTER_TOGGLE`. Compare the identification number of 20 names, one of them close to 63 characters long,
  with the number calculated from the name (CRC-64 over the lower-case name; our conclusion from five published pairs).
- **If only base names are listed** (expected): each control that uses an input event needs the base name and a number.
- **If names with endings are listed:** they can be sent as they are.
- **If the calculated numbers agree:** a control can be sent even before the list has arrived. **If not:** TouchDeck
  must always wait for the list.
- **If the list has exactly 1,000 entries:** it may be cut off; one project saw exactly 1,000 on the A380 [C5]. A
  missing name then proves nothing.

### 4. Which number belongs to which position?

- **Do:** put each switch whose presets end in `_STATE1`, `_TOGGLE_1` and so on in every position by hand, and read its
  input event each time. Then send each number with the base name and look at the system behind the switch, not only at
  the switch. Do the same with the ending, through the MobiFlight module; on the Cessna CJ4 a user
  got different effects from the two ways [C26].
- **If switch and system follow:** write the numbers into `write` and `states`.
- **If only the switch moves, or nothing:** use the local variable instead.
- **If there is no variable either:** leave out `write`. The tablet then does not offer to move the control.

### 5. Do key events move the switches of the aircraft?

- **Do:** send `BATTERY1_SET` to the A320neo and watch the button in the cockpit.
- **If the button moves:** key events are a second way for controls without a known variable.
- **If it does not** (expected): keep them for functions that the simulator runs itself.

### 6. Which signal says that the flight is over?

- **Do:** record the flow events, `SimStop`, `Sim`, `Pause_EX1` and the camera state while you leave a flight, restart
  it and load another one.
- **If `BACK_TO_MAIN_MENU` arrives:** nothing to do. TouchDeck already removes the controls then.
- **If not:** look for another signal. Users see the camera state 32 in the menu, but also for a moment after a pause
  [C29], and the documentation calls it "Focus Location", not a menu [D30]. So TouchDeck would have to wait before it
  believes it.

### 7. Which numbers do autobrake and thrust levers use?

The documentation is not clear on whether autobrake 0 means off or RTO [D26]. For `THROTTLE_AXIS_SET_EX1` the
documentation gives 0 to 16983 [D25], and a user measured −16384 to 16384 [C25] (MSFS 2020).

- **Do:** read the autobrake variable, for example `L:INI_AUTOBRAKE_LEVEL`, with autobrake off and in every level, on
  each aircraft. With the engines off, send the thrust lever event with the ends of both ranges and watch the levers.
- **If the numbers agree with `controls.json`:** nothing changes.
- **If not:** correct `states`, or the `scale` of the thrust levers.

### 8. Can a module inside the simulator send the rest?

- **Do:** install the current MobiFlight module. Through it send an `H:` event and an input event with an ending, on
  each aircraft. Separately, send an input event with two numbers directly from outside.
- **If the module works:** an optional module becomes a real choice for controls that are missing today
  ([ROADMAP.md](ROADMAP.md#later)).
- **If not:** TouchDeck would need a module of its own. Until then these controls stay unavailable.
- **If two numbers arrive correctly:** allow several numbers for `B:` in the mapping format, as for `K:`. **If not:**
  buttons that want two numbers stay out.

### 9. Only for the A350: do the names of version 2 still fit?

- **Do:** load version 2, look up its switches in the simulator's developer mode as described in
  [ADDING_AIRCRAFT.md](ADDING_AIRCRAFT.md), and compare the names with the `controls.json` of the A350. So far only
  three names are reported for version 2 [C5]. Then run the guided check of
  [verify mode](TESTING.md#verify-mode-test-against-the-real-aircraft), and check by hand what it leaves out.
- **If the cockpit reacts:** commit the reports as described in [TESTING.md](TESTING.md#from-a-report-to-the-tables),
  and name the version in [A350.md](A350.md).
- **If some are missing or do nothing:** correct them, or leave them out. If many are missing, version 2 needs files of
  its own.

### 10. What if the simulator says nothing?

TouchDeck relies on the simulator to announce every change of aircraft. It also asks every five seconds which aircraft
is loaded. So without the announcement a command could still reach the new aircraft for up to about five seconds. After
about 30 seconds without any answer TouchDeck connects again.

- **Do:** change the aircraft several times, in the menu and during a flight. Note whether `AircraftLoaded` arrives each
  time. Measure the longest time without any answer while a flight loads.
- **If every change is announced:** nothing to do.
- **If not:** TouchDeck has to ask more often, or ask before it sends a command.
- **If the simulator can be silent for 30 seconds:** raise `silence` in `src/bridge/simconnect.ts`.

## Sources

Read up to 23 December 2026. Names and numbers are facts; no text or code was copied from these sources
([LICENSE_DECISION.md](LICENSE_DECISION.md)).

### D: documentation of MSFS 2024

| Mark  | Page                                                 | What it supports                                                                           |
| ----- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [D1]  | SimConnect API reference                             | The complete list of functions: none for `H:` events, calculator code, pictures or a login |
| [D2]  | SimConnect_AddToDataDefinition                       | Local variables: read and write, one value for all, the last writer wins, 1,000 entries    |
| [D3]  | SimConnect_RequestDataOnSimObject                    | Reading simulator variables with a unit; "yes" is not always 1                             |
| [D4]  | SimConnect_SetDataOnSimObject                        | Writing simulator variables; those that cannot be set give an error                        |
| [D5]  | SimConnect_MapClientEventToSimEvent                  | Names of key events; a name with a period is a custom event                                |
| [D6]  | SimConnect_TransmitClientEvent_EX1                   | Key events carry up to five whole numbers of 32 bits                                       |
| [D7]  | SimConnect_EnumerateInputEvents                      | The list of input events of the loaded aircraft, with identification numbers               |
| [D8]  | SimConnect_GetInputEvent                             | Reading an input event                                                                     |
| [D9]  | SimConnect_SetInputEvent                             | Setting an input event; no answer when it is accepted                                      |
| [D10] | SimConnect_EnumerateInputEventParams                 | The parameters of an input event and their size                                            |
| [D11] | Input event XML properties                           | `_Set`, and when the stored value of an input event changes                                |
| [D12] | Template explorer, Asobo, generic inputs             | The numbers behind `_On`, `_Off`, `_Toggle`, `_Inc`, `_Dec` and the names of positions     |
| [D13] | Template explorer, Asobo, input templates            | `_Push`, `_Release`, and buttons that want two numbers                                     |
| [D14] | Template explorer, Asobo_EX1, input event parameters | How the new templates of MSFS 2024 count                                                   |
| [D15] | Reverse Polish notation                              | Calculator code, `H:` events, unknown local variables are created with 0                   |
| [D16] | fsEventsHEventCall                                   | A module inside the simulator can send `H:` events                                         |
| [D17] | fsVarsGetLVarId                                      | Only a module can ask whether a local variable exists                                      |
| [D18] | Vars API                                             | The simulator can reset local variables and tells only modules                             |
| [D19] | SimConnect_RequestSystemState                        | The path of the loaded aircraft on request                                                 |
| [D20] | SimConnect_SubscribeToSystemEvent                    | `AircraftLoaded`, `Pause_EX1`, `Sim`, `SimStop`                                            |
| [D21] | SimConnect_SubscribeToFlowEvent                      | Flow events exist                                                                          |
| [D22] | SIMCONNECT_FLOW_EVENT                                | The names of the flow events                                                               |
| [D23] | SIMCONNECT_RECV_ID                                   | The message when the simulator is closed                                                   |
| [D24] | SimConnect XML definition                            | Network entry, `Scope`, folders, "legacy"                                                  |
| [D25] | Aircraft engine events                               | The range of `THROTTLE_AXIS_SET_EX1`                                                       |
| [D26] | Aircraft autopilot and flight assistance events      | Autobrake: the meaning of 0 is not clear                                                   |
| [D27] | Aircraft electrical events                           | The order of value and index differs                                                       |
| [D28] | SDK release notes                                    | No change for the endings of input events up to 1.8.2                                      |
| [D29] | SIMCONNECT_EXCEPTION                                 | The limits of requests and events                                                          |
| [D30] | Camera variables                                     | Camera state 32 is called "Focus Location"                                                 |

### S: staff in the developer forum

| Mark  | Topic and post           | What it supports                                                                     |
| ----- | ------------------------ | ------------------------------------------------------------------------------------ |
| [S1]  | 8320, post 6 (MSFS 2020) | Key events from outside skip JavaScript and input events of the aircraft             |
| [S2]  | 16608, post 2            | The 737 MAX ignores `AP_ALT_VAR_DEC` from outside                                    |
| [S3]  | 17464, post 2            | An input event is recommended for a button that ignored key events                   |
| [S4]  | 8501, post 5 (MSFS 2020) | Only base names are listed                                                           |
| [S5]  | 6598, post 2 (MSFS 2020) | The endings are left out on purpose in the first version                             |
| [S6]  | 13472, post 4            | Several numbers in one input event; timed buttons                                    |
| [S7]  | 14453, post 2            | Input events use numbers of 8 bytes                                                  |
| [S8]  | 6572, post 5 (MSFS 2020) | The list was not reliable during loading                                             |
| [S9]  | 18279                    | One aircraft without input events gave a general error; staff think that is expected |
| [S10] | 11229, post 7            | The contents of protected packages stay closed                                       |
| [S11] | 14114, post 2            | Flow events came with Sim Update 3                                                   |
| [S12] | 18221, post 11           | A named pipe is the default                                                          |
| [S13] | 8727, post 22            | The first connection can fail when many programs connect                             |

### P: iniBuilds

| Mark | Page                              | What it supports                                                 |
| ---- | --------------------------------- | ---------------------------------------------------------------- |
| [P1] | List of variables, A350           | Names, numbers and triggers of version 1                         |
| [P2] | List of variables, A340           | Names, numbers and triggers                                      |
| [P3] | A350 version 2, announcement      | Release on 18 December 2026, only for MSFS 2024, rebuilt cockpit |
| [P4] | A340: how to change the variant   | The six variants                                                 |
| [P5] | Question about a remote MCDU      | It is not a priority                                             |
| [P6] | A350 version 1.1.0, release notes | The switch of the taxi light was corrected                       |

### C: community

| Mark  | Project or post                                 | What it supports                                                                                            |
| ----- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| [C1]  | HubHop, shared presets                          | Names and numbers of the iniBuilds aircraft, endings of input events                                        |
| [C2]  | YourControls                                    | Its A320neo file, which mixes names of all iniBuilds aircraft; `INIB.TOGGLE_GPU`, `INIB.TOGGLE_CHOCKS`      |
| [C3]  | Any2GSX plugins                                 | Chocks: trigger and state are two variables; names of the A340                                              |
| [C4]  | AirManager panels for the A350                  | Names of the A350                                                                                           |
| [C5]  | taxi-cam                                        | Paths, `ATC TYPE`, 1,000 entries on the A380, three names of the A350 version 2, hooking into the simulator |
| [C6]  | Developer forum 11094, posts 1 and 2            | The path of the A320neo; two forms of the path; the file is not there                                       |
| [C7]  | Developer forum 9041, post 8                    | The third form of the path; the file is not there                                                           |
| [C8]  | User forum 715324, post 11                      | A plain program reads local variables in MSFS 2024                                                          |
| [C9]  | node-simconnect, the library                    | Local variables, the protocol `SunRise`, a crash without a message, a network example                       |
| [C10] | User forum 528060, post 10 (MSFS 2020)          | A variable that only drives the lamp                                                                        |
| [C11] | Developer forum 8483, post 1 (MSFS 2020)        | Battery events did not move the buttons of the A320neo                                                      |
| [C12] | Developer forum 6598, post 6                    | The sender gets no message about its own change                                                             |
| [C13] | Developer forum 14453, post 6                   | The value is the position, not the state of the system                                                      |
| [C14] | CFIT, a library                                 | It waits and asks again for the list                                                                        |
| [C15] | Developer forum 12613, post 1                   | Doubles in the list                                                                                         |
| [C16] | Developer forum 8501, post 7 (MSFS 2020)        | Erratic values with numbers of 4 bytes                                                                      |
| [C17] | Developer forum 11572, post 1                   | In the menu of an early version only pause was reported                                                     |
| [C18] | Developer forum 12412, post 2                   | What a program sees after a crash                                                                           |
| [C19] | MobiFlight WASM module                          | A module that runs calculator code for programs outside                                                     |
| [C20] | MobiFlight Connector, script for the A340       | The text areas of the MCDU                                                                                  |
| [C21] | Ape42-MCDUBridge                                | MCDU text of the A340, capturing windows                                                                    |
| [C22] | INIACARS                                        | The MCDU of the A320neo only with code loaded into the simulator                                            |
| [C23] | Developer forum 5418                            | A request for calculator code from outside, without an answer from staff                                    |
| [C24] | Developer forum 18730                           | A question about exporting the picture of the weather radar, without an answer                              |
| [C25] | Developer forum 6149, posts 3 and 4 (MSFS 2020) | Another range for the thrust levers                                                                         |
| [C26] | Developer forum 11564, post 1                   | On the Cessna CJ4 `SetInputEvent` switched the battery on; calculator code only moved the switch            |
| [C27] | iniBuilds forum 28632                           | The displays of the A320neo do not pop out (April 2025)                                                     |
| [C28] | SugarMCDU                                       | The MCDU of the A320neo on a tablet, with a tool for popped-out windows                                     |
| [C29] | User forum 674946                               | Popping out works when right Alt is held first                                                              |
| [C27] | Developer forum 15386, post 1                   | The path leads to the small file of the variant                                                             |
| [C28] | Developer forum 8501, post 11                   | Some aircraft list input events but ignore them                                                             |
| [C29] | Developer forum 16689, post 3                   | Camera state 32 in the menu and after a pause                                                               |
| [C30] | Developer forum 6598, post 1 (MSFS 2020)        | A number from outside works like `_Set`                                                                     |

[D1]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/simconnect-api-reference/
[D2]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/events-and-data/simconnect_addtodatadefinition/
[D3]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/events-and-data/simconnect_requestdataonsimobject/
[D4]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/events-and-data/simconnect_setdataonsimobject/
[D5]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/events-and-data/simconnect_mapclienteventtosimevent/
[D6]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/events-and-data/simconnect_transmitclientevent_ex1/
[D7]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/inputevents/simconnect_enumerateinputevents/
[D8]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/inputevents/simconnect_getinputevent/
[D9]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/inputevents/simconnect_setinputevent/
[D10]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/inputevents/simconnect_enumerateinputeventparams/
[D11]: https://docs.flightsimulator.com/msfs2024/retail/content-configuration/models/modelbehaviors/input-event-xml-properties/
[D12]: https://docs.flightsimulator.com/msfs2024/retail/content-configuration/models/modelbehaviors/templateexplorer/asobo/inputs/generic/
[D13]: https://docs.flightsimulator.com/msfs2024/retail/content-configuration/models/modelbehaviors/templateexplorer/asobo/inputs/templates/
[D14]: https://docs.flightsimulator.com/msfs2024/retail/content-configuration/models/modelbehaviors/templateexplorer/asobo_ex1/generic/interior/templates/parametersfn/inputevent_parametersfn/
[D15]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/reverse-polish-notation/
[D16]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/wasm/event-api/fseventsheventcall/
[D17]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/wasm/vars-api/fsvarsgetlvarid/
[D18]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/wasm/vars-api/vars-api/
[D19]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/general/simconnect_requestsystemstate/
[D20]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/general/simconnect_subscribetosystemevent/
[D21]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/events-and-data/simconnect_subscribetoflowevent/
[D22]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/structures-and-enumerations/simconnect_flow_event/
[D23]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/structures-and-enumerations/simconnect_recv_id/
[D24]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/simconnect-xml-definition/
[D25]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/key-events/aircraft-engine-events/
[D26]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/key-events/aircraft-autopilot-and-flight-assistance-events/
[D27]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/key-events/aircraft-electrical-events/
[D28]: https://docs.flightsimulator.com/msfs2024/retail/introduction/sdk-release-notes/
[D29]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simconnect/api-reference/structures-and-enumerations/simconnect_exception/
[D30]: https://docs.flightsimulator.com/msfs2024/retail/programming-apis/simvars/camera-variables/
[S1]: https://devsupport.flightsimulator.com/t/8320/6
[S2]: https://devsupport.flightsimulator.com/t/16608/2
[S3]: https://devsupport.flightsimulator.com/t/17464/2
[S4]: https://devsupport.flightsimulator.com/t/8501/5
[S5]: https://devsupport.flightsimulator.com/t/6598/2
[S6]: https://devsupport.flightsimulator.com/t/13472/4
[S7]: https://devsupport.flightsimulator.com/t/14453/2
[S8]: https://devsupport.flightsimulator.com/t/6572/5
[S9]: https://devsupport.flightsimulator.com/t/18279
[S10]: https://devsupport.flightsimulator.com/t/11229/7
[S11]: https://devsupport.flightsimulator.com/t/14114/2
[S12]: https://devsupport.flightsimulator.com/t/18221/11
[S13]: https://devsupport.flightsimulator.com/t/8727/22
[P1]: https://forum.inibuilds.com/topic/25015-key-lvars-list-a350/
[P2]: https://forum.inibuilds.com/topic/32161-key-lvars-list-a340/
[P3]: https://forum.inibuilds.com/topic/43293-inibuilds-a350-airliner-v2-for-microsoft-flight-simulator-2024-available-now-whats-next/
[P4]: https://forum.inibuilds.com/topic/32149-how-to-swap-variants-via-the-aircraft-selection-menu-eis1-eis2-pax-preighter-vip/
[P5]: https://forum.inibuilds.com/topic/34090-remote-mcdu-for-ipad-via-browser-for-a340-a350-like-the-fenix-airbus-versions-have/
[P6]: https://forum.inibuilds.com/topic/30792-inibuilds-a350-airliner-for-microsoft-flight-simulator-2024-2020-v110-released/
[C1]: https://hubhop.mobiflight.com/presets/
[C2]: https://github.com/Sequal32/yourcontrols/blob/4e32af561a82f1f998fbe4b0b0db0efe2642cdf2/definitions/FS2024/aircraft/Microsoft%20%26%20iniBuilds%20-%20Airbus%20A320neo.yaml
[C3]: https://github.com/Fragtality/Any2GSX-Plugins/tree/a03c2bf5f709bb04c415408ebf3856cff69b4215/dist/plugins
[C4]: https://github.com/Markolonier/AirManager-iniBuilds-A359-A35K
[C5]: https://github.com/rthoms334/taxi-cam/tree/8d965331590cfeb92544a74246decd437bc17c54
[C6]: https://devsupport.flightsimulator.com/t/11094/1
[C7]: https://devsupport.flightsimulator.com/t/9041/8
[C8]: https://forums.flightsimulator.com/t/715324/11
[C9]: https://github.com/EvenAR/node-simconnect
[C10]: https://forums.flightsimulator.com/t/528060/10
[C11]: https://devsupport.flightsimulator.com/t/8483/1
[C12]: https://devsupport.flightsimulator.com/t/6598/6
[C13]: https://devsupport.flightsimulator.com/t/14453/6
[C14]: https://github.com/Fragtality/CFIT/blob/702c22acded61241dae27085dd692f34fad91313/SimConnectLib/InputEvents/InputEventManager.cs#L180-L245
[C15]: https://devsupport.flightsimulator.com/t/12613/1
[C16]: https://devsupport.flightsimulator.com/t/8501/7
[C17]: https://devsupport.flightsimulator.com/t/11572/1
[C18]: https://devsupport.flightsimulator.com/t/12412/2
[C19]: https://github.com/MobiFlight/MobiFlight-WASM-Module
[C20]: https://raw.githubusercontent.com/MobiFlight/MobiFlight-Connector/300c1c4434a3adee62b7823109fb4bbe41cfd708/src/MobiFlightConnector/Scripts/Winwing/ini_a340_winwing_cdu.py
[C21]: https://github.com/a-peter/Ape42-MCDUBridge
[C22]: https://flightsim.to/addon/115225/iniacars-ini-a320n-a321lr-a330-xl-acars-cpdlc-mcdu-screen-export
[C23]: https://devsupport.flightsimulator.com/t/5418
[C24]: https://devsupport.flightsimulator.com/t/18730
[C25]: https://devsupport.flightsimulator.com/t/6149/3
[C26]: https://devsupport.flightsimulator.com/t/11564/1
[C27]: https://forum.inibuilds.com/topic/28632-pfd-and-nd-display-pop-out/
[C28]: https://flightsim.to/addon/121164/sugarmcdu-touch-mcdu-for-inibuilds-a320neo-a321lr-a330-a340
[C29]: https://forums.flightsimulator.com/t/inibuilds-a330-series-screens-dont-pop-out/674946
[C27]: https://devsupport.flightsimulator.com/t/15386/1
[C28]: https://devsupport.flightsimulator.com/t/8501/11
[C29]: https://devsupport.flightsimulator.com/t/16689/3
[C30]: https://devsupport.flightsimulator.com/t/6598/1
