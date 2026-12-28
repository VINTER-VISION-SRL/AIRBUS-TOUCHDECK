# TouchDeck user guide

TouchDeck puts the cockpit controls of an Airbus on a tablet. Touch a switch on the tablet and it moves in Microsoft
Flight Simulator 2024. Move it in the cockpit and the tablet follows.

You need a Windows PC with Microsoft Flight Simulator 2024 and a tablet with an up-to-date browser. Both must be in the
same home network. Nothing is installed on the tablet. TouchDeck has no account and sends nothing to the internet.

Nobody has used TouchDeck with the real simulator or with a real tablet yet. It was tested only with a simulated
aircraft of its own, and the Windows package was started only on test machines without the simulator. Some controls may
do nothing or move the wrong thing. Try them on the ground first and watch the cockpit, not the tablet.

## Start

1. There is no release yet, so the program comes from the automated build. Sign in to GitHub on the PC, otherwise there
   is no download. Then open this list of successful builds:
   https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/actions/workflows/ci.yml?query=branch%3Amain+is%3Asuccess
2. Choose the first line of the list, which is the newest. Scroll down to "Artifacts" and download the file whose name
   ends in `windows-x64.zip`. GitHub deletes these files after some time. If the file is gone, ask for a new one in an
   issue: https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/issues
3. Right-click the zip file, choose "Extract All" and a folder of your choice. TouchDeck does not run inside the zip
   file.
4. Open the folder `TouchDeck` in there and double-click `TouchDeck.cmd`. Windows may show it without `.cmd`. The
   simulator may already be running, or you can start it later. There is nothing to set in the simulator.
5. A page with a QR code opens on the PC. Scan it with the tablet's camera and open the link.
6. Load a flight with the A320neo. When the top bar on the tablet shows A320neo and READY, the panel works.

The first time, Windows or your browser may ask some of these questions:

- The browser says that the file is not often downloaded: choose to keep it.
- "Open File - Security Warning": choose "Run".
- "Windows protected your PC": choose "More info", then "Run anyway". TouchDeck is not signed.
- A question of the firewall about Node.js JavaScript Runtime, the program that runs TouchDeck: allow it. If you can
  choose the networks, allow private ones only. Without this the tablet cannot reach the PC.

If Windows blocks `TouchDeck.cmd` and offers no way to go on, delete the extracted folder. Right-click the zip file,
choose "Properties", tick "Unblock" and press OK. Then extract it again. Only do this with a zip file from the address
in step 1.

If TouchDeck cannot start, its window stays open and shows the reason. To stop TouchDeck, close its window.

A new version is a new folder. Close TouchDeck, extract the new zip file and delete the old folder.

## Set up the tablet

- Hold the tablet in landscape.
- For full screen, add TouchDeck to the home screen and open it from there. iPad: in Safari tap Share, then "Add to Home
  Screen". Android: in Chrome open the menu, then "Add to Home screen". On Android it depends on the browser whether the
  address bar really disappears.
- Turn off the automatic screen lock while you fly. iPad: Settings, Display & Brightness, Auto-Lock, Never. Android:
  Settings, Display, Screen timeout. If the tablet does sleep, TouchDeck reconnects by itself when you wake it.
- An iPad needs iPadOS 16.2 or newer, an Android tablet Chrome 111 or newer.
- Several tablets can be connected at the same time. They all show the same aircraft.

## Use the controls

The left edge has one button for each part of the cockpit. The tabs at the top are the pages of that part. Swipe left or
right to go to the next page. TouchDeck remembers the last page.

- Switches and buttons: tap. If the names of the positions stand beside a switch or around a knob, you can also tap the
  name.
- Knobs with + and −: drag up or down to turn, or tap + or − for one step. Hold + or − to go on turning. The knobs of
  the FCU also have PUSH and PULL.
- Levers: drag the handle and let go, or tap the position.
- Some buttons work only as long as your finger stays on them, as in the cockpit, for example the fire tests.
- Controls with a red frame are under a guard. The first tap opens the guard, the next one operates the control. The
  guard closes about 4 seconds after your last touch.
- While a page still moves after a swipe, a touch only stops it.
- NIGHT in the top bar makes the panel darker. The name of the aircraft beside it opens the details.

The tablet shows what the simulator reports, not what you tapped. If the aircraft does not follow, the control stays
where it was and a message says so. Tap a message to remove it. These words stand below a control or in its window:

- NO FEEDBACK: TouchDeck can operate the control, but cannot tell whether it worked. Look at the cockpit.
- NO DATA or dashes: the simulator has not reported a value, or one that TouchDeck does not know.
- NO LIGHT: no light of this button is on.
- UNSUPPORTED: nobody knows yet how TouchDeck can operate this control.

What is on which page, what does not work and what to check first:
https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/blob/main/docs/A320.md

## See the screens of the MCDU

