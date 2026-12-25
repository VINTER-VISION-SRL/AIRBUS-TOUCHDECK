# TouchDeck user guide

TouchDeck puts Airbus cockpit controls on a tablet. Touch a switch on the tablet and it moves in Microsoft Flight
Simulator 2024. Move it in the cockpit and the tablet follows.

You need a Windows PC with Microsoft Flight Simulator 2024, a tablet or any device with a modern browser, and both on
the same home network. Nothing is installed on the tablet. TouchDeck has no account and sends nothing to the internet.

Nobody has tried this version with the real simulator, on a Windows PC or on a physical tablet yet. Some controls may do
nothing or move the wrong thing. Try them on the ground first and watch the cockpit.

## Start

1. Open https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/releases on the PC and download the file whose name ends in
   `windows-x64.zip`, not "Source code".
2. Right-click the zip file, choose "Extract All" and a folder of your choice. TouchDeck does not run inside the zip
   file.
3. Open the folder `TouchDeck` in there and double-click `TouchDeck.cmd`. Windows may show it without `.cmd`. The
   simulator may already be running, or you can start it later.
4. A page with a QR code opens on the PC. Scan it with the tablet's camera and open the link.
5. The top bar on the tablet shows the aircraft and READY as soon as a supported aircraft is loaded.

The first time, Windows may ask some of these questions:

- "Open File - Security Warning": choose "Run".
- "Windows protected your PC": choose "More info", then "Run anyway". `TouchDeck.cmd` is not signed.
- A question of the firewall about Node.js JavaScript Runtime, the program that runs TouchDeck: allow it. If you can
  choose the networks, allow private ones only. Without this the tablet cannot reach the PC.

If Windows blocks `TouchDeck.cmd` and offers no way to go on, delete the extracted folder. Right-click the zip file,
choose "Properties", tick "Unblock" and press OK. Then extract it again. Only do this with a zip file from the address
in step 1.

If TouchDeck cannot start, its window stays open and shows the reason. To stop TouchDeck, close its window.

## Set up the tablet

- Hold the tablet in landscape.
- iPad: in Safari tap Share, then "Add to Home Screen". Android: in Chrome open the menu, then "Add to Home screen".
  TouchDeck then opens full screen.
- Turn off the automatic screen lock while you fly. iPad: Settings, Display & Brightness, Auto-Lock, Never. Android:
  Settings, Display, Screen timeout. If the tablet does sleep, TouchDeck reconnects by itself when you wake it.
- Several tablets can be connected at the same time. They all show the same state.

## Use the controls

- Swipe left or right to change page, or tap a section on the left edge.
- Tap a switch or button to operate it.
- Knobs: drag up or down, or tap the upper or lower half for a single step. If the positions have names, tap the name, or
  the left or right half for a single step. FCU knobs also have push and pull.
- Guarded switches need two taps: the first one opens the guard.
- The tablet shows what the simulator reports, not what you tapped. If the aircraft refuses an action, the control
  stays where it was and tells you.
- "NO DATA" means that the simulator has reported no value, or one that TouchDeck does not know. "NO FEEDBACK" means that
  TouchDeck can operate the control but cannot tell whether it worked.
- Controls that TouchDeck cannot operate in this aircraft are missing or marked UNSUPPORTED. The folder `docs` of the
  project lists them for each aircraft: https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK

## Aircraft

TouchDeck recognises the aircraft and shows its own panels. If it does not recognise the aircraft, it says so and keeps
all controls locked. You can then choose a layout by hand. Only do that when the loaded aircraft really is that type: the
commands of another type can move the wrong things.

The A350 panels were made from what is known about version 1 of the iniBuilds A350. Version 2 came out on 18 December
2026 with a rebuilt cockpit. With version 2 any control may do nothing or move the wrong thing, and TouchDeck may not
recognise the aircraft.

## If something does not work

"MSFS is not connected": start Microsoft Flight Simulator 2024 on the same PC. TouchDeck keeps trying by itself. If there
is a file `SimConnect.cfg` in your user folder or beside `TouchDeck.cmd`, TouchDeck looks for the simulator at the
address in that file.

The tablet cannot open the page:

1. Check that tablet and PC are on the same network, not on a guest network.
2. Type the address shown in the TouchDeck window into the tablet's browser, including the number after the colon.
3. In Windows, open "Allow an app through Windows Firewall", choose "Change settings" and tick "Private" for Node.js
   JavaScript Runtime. If it is not in the list, choose "Allow another app" and then `node.exe` in the folder `app`.
