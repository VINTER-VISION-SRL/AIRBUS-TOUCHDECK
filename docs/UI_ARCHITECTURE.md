# Tablet UI

Vanilla TypeScript in `src/ui`, bundled by esbuild. No framework: a control creates its DOM once and afterwards only
its own nodes change. The UI knows sections, pages, control types and states from `src/shared/protocol.ts`. It never
contains an aircraft name in logic, and never a simulator variable.

## Modules

| File                         | Job                                                                                                      |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| `index.html`, `app.css`      | shell, tokens, all styles                                                                                |
| `main.ts`                    | starts `createApp(document.body, connect(url))`                                                          |
| `link.ts`                    | WebSocket client: reconnects, matches `ack` to `cmd`, resyncs when the tablet wakes (`visibilitychange`) |
| `app.ts`                     | `createApp(root, link)`: status bar, rail, pages, overlay, toasts; routes state deltas to controls       |
| `pages.ts`                   | scroll-snap pager, section rail, page tabs                                                               |
| `controls/*.ts`              | one file per control type, all with the same shape: `(def, send) => { el, update(state) }`               |
| `mcdu.ts`                    | places MCDU keys by key name                                                                             |
| `mcdu-screen.ts`             | the screen of an MCDU: asks for pictures of its window, or says how to open one                          |
| `details.ts`                 | details panel (developer mode)                                                                           |
| `connect.html`, `connect.ts` | page shown on the PC: QR codes and addresses                                                             |

`link` is an interface (`send`, `onMessage`, `onState`), so UI tests drive the app with a scripted link and no server.

## Rules

1. Show only what the server reported. A touch gives instant _press_ feedback (the cap moves), but a light, a lever or
   a number changes only when a `state` message says so.
2. After a command, mark the control as waiting (`data-waiting`) once 150 ms pass without an `ack`. On an error `ack`,
   clear it and show the message in a toast.
3. Never use colour alone. Every control also shows its state in words ("ON", "OFF", "AUTO", "FAULT").
4. A state of `null` is shown as "---" and the control is marked "no data", never as OFF.
5. Smallest touch target 48 px, normal target 64 px or more. Text on the panel at least 4.5:1 contrast.
6. A swipe that starts on a control must turn the page and must not operate the control. A tap counts when the finger
   lifts less than 12 px from where it came down, also while other fingers are on the glass. It means the control it
   touches, or else the nearest one up to 8 px away. A touch on a page that still rolls only stops the page. All this is
   `clickForEveryFinger()` in `src/ui/app.ts`. A mouse and a keyboard use the browser's own `click`. Only knobs, levers
   and hold-to-press buttons claim the gesture (`touch-action: none`).
7. Everything works offline: fonts and icons are bundled.
8. When the server says anything other than `AIRCRAFT_READY`, or the link is down, controls are `inert`. If a layout is
   already on screen it stays there, dimmed, under a message that says what to do next.

## Layout

Landscape. Height is the scarce direction on a landscape tablet, so navigation sits on the left.

```
┌──────┬──────────────────────────────────────────────────────────┐
│ OVHD │ [ELEC APU] [FUEL HYD] [AIR ICE] [LIGHTS]   A350-900 READY │ 2.75rem
│ FCU  ├──────────────────────────────────────────────────────────┤
│ EFIS │ ┌─ ELEC ───────────────────────┐ ┌─ APU ───────────────┐ │
│ PED  │ │ [BAT 1] [BAT 2] [EXT PWR]    │ │ [MASTER SW] [START] │ │
│ MCDU │ └──────────────────────────────┘ └─────────────────────┘ │
│ ECAM │ ┌─ ADIRS ──────────────────────────────────────────────┐ │
│ DISP │ │  (1)      (2)      (3)                               │ │
│ F/CTL│ └──────────────────────────────────────────────────────┘ │
└──────┴──────────────────────────────────────────────────────────┘
```

- The rail always shows the eight sections in the same place on every aircraft. A section without pages is disabled.
- One horizontal scroller holds all pages in order (`scroll-snap-type: x mandatory`). Swiping past the last page of a
  section enters the next section. The rail and the page tabs jump straight to a page.
- Tabs name the pages of the current section. A section with one page shows its title only. An arrow at the end of the
  row says that more tabs follow, and the tab of the open page is always completely visible.
- Each page wraps its panels in a flex row. A panel's `flex-grow` follows the width of its controls, so panels fill the
  page. The UI picks the size of the text (14 to 26 px) and where the rows of controls wrap, so that the page fits. A
  page that does not fit even then scrolls vertically.
- On the A320neo every page fits at 1024×768, 1180×820 and 1280×800, with text of 16 px or more and touch targets of
  44 px or more. `test/ui/aircraft-pages.test.ts` checks this. The pages of the other aircraft are not checked yet.

## Look

The panel is painted metal with engraved legends, as in the aircraft: one continuous surface, no cards and no shadows
under groups. Groups are framed by a thin engraved line with the title set into the line (`<fieldset>` and `<legend>`).
Capitals are used for legends because the real panels use them; sentences (messages, help, details) use sentence case.

| Token                                          | Day                                               | Night     | Use                        |
| ---------------------------------------------- | ------------------------------------------------- | --------- | -------------------------- |
| `--panel`                                      | `#4f6373`                                         | `#1b242c` | painted panel              |
| `--well`                                       | `#2c3943`                                         | `#0d1318` | rail, status bar, recesses |
| `--legend`                                     | `#f3f6f4`                                         | `#f0c98a` | engraved text and lines    |
| `--cap`                                        | `#12171b`                                         | `#07090b` | button caps, windows       |
| `--blue` `--green` `--amber` `--red` `--white` | `#6fd0ff` `#5be37a` `#ffb02e` `#ff5a4d` `#f7f7f0` | same      | annunciator lights         |
| `--digits`                                     | `#ffd591`                                         | same      | window digits              |