Open the MCDU page. TouchDeck then brings the real screens to your tablet by itself. It needs three things: TouchDeck
runs on the PC with the simulator, a flight is loaded, and the MCDU is switched on.

To find the screen, TouchDeck types a letter on the MCDU and takes it back. Then it clicks on the screen in the cockpit
with the right Alt key, and puts the new window behind the simulator. Do not touch the mouse of the PC in these seconds.
All tablets and phones show the same screens.

- Swipe over the screen to scroll, as with the arrow keys of the MCDU.
- On a phone, or on a tablet that stands upright, the button at the top brings the other MCDU.
- If TouchDeck does not find the screen, tap the small picture of the cockpit, and then the screen in it.
- If you see the wrong window, tap the screen and choose another one.
- If the screen is dark, turn it up with BRT. Other windows may cover the window on the PC, but do not minimise it.
- If the simulator runs as administrator, start TouchDeck as administrator, too.

Nobody has tried this in the real simulator yet. Please
[tell us how it goes](https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/issues).

## Fly with the guide

Never flown an airliner before? The section GUIDE leads you through a whole flight with the A320neo, one step at a time,
from the dark cockpit until the aircraft is switched off again. The Fenix A320 has the same guide, but you tick more
steps by hand there: TouchDeck cannot read all of its switches yet. The other aircraft have no guide yet.

1. Open GUIDE. The card shows what to do now, the position to look for, and why.
2. Move the switch on the card, or in the cockpit. **Show me where** opens its panel and marks the switch there.
3. For a step that TouchDeck cannot do, the card says how. Do it in the simulator, and then tap **Done**.
4. When the steps are done, tap **Next**. You can also go on while steps are still open.

The guide never moves a switch by itself. The list shows who says that a step is done:

| Tick             | Meaning                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------ |
| Full, green      | The simulator reports the right position. The step opens again if the switch is moved back |
| Outline, by hand | You tapped **Done**                                                                        |
| Dashed, skipped  | You tapped **Skip**. Nobody has confirmed this step                                        |

A finished phase keeps its ticks, because later phases move the same switches again. To repeat it, tap **Do this phase
again**. The tablet remembers where you are, also after a reload. **Start over** clears all ticks for a new flight.

Nobody has checked these switches in the real simulator yet. If you are sure that a switch is right and no tick comes,
tap **Skip** and go on. Please [tell us which one it was](https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/issues).

