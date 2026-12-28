# Known limitations

What does not work or may not work in this version, why, and what you can do about it. The most important comes first.

## Never used with the real simulator

Nobody has used this version with Microsoft Flight Simulator or on a physical tablet. The automated tests and the
Windows package have run on GitHub's Windows machines, which have no simulator. The automated tests use the mock
simulator, an imitation that is built into TouchDeck. It knows only the names in our own files, so it cannot find a
wrong one.

The names of the switches come from public sources: other projects, shared presets and the documentation of the
simulator. For the A340-300 and the A350 there are also lists that iniBuilds published. For the A320neo no such list was
found, so its names are the least certain. So some controls may do nothing, move the wrong thing or show a wrong
position.

**What you can do:** try the controls on the ground first and watch the cockpit while you tap. If you want to help, run
the guided check of [verify mode](TESTING.md#verify-mode-test-against-the-real-aircraft) and send us the report
([CONTRIBUTING.md](../CONTRIBUTING.md)).

## A350: made for version 1, not tested with version 2

iniBuilds released version 2 of the A350 (2.0.0) on 18 December 2026, only for Microsoft Flight Simulator 2024 and with
a rebuilt cockpit
([announcement](https://forum.inibuilds.com/topic/43293-inibuilds-a350-airliner-v2-for-microsoft-flight-simulator-2024-available-now-whats-next/)).
There is no published list of its variables. Everything TouchDeck knows about the A350 comes from version 1, up to
1.2.8.

So with version 2 any A350 control may do nothing, move the wrong thing or show a wrong position, and TouchDeck may not
recognise the aircraft. Every A350 control has to be checked again.

**What you can do:** try every control on the ground first. Run the guided check, and say in every report which version
of the aircraft you have.

## The tablet can show a new position although nothing moved

TouchDeck shows what the simulator reports. If the name of a switch is wrong, the simulator may simply keep the number
under the wrong name and report it back ([why](AIRCRAFT_INTEGRATION.md#names-and-numbers)).

**What you can do:** look at the cockpit when it matters, and report the control. The guided check finds such
controls, because a person watches the cockpit.

## While the simulator is paused, controls may not move

TouchDeck stays connected during a pause. If a control does not move within two seconds, the tablet says "… did not
move. Is the simulator paused?" and shows the position that the simulator reports. Nobody has checked yet what the
simulator does with a tap during a pause: it may forget it, or carry it out later.

**What you can do:** do not tap while the simulator is paused. After the pause, look at the cockpit before you tap again.

## A frozen simulator or a new aircraft can be noticed late

If the simulator freezes, the tablet shows the last positions for about half a minute before it says that the connection
was lost. If loading a flight keeps the simulator silent for that long, the tablet says so too, and connects again by
itself.

TouchDeck relies on the simulator to say at once that another aircraft is loaded. If it does not, TouchDeck notices the
change only about five seconds later, and until then a tap can move a switch of the new aircraft. Nobody has checked yet
what the real simulator does.

**What you can do:** do not tap while an aircraft or a flight is loading.

## No pictures of the displays

The tablet does not show the PFD, ND or ECAM. The simulator has no interface that gives them to other programs, and
TouchDeck does not imitate them.

The screens of the MCDU are an exception. TouchDeck opens them in the simulator as windows on the PC, and the tablet
shows a picture of these windows. For that:

- TouchDeck must run on the PC with the simulator, and the simulator must run in a window (one without a border is fine).
- The MCDU needs power and some text on its screen. To find the screen, TouchDeck types the letter W and takes it back
  with CLR. That also removes a message from the scratchpad.
- TouchDeck moves the mouse of the PC for some seconds, and sometimes the view of the cockpit, too.

The picture stays dark while the window is minimised, and every extra window can cost some frames per second. On
Windows 10, a yellow frame can show for a moment. Nobody has tried this in the real simulator yet. If it does not work
there, the tablet has only the keys.

Only the A340-300 sends out the text of its MCDU. TouchDeck does not use it yet.

**What you can do:** keep the PFD, ND and ECAM in view in the simulator. Please tell us whether the screens of the MCDU
work for you. The [user guide](USER_GUIDE.md) says what to do when a screen does not come.

## Some buttons give no feedback

They are marked NO FEEDBACK. TouchDeck can press them, but nothing is known that tells their position or whether the
press worked.

**What you can do:** look at the cockpit after the tap.

## Some controls are missing or marked UNSUPPORTED

Nobody has found a name yet with which another program can move them, or they need a kind of command that this version
cannot send.

**What you can do:** use them in the cockpit. The lists are in [A320.md](A320.md), [A340.md](A340.md) and
[A350.md](A350.md). If you know a name, tell us ([CONTRIBUTING.md](../CONTRIBUTING.md)).

## An update of the aircraft can break controls

The makers can change names and numbers at any time.

**What you can do:** report it with the version of the aircraft. The names are in text files in `config/aircraft` and
can be corrected without programming ([ADDING_AIRCRAFT.md](ADDING_AIRCRAFT.md)).

## Only MSFS 2024 on a Windows PC

- Not MSFS 2020: the names and the connection are made for MSFS 2024.
- Not Xbox: TouchDeck is a Windows program that needs the simulator on a PC.

There is no way around this.

## Only four aircraft

TouchDeck knows the A320neo that comes with the simulator, and the A340-300, A350-900 and A350-1000 from iniBuilds. Only
the A320neo is being finished now. The other three are unfinished, untested and parked. An Airbus from another maker
uses other names. If TouchDeck does not recognise the aircraft, it says so and keeps all controls locked.

**What you can do:** if this happens with one of these four, choose its layout by hand
([USER_GUIDE.md](USER_GUIDE.md#aircraft)). Never do that with another aircraft. Developers can add aircraft
([ADDING_AIRCRAFT.md](ADDING_AIRCRAFT.md)).

## Everyone in your network can operate the panel

There is no login, and the connection is not encrypted. Every device in the same network that opens the address can move
your switches.

**What you can do:** use TouchDeck only in your home network, never in a public one, and do not open its port to the
internet. More in [SECURITY.md](../SECURITY.md).

## The tablet may go to sleep

Browsers let a web page keep the screen on only over HTTPS. TouchDeck uses plain HTTP in your home network.

**What you can do:** turn off the automatic screen lock while you fly ([how](USER_GUIDE.md#set-up-the-tablet)). If the
tablet does sleep, it connects again by itself when you wake it.

## One simulator at a time

One TouchDeck works with one simulator, and all tablets show the same aircraft.

**What you can do:** for a second simulator start TouchDeck on that PC too. TouchDeck can also use a simulator on another
PC (`--sim-host`), but that PC must first allow the connection in its file SimConnect.xml.

## Other programs can move the same switches

Hardware panels and add-ons can use the same switches. The last command wins, and the tablet shows the result.

**What you can do:** if a switch jumps back, look for another program that moves it.

## Windows warns at the first start

TouchDeck is not signed, so Windows may say "Windows protected your PC", and the browser may warn about the download.

**What you can do:** follow the [user guide](USER_GUIDE.md#start).
