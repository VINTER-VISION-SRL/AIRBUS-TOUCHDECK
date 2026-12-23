# TouchDeck user guide

TouchDeck puts Airbus cockpit controls on a tablet. Touch a switch on the tablet and it moves in Microsoft Flight
Simulator 2024. Move it in the cockpit and the tablet follows.

You need a Windows PC with Microsoft Flight Simulator 2024, a tablet or any device with a modern browser, and both on
the same home network. Nothing is installed on the tablet. TouchDeck has no account and sends nothing to the internet.

## Start

1. Unzip the download into a folder of your choice.
2. Double-click `TouchDeck.cmd`. The simulator may already be running, or you can start it later.
3. A page with a QR code opens on the PC. Scan it with the tablet's camera and open the link.
4. The top bar on the tablet shows the aircraft and READY as soon as a supported aircraft is loaded.

The first time, Windows may ask two questions:

- "Windows protected your PC": choose "More info", then "Run anyway". The program is not signed yet.
- "Allow this app on your network": allow private networks. Without it the tablet cannot reach the PC.

To stop TouchDeck, close its window.

## Set up the tablet

- Hold the tablet in landscape.
- iPad: in Safari tap Share, then "Add to Home Screen". Android: in Chrome open the menu, then "Add to Home screen".
  TouchDeck then opens full screen.
- Turn off the automatic screen lock while you fly. iPad: Settings, Display & Brightness, Auto-Lock, Never. Android:
  Settings, Display, Screen timeout. If the tablet does sleep, TouchDeck reconnects by itself when you wake it.
- Several tablets can be connected at the same time. They all show the same state.

## Use the controls

- Swipe left or right to change page, or tap a section on the left edge.
- Tap a switch or button to operate it. Knobs: drag up or down, or tap the lower and upper part for single steps. FCU
  knobs also have push and pull.
- Guarded switches need two taps: the first one opens the guard.
- The tablet shows what the simulator reports, not what you tapped. If the aircraft refuses an action, the control
  stays where it was and tells you.
- "---" means the simulator has not reported a value yet.
- Controls that TouchDeck cannot operate in this aircraft are missing or marked. The list is in the documentation of each
  aircraft.

## Aircraft

TouchDeck recognises the aircraft and shows its own panels. If it does not recognise the aircraft, it says so and keeps
all controls locked. You can then choose a layout by hand. Only do that when the loaded aircraft really is that type: the
commands of another type can move the wrong things.

## If something does not work

"MSFS is not connected": start Microsoft Flight Simulator 2024 on the same PC. TouchDeck keeps trying by itself.

The tablet cannot open the page:

1. Check that tablet and PC are on the same network, not on a guest network.
2. Type the address shown in the TouchDeck window into the tablet's browser, including the number after the colon.
3. In Windows, open "Allow an app through Windows Firewall" and tick "Private" for Node.js JavaScript Runtime.
4. Check that Windows treats your network as private: Settings, Network & internet, your connection, "Private network".

"The port is already in use": TouchDeck is already running, or another program uses port 8320. Close the other window, or
start TouchDeck with another port as described below.

The aircraft is loaded, but controls do nothing: tap the aircraft name in the top bar and look at the log. "Copy details"
copies everything needed for a problem report.

## Try it without the simulator

Open a command prompt in the TouchDeck folder and run `TouchDeck.cmd --mock`. A mock simulator takes the place of the
real one, and the tablet shows a permanent "MOCK SIMULATOR" banner. `TouchDeck.cmd --mock a350-900` starts with another
aircraft.

## Options

Add options after the program name, for example `TouchDeck.cmd --port 9000`.

    --port <number>        port for the tablets (default 8320)
    --mock [aircraft]      use the mock simulator
    --sim-host <address>   the simulator runs on another PC
    --sim-port <number>    SimConnect port of that PC
    --verify               check the controls against the real simulator and write a report
    --debug                write more details to the window
    --no-open              do not open the page with the QR code
    --version, --help

## Safety and privacy

TouchDeck is for flight simulation only. Never use it for real aviation.

Everyone on your home network can open TouchDeck and move your switches. Do not use it on public networks. It collects
nothing and has no connection to the internet.

TouchDeck is an independent open-source project. It is not affiliated with or endorsed by Airbus, Microsoft, Asobo Studio
or iniBuilds.