The steps follow the order of the A320neo checklist by Cédric Barthez
([youtube.com/@cedBarthez](https://www.youtube.com/@cedBarthez)). The sentences are our own, and so are any mistakes. Use
the guide for the simulator only, never for a real aircraft.

## Aircraft

TouchDeck is made for the A320neo that comes with Microsoft Flight Simulator 2024. It recognises the aircraft by itself.
It also has a first mapping for the Fenix A320, not confirmed in the real simulator. The text of its MCDU comes from the Fenix itself, so no window has to be opened for it. MobiFlight uses port 8320 too: if it runs on the same PC, start TouchDeck with another port (`TouchDeck.cmd --port 8325`).

If it does not recognise an aircraft, it says so and keeps all controls locked. You can then choose a layout by hand.
Only do that when the loaded aircraft really is that type: the commands of another type can move the wrong things. To go
back, tap the name of the aircraft, then "Stop using this layout".

TouchDeck also has panels for the A340-300, A350-900 and A350-1000 by iniBuilds. They are unfinished and untested, and
nobody is working on them now. The A350 panels were made for version 1 of that aircraft. Version 2 came out on 18
December 2026 with a rebuilt cockpit. With it any control may do nothing or move the wrong thing.

## If something does not work

"MSFS is not connected": start Microsoft Flight Simulator 2024 on the same PC. TouchDeck keeps trying by itself.

"Connected. Load a flight to begin.": the simulator is found, but you are still in its menu.

"The A320neo does not report its switches yet": start the flight and wait until you sit in the cockpit. If you are
already there, load the flight again.

"SimConnect.cfg in your user folder has no usable Address and Port": this file tells programs where the simulator runs.
Another add-on may have put it there. Correct the file or delete it. TouchDeck looks for it in your user folder and in
the folder from which it was started.

"No connection to TouchDeck on the PC", or the tablet cannot open the page at all:

1. Check that TouchDeck is running, and that tablet and PC are on the same network, not on a guest network.
2. Type the address shown in the TouchDeck window into the tablet's browser, including the number after the colon.
3. In Windows, open "Allow an app through Windows Firewall", choose "Change settings" and tick "Private" for Node.js
   JavaScript Runtime. If it is not in the list, choose "Allow another app" and then `node.exe` in the folder `app`.
4. Check that Windows treats your network as private: Settings, Network & internet, your connection, "Private network".

"TouchDeck on the PC has another version than this page": tap "Reload".

"… did not move. Is the simulator paused?": the simulator did not report the new position within two seconds. End the
pause. If it was not paused, this control may not work in your version of the aircraft.

The tablet shows a new position, but the cockpit has not moved: TouchDeck probably uses a wrong name for this control.
Please tell us, see the end of this section.

TouchDeck stands still after a click into its window: press Esc. Some versions of Windows hold a program while text in
its window is selected.

"The port is already in use": TouchDeck is already running, or another program uses port 8320. Close the other window,
or start TouchDeck with another port as described below.

To report a problem, tap the name of the aircraft in the top bar, then "Copy details". The text holds what we need. Read
it before you post it: it can hold addresses of devices in your home network and your Windows user name. Then open an
issue at https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/issues

## Try it without the simulator

Open the TouchDeck folder, click the address bar, type `cmd` and press Enter. A black window opens, the command prompt.
Type `TouchDeck.cmd --mock` there and press Enter. TouchDeck now brings its own simulated A320neo, and the tablet shows
a permanent "MOCK SIMULATOR" banner.

The simulated aircraft has switches, keys and lights, but no systems behind them. The batteries power nothing, no engine
starts, the aircraft does not fly, and no warning comes on. A key that has only a light goes on with one press and off
with the next. A few keys do nothing, for example master warning, because there is no warning to switch off.

## Options

Add options after the program name, in the command prompt as above, for example `TouchDeck.cmd --port 9000`.

    --port <number>        port for the tablets (default 8320)
    --mock [aircraft]      use the simulated aircraft
    --sim-host <address>   the simulator runs on another PC
    --sim-port <number>    SimConnect port of that PC
    --verify               check the controls in the simulator and write a report
    --debug                write more details to the window
    --no-open              do not open the page with the QR code
    --version, --help

`--sim-host` and `--sim-port` must be given together. The simulator on the other PC must also allow the connection. That
is set in its file SimConnect.xml.

To use the same options every time, write them into a text file named `touchdeck.json` in the folder `app` inside the
TouchDeck folder, not beside `TouchDeck.cmd`. Leave out the dashes, and write `true` for an option without a value:

    { "port": 9000, "no-open": true }

What you type after `TouchDeck.cmd` wins over the file. If you use Notepad, choose "All files" when you save, or the
file becomes `touchdeck.json.txt`. Copy the file when you change to a new version.

## Check the controls in the simulator

This is the best way to help. TouchDeck operates the controls of the loaded aircraft one after another and writes a
report. This is how wrong names are found. A guide for your first check, with everything to look at, is here:
https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/blob/main/docs/QA.md

1. Load a flight with the A320neo. Park it, set the parking brake, switch the engines off, and switch external power or
   the APU on. Do not use a flight that you want to keep. The check does not start while the simulator reports that the
   aircraft is in the air, and it stops when the aircraft leaves the ground.
2. Close TouchDeck if it is running. No tablet can connect during a check.
3. Open the TouchDeck folder, click the address bar, type `cmd` and press Enter. Then run `TouchDeck.cmd --verify`.
4. Type 1 or 2:
   - 1, automatic check: moves every switch that TouchDeck can put back, and puts it back. Nobody has to watch, but the
     check cannot tell whether the cockpit really moved.
   - 2, guided check: also tries buttons and knobs once. Sit in the cockpit: after each control TouchDeck asks whether
     you saw it react. Only your "yes" proves that a control works.
5. Type the number of a part of the cockpit, or just press Enter to check everything.

The check never moves risky controls: fire, evacuation, engine masters and thrust levers, landing gear, parking brake,
chocks, pushback, emergency power, oxygen masks and everything under a guard. At the end TouchDeck lists them and
explains how to check them by hand. It also names every control that it could not put back, so that you can move it by
hand.

Press Ctrl+C to stop. A control that is being moved is put back first. If Windows then asks "Terminate batch job
(Y/N)?", type Y.

The report is saved in `app\reports`, and TouchDeck shows the full path. It holds the name and the folder of the
aircraft and what happened to each control. The part of the folder that can contain your Windows user name is left out.
Attach the report to an issue at https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/issues

## Safety and privacy

TouchDeck is for flight simulation only. Never use it for real aviation.

Everyone on your home network can open TouchDeck and move your switches. Do not use it on public networks. It collects
nothing and has no connection to the internet.

TouchDeck is an independent open-source project. It is not affiliated with or endorsed by Airbus, Microsoft, Asobo
Studio or iniBuilds.

## Licences

TouchDeck is under the Apache License 2.0, see `LICENSE.txt`. The folder also holds Node.js and small packages by other
authors; their licences are in the folder `licences`. One of them, node-simconnect, is under the GNU Lesser General
Public License, version 3 or later. You may replace it with another version in `app\node_modules\node-simconnect`. Its
source code is at https://github.com/EvenAR/node-simconnect