Night is a manual switch in the status bar: at night the panel goes dark and the legends look backlit. The choice is
kept in `localStorage`.

Type: **B612** and **B612 Mono** (SIL Open Font License), drawn for cockpit screens and made to be read at a distance
and in vibration. Mono only in windows and on the MCDU, where digits must not shift.

The one expressive element is the lit pushbutton: a black cap with two legend fields that glow in their own colour. An
unlit legend stays faintly visible, so the user can see what the button can say. Everything else stays quiet.

Light colours follow the Airbus convention and are chosen by legend, not per aircraft: red `FIRE`, `SMOKE`; amber
`FAULT`, `LO PR`, `DISCH`; green `AVAIL`, `DOWN`, `OPEN`; blue `ON`, but green on the FCU and EFIS panels; white for the
rest (`OFF`, `MAN`, `ALTN`). The table lives in `src/ui/controls/lights.ts`.

The lights `DASHES` and `DOT` of a knob are not drawn as lights: they are the dashes and the dot in its window.

Motion only answers a touch: a cap sinks, a guard swings open, a lever travels to the reported position. With
`prefers-reduced-motion` positions change without travel.

## Controls

| Type       | Drawn as                                                                                     | Gesture → operation                                                                             |
| ---------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `korry`    | black cap, legends from `lights`, state word under it                                        | tap → `set` the other state, or `press` when only that exists                                   |
| `button`   | cap with its label                                                                           | tap → `press`; if `release` exists: `press` on touch, `release` on lift, cancel or lost capture |
| `toggle`   | switch lever with both position names                                                        | tap the switch → other position; tap a name → that position                                     |
| `selector` | up to 3 positions: vertical switch; 4 to 7: knob with names on an arc; more: list with − / + | tap a name → `set`; drag or tap the knob → next or previous                                     |
| `rotary`   | window with the reported value, knob, − / + zones, PUSH / PULL keys when they exist          | see below                                                                                       |
| `lever`    | vertical slot with detents (`states`) or a scale (`value`)                                   | tap a detent or drag and let go → `set`                                                         |
| `display`  | read-only window or lights                                                                   | none                                                                                            |

A switch, a selector or a lever with `lights` shows them above its state word.

`guard: true` puts a red cover over any type. The first tap opens it, the second operates the control, and it closes by
itself after 4 seconds without a touch.

### Rotary gesture

Vertical drag, plus − / + zones.

| Option            | Result                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------- |
| Circular drag     | the finger hides the knob and the wrist runs out of travel after about 270°                     |
| Horizontal drag   | fights the page swipe                                                                           |
| **Vertical drag** | the value window above the knob stays visible, travel is unlimited, one gesture for every range |
| **− / + zones**   | exact single steps; repeats while held                                                          |

Up increases. 14 px is one step; past 6 steps in one drag the step grows to 5 and then 10 times for ranges with more
than 60 steps, so 100 to 400 knots takes one movement. While dragging, the wanted value appears beside the window in a
dimmed style; the window itself keeps showing the reported value. With `set` in `ops` the wanted value is sent at most
every 50 ms; otherwise `inc` / `dec` with `count`.

Rotaries and levers have `role="slider"` with arrow-key support; toggles and korrys have `aria-pressed` or a state in
their label; selectors are radio groups.

## MCDU

`view.keyboards` names the keyboard units of the aircraft. The keys of each unit go to `mcdu.ts`. It places keys by name
(`L1`…`L6`, `R1`…`R6`, page keys, `A`…`Z`, `0`…`9`, `DOT`, `PLUSMINUS`, `SLASH`, `SP`, `OVFY`, `CLR`, arrows) like the
real unit; keys it does not know follow at the end. A physical keyboard on a desktop browser types into the visible
unit: Backspace and Delete press `BACKSPACE`, or `CLR` if the unit has no such key, Enter presses `ENT` and Escape
`ESC`.

The simulator offers no interface for the picture on the MCDU screen, and TouchDeck does not imitate it. Instead
`mcdu-screen.ts` shows a picture of the window that the simulator opens when the user pops out the display. It asks for
one twice a second, ten times a second for a short time after a key, and only while the screen can be seen. It cuts off
the dark border, so that each line stands beside its key. Without a window the screen says what to do on the PC. A tap on
the screen lets the user choose between several windows; the tablet remembers the choice for each unit. The mock
simulator has a screen of its own, marked MOCK. A unit without line keys has no screen area.

## Status bar and messages

Right side: aircraft name, state in words, night switch. Tapping the state opens the details panel.
With `hello.mode === 'mock'` a hatched amber strip with "MOCK SIMULATOR" is always visible.
Toasts lie over the page tabs, so they never cover a control. Only the last one is visible.

| Situation              | Message                                                                                                                                      |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| link down              | "No connection to TouchDeck on the PC. Check that it is running and that this tablet is on the same network. Trying again…"                  |
| other states           | the `message` of the `status` message                                                                                                        |
| `AIRCRAFT_UNSUPPORTED` | the message, the detected title, and the list from `hello.aircraft` to pick a layout by hand, with a warning that wrong controls may be sent |

## Details panel

Aircraft and variant key, automatic or manual, link state, server version, number of controls per capability, last
touched control (id, type, capability, confidence, operations, note, value, last answer), and the live log
(`debug {on: true}` while the panel is open). In mock mode it also switches the mock aircraft.

## Tested sizes

1180×820 (iPad Air), 1024×768 (iPad), 1366×1024 (iPad Pro), 1280×800 (Android), 960×600 (small tablet).
