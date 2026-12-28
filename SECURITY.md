# Security

TouchDeck is made for a home network, not for the internet.

## What it trusts

Everyone on your local network. There is no account and no password, and the connection is not encrypted. Whoever can
open the page can operate the aircraft in your simulator, see the screens of the MCDU and a picture of the simulator's
window, make the PC click on a spot in that window, and read the TouchDeck log, which holds the network addresses of the
tablets. The page also tells the name of this PC and its address in every network it is in. Do not use TouchDeck on a
public network.

TouchDeck listens on port 8320, or the port you choose, at every network address of the PC. **Do not forward
or open this port in your router and do not publish it through a tunnel.** The checks below stop web pages, not people:
an open port gives everyone on the internet the same access as your own tablet.

A VPN or a virtual network, for example Hamachi, ZeroTier or Tailscale, counts as your network too: its other members
may reach TouchDeck like people at home. If you do not trust all of them, leave that network before you start TouchDeck.

## What it checks

| Check                                                                                                                                                                                            | Why                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| The `Host` header must be `localhost`, an IP address or the name of this PC.                                                                                                                     | A web page on the internet can point its own name at your PC (DNS rebinding).                                                |
| The `Origin` header of a WebSocket must be the address of the TouchDeck page.                                                                                                                    | Browsers let any web page open a WebSocket to any address. Without this check a page you visit could operate your simulator. |
| Only `GET` and `HEAD` requests are served. The tablet page is read into memory at start and served from there.                                                                                   | No request can read or change another file on the PC.                                                                        |
| A message may have at most 4096 bytes, a connection may send at most 200 per second, and every field must have the right type and size.                                                          | One faulty tablet cannot flood the PC. The number of connections is not limited.                                             |
| A command names a control and an operation, never a variable of the simulator. The loaded aircraft must have that control in `config/aircraft`, and the control must accept the value.           | A tablet can only do what the panels offer.                                                                                  |
| A tablet is disconnected when it misses a ping (every 10 seconds, every 2 seconds while it holds a button down) or when more than 1 MB waits for it. The buttons it held down are then released. | A tablet that fell asleep cannot keep a button pressed or fill the memory.                                                   |
| The page carries a `Content-Security-Policy`.                                                                                                                                                    | It loads everything from TouchDeck, talks only to TouchDeck and cannot be shown inside another web page.                     |

## What it never does

- It has no accounts and asks for no personal data.
- It sends nothing to the internet: no telemetry, no update check. It connects only to the simulator, on this PC or on
  the PC you name with `--sim-host` or in a file `SimConnect.cfg`.

## Report a security problem

Please do not describe a security problem in a public issue. If private reports are switched on for this project, this
page has a form that only the maintainers can read:
<https://github.com/VINTER-VISION-SRL/AIRBUS-TOUCHDECK/security/advisories/new>. Say which version you use, what you did
and what happened.

If the page shows no form, open an issue that says only that you have found a security problem, without any details, and
ask for a private way to send them.