4. Check that Windows treats your network as private: Settings, Network & internet, your connection, "Private network".

TouchDeck stands still after a click into its window: press Esc. Some versions of Windows hold a program while text in
its window is selected.

"The port is already in use": TouchDeck is already running, or another program uses port 8320. Close the other window, or
start TouchDeck with another port as described below.

The aircraft is loaded, but controls do nothing: tap the aircraft name in the top bar and look at the log. "Copy
details" copies what a problem report needs. Read the text before you post it: it can hold addresses of devices in your
home network and your Windows user name.

## Try it without the simulator

Open the TouchDeck folder, click the address bar, type `cmd` and press Enter. A window opens, the command prompt. Type
`TouchDeck.cmd --mock` there and press Enter. A mock simulator takes the place of the real one, and the tablet shows a
permanent "MOCK SIMULATOR" banner. `TouchDeck.cmd --mock a350-900` starts with another aircraft.

The mock aircraft has switches, keys and lights, but no systems behind them. The batteries power nothing, no engine
starts, the aircraft does not fly, and no warning comes on. A key that has only a light goes on with one press and off
with the next. A few keys do nothing, for example master warning, because there is no warning to switch off.

## Options

Add options after the program name, in the command prompt as above, for example `TouchDeck.cmd --port 9000`.

    --port <number>        port for the tablets (default 8320)
    --mock [aircraft]      use the mock simulator
    --sim-host <address>   the simulator runs on another PC
    --sim-port <number>    SimConnect port of that PC
    --verify               check the controls in the simulator and write a report
    --debug                write more details to the window
    --no-open              do not open the page with the QR code
    --version, --help

`--sim-host` and `--sim-port` must be given together.

To use the same options every time, write them into a text file named `touchdeck.json` in the folder `app` inside the
TouchDeck folder, not beside `TouchDeck.cmd`. Leave out the dashes, and write `true` for an option without a value:

    { "port": 9000, "no-open": true }

What you type after `TouchDeck.cmd` wins over the file. If you use Notepad, choose "All files" when you save, or the
file becomes `touchdeck.json.txt`. A new version of TouchDeck is a new folder, so copy the file into it.

## Check the controls in the simulator

TouchDeck can operate the controls of the loaded aircraft one after another and write a report. This is how wrong names
and numbers are found.

1. Load a flight with a supported aircraft. Park it, set the parking brake, switch the engines off, and switch external
   power or the APU on. Do not use a flight that you want to keep. The check does not start while the simulator reports
   that the aircraft is in the air, and it stops when the aircraft leaves the ground.
2. Close TouchDeck if it is running. No tablet can connect during a check.
3. Open the TouchDeck folder, click the address bar, type `cmd` and press Enter. Then run `TouchDeck.cmd --verify`.
4. Type 1 or 2:
   - 1, automatic check: moves every switch that TouchDeck can put back, and puts it back. Nobody has to watch, but the
     check cannot tell whether the cockpit really moved.
   - 2, guided check: also tries buttons and knobs once. Sit in the cockpit: after each control TouchDeck asks whether
     you saw it react. Only your "yes" proves that a control works.
5. Type the number of a part of the cockpit, or just press Enter to check everything.

The check never touches risky controls, for example fire, landing gear, parking brake, engine masters, oxygen masks
and everything under a guard. At the end TouchDeck lists them and explains how to check them by hand. It also names
every control that it could not put back, so that you can move it by hand.

Press Ctrl+C to stop. A control that is being moved is put back first. If Windows then asks "Terminate batch job
(Y/N)?", type Y.

The report is saved in `app\reports`, and TouchDeck shows the full path. It holds the name and the folder of the
aircraft and what happened to each control. The part of the folder that can contain your Windows user name is left out.
Attach the report to an issue at https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/issues

## Safety and privacy

TouchDeck is for flight simulation only. Never use it for real aviation.

Everyone on your home network can open TouchDeck and move your switches. Do not use it on public networks. It collects
nothing and has no connection to the internet.

TouchDeck is an independent open-source project. It is not affiliated with or endorsed by Airbus, Microsoft, Asobo Studio
or iniBuilds.

## Licences

TouchDeck is under the Apache License 2.0, see `LICENSE.txt`. The folder also holds Node.js and small packages by other
authors; their licences are in the folder `licences`. One of them, node-simconnect, is under the GNU Lesser General
Public License, version 3 or later. You may replace it with another version in `app\node_modules\node-simconnect`. Its
source code is at https://github.com/EvenAR/node-simconnect
