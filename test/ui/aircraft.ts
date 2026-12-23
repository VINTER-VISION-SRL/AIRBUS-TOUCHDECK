import type { AircraftView, ControlDef } from '../../src/shared/protocol.ts'
import { aircraftOf, control, openTablet, positionsOf, type Tablet } from './harness.ts'

/** Eight panels with five or six lit pushbuttons each: the fullest page the layout is made for. */
export function dense(): AircraftView {
  const names = ['GREEN ENG 1 PUMP', 'BLUE ELEC PUMP', 'PTU', 'PACK 1', 'BAT 2', 'GEN 1']
  const lights = [
    ['FAULT', 'OFF'],
    ['LO PR', 'ON'],
    ['FAULT', 'ON'],
  ]
  const panels = ['HYD', 'FUEL', 'ELEC', 'AIR COND', 'ANTI ICE', 'CABIN PRESS', 'ENG', 'CARGO']
  return aircraftOf(
    panels.flatMap((panel, p) =>
      names
        .slice(0, p % 2 ? 6 : 5)
        .map((label, i) =>
          control(`p${p}.k${i}`, { panel, label, states: ['OFF', 'ON'], lights: lights[i % 3] as string[] }),
        ),
    ),
  )
}

const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
const lineKeys = [1, 2, 3, 4, 5, 6].flatMap((line) => [`LSK${line}L`, `LSK${line}R`])
const functions = 'DIR PROG PERF INIT DATA FPLN RADNAV FUEL SEC ATC MENU AIRPORT UP DOWN LEFT RIGHT'.split(' ')
export const MCDU_KEYS = [
  ...lineKeys,
  ...functions,
  ...letters,
  ...'0123456789',
  'DOT',
  'PLUSMINUS',
  'SLASH',
  'SP',
  'OVFY',
  'CLR',
]

/** Two units with every key of the real ones. The second one also has what is no key, and keys that do not work. */
export function mcdus(): AircraftView {
  const keys = (unit: number) =>
    MCDU_KEYS.map((label) =>
      control(`mcdu${unit}.${label.toLowerCase()}`, {
        section: 'mcdu',
        panel: `MCDU ${unit}`,
        label,
        type: 'button',
        ...(unit === 2 && /^(LSK|AIRPORT|OVFY)/.test(label)
          ? { capability: 'UNSUPPORTED', ops: [] }
          : { capability: 'WRITE', ops: ['press'] }),
      }),
    )
  const more = (id: string, label: string, type: ControlDef['type']) =>
    control(`mcdu2.${id}`, {
      section: 'mcdu',
      panel: 'MCDU 2',
      label,
      type,
      ...(type === 'display'
        ? { capability: 'READ', ops: [], states: ['OFF', 'ON'], lights: ['ON'] }
        : { capability: 'WRITE', ops: ['press'] }),
    })
  return aircraftOf(
    [
      ...keys(1),
      ...keys(2),
      more('brt', 'BRT', 'button'),
      { ...more('dim', 'DIM', 'button'), capability: 'UNSUPPORTED', ops: [] },
      ...['FAIL', 'FM', 'IND', 'RDY', 'FM1', 'FM2', 'DASH', 'MCDU MENU'].map((label) =>
        more(`lamp ${label}`.toLowerCase().replaceAll(' ', '_'), label, 'display'),
      ),
    ],
    [
      { section: 'mcdu', title: 'MCDU 1', panels: ['MCDU 1'] },
      { section: 'mcdu', title: 'MCDU 2', panels: ['MCDU 2'] },
    ],
  )
}

const none = { ops: [] } satisfies Partial<ControlDef>
const at = (page: string, defs: [id: string, label: string, more: Partial<ControlDef>][]) =>
  defs.map(([id, label, more]) => control(`${page}.${id}`, { panel: page.toUpperCase(), label, ...more }))

/** Every form a control can take, with names as long as the real ones. One page per type. */
export function variety(): AircraftView {
  const onOff = { states: ['OFF', 'ON'] }
  const degrees = { min: 0, max: 359, step: 1, wrap: true, unit: '°' }
  const controls = [
    ...at('korry', [
      ['two', 'GEN 1', { ...onOff, lights: ['FAULT', 'OFF'] }],
      ['one', 'EXT PWR', { ...onOff, lights: ['AVAIL'] }],
      ['long', 'EMER ELEC GEN 1 LINE', { ...onOff, lights: ['SMOKE', 'OFF'] }],
      ['plain', 'BLOWER', { states: ['OVRD', 'AUTO'] }],
      ['press', 'AP 1', { capability: 'WRITE', ops: ['press'], lights: ['AP1'] }],
      ['lights', 'MASTER WARN', { ops: ['press'], lights: ['MASTER WARN'] }],
      ['blind', 'COCKPIT DOOR (open/close)', { ...onOff, capability: 'WRITE' }],
      ['read', 'ENG 1 FIRE', { ...onOff, ...none, capability: 'READ', lights: ['SQUIB', 'DISCH'] }],
      ['dead', 'PAX OXY MASK MAN ON', { ...none, capability: 'UNSUPPORTED', lights: ['SYS ON'] }],
      ['cover', 'IDG 1', { ...onOff, guard: true, lights: ['FAULT', 'OFF'] }],
      ['wide', 'IDG 2', { states: ['CONNECTED', 'DISC'], lights: ['FAULT', 'DISC'] }],
    ]),
    ...at('button', [
      ['key', 'CLR', { type: 'button', capability: 'WRITE', ops: ['press'] }],
      ['lit', 'BRG 1', { type: 'button', ops: ['press'], lights: ['ADF', 'VOR'] }],
      ['number', 'ENG 1 TEST', { type: 'button', ops: ['press'] }],
      ['hold', 'FIRE TEST ENG 1', { type: 'button', capability: 'WRITE', ops: ['press', 'release'] }],
      ['cover', 'RAM AIR', { type: 'button', guard: true, capability: 'WRITE', ops: ['press'] }],
      ['shown', 'GND CTL', { type: 'button', guard: true, ops: ['press'], lights: ['ON'] }],
      ['long', 'TERR ON ND (capt side)', { type: 'button', capability: 'WRITE', ops: ['press'] }],
      ['dead', 'CVR ERASE', { type: 'button', capability: 'UNSUPPORTED', ...none }],
    ]),
    ...at('toggle', [
      ['two', 'BEACON', { type: 'toggle', ...onOff }],
      ['names', 'HDG-V/S TRK-FPA', { type: 'toggle', states: ['HDG V/S', 'TRK FPA'] }],
      ['long', 'EVAC HORN', { type: 'toggle', states: ['CAPT & PURS', 'CAPT'] }],
      ['press', 'METRIC ALT', { type: 'toggle', ...onOff, ops: ['press'] }],
      ['blind', 'INTEG LT MAIN PNL & PED', { type: 'toggle', ...onOff, capability: 'WRITE' }],
      ['cover', 'MAN V/S CTL', { type: 'toggle', guard: true, states: ['UP', 'DN'] }],
      ['three', 'STROBE', { type: 'selector', states: ['OFF', 'AUTO', 'ON'] }],
    ]),
    ...at('selector', [
      ['four', 'IR 1', { type: 'selector', states: ['OFF', 'NAV', 'ATT', 'TEST'] }],
      ['five', 'ND MODE', { type: 'selector', states: ['ROSE LS', 'ROSE VOR', 'ROSE NAV', 'ARC', 'PLAN'] }],
      ['six', 'ND RANGE', { type: 'selector', states: ['10', '20', '40', '80', '160', '320'] }],
      ['seven', 'AIR DATA SWITCHING', { type: 'selector', states: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] }],
      [
        'list',
        'DATA DISPLAY',
        { type: 'selector', states: ['TEST', 'TK/GS', 'PPOS', 'WIND', 'HDG', 'STS', 'BRT', 'DIM'] },
      ],
      ['steps', 'WIPER', { type: 'selector', states: ['OFF', 'INTMT', 'SLOW', 'FAST'], ops: ['inc', 'dec'] }],
      ['blind', 'MODE SEL', { type: 'selector', states: ['NORM', 'CAPT', 'F/O', 'BOTH'], capability: 'WRITE' }],
    ]),
    ...at('rotary', [
      [
        'set',
        'SPD',
        { type: 'rotary', ops: ['set', 'push', 'pull'], value: { min: 100, max: 399, step: 1, unit: 'kt' } },
      ],
      ['steps', 'HDG', { type: 'rotary', ops: ['inc', 'dec', 'push', 'pull'], value: degrees }],
      ['bare', 'BARO', { type: 'rotary', capability: 'WRITE', ops: ['inc', 'dec'] }],
      ['keys', 'ALT', { type: 'rotary', capability: 'WRITE', ops: ['push', 'pull'] }],
      ['blind', 'FLOOD LT', { type: 'rotary', capability: 'WRITE', value: { min: 0, max: 100, step: 5, unit: '%' } }],
      [
        'read',
        'LDG ELEV',
        { type: 'rotary', capability: 'READ', ...none, value: { min: -2000, max: 14000, unit: 'ft' } },
      ],
      ['gain', 'WXR GAIN', { type: 'rotary', value: { min: 0, max: 15, step: 1 } }],
      ['dead', 'VHF 3 VOL', { type: 'rotary', capability: 'UNSUPPORTED', ...none }],
    ]),
    ...at('lever', [
      ['flaps', 'FLAPS', { type: 'lever', states: ['0', '1', '2', '3', 'FULL'] }],
      ['gear', 'L/G', { type: 'lever', states: ['UP', 'DOWN'] }],
      ['brake', 'SPEED BRAKE', { type: 'lever', value: { min: 0, max: 100, step: 5, unit: '%' } }],
      ['blind', 'THR LEVER 1', { type: 'lever', capability: 'WRITE', value: { min: 0, max: 100, step: 1, unit: '%' } }],
      ['cover', 'GRAVITY GEAR EXTN', { type: 'lever', guard: true, states: ['STOW', 'EXTEND'] }],
    ]),
    // Nothing on this page reports anything, so its controls have no line of words.
    ...at('quiet', [
      ['one', 'ENG 1', { type: 'lever', capability: 'WRITE', value: { min: 0, max: 100, step: 1, unit: '%' } }],
      ['two', 'SEAT', { type: 'rotary', capability: 'WRITE', value: { min: 0, max: 100, step: 5, unit: '%' } }],
      ['three', 'WIPER', { type: 'selector', capability: 'WRITE', states: ['OFF', 'SLOW', 'FAST'] }],
      ['four', 'RAIN RPLNT', { type: 'button', capability: 'WRITE', ops: ['press'] }],
    ]),
    ...at('display', [
      ['volts', 'BAT 1', { value: { unit: 'V', decimals: 1, max: 40 } }],
      ['text', 'FMA 1', { states: ['SPEED', 'MANAGED DESCENT'] }],
      ['lights', 'GEAR', { lights: ['UNLK', 'DOWN'] }],
      ['lamp', 'IND', { ...onOff, lights: ['ON'] }],
      ['big', 'FOB', { value: { unit: 'kg', max: 254000 } }],
      ['number', 'VHF 1 STBY kHz PART', {}],
    ]).map((def): ControlDef => ({ ...def, type: 'display', capability: 'READ', ops: [] })),
  ]
  const pages = [...new Set(controls.map((c) => c.panel))].map((panel) => ({
    section: 'overhead' as const,
    title: `${panel[0]}${panel.slice(1).toLowerCase()}`,
    panels: [panel],
  }))
  return aircraftOf(controls, pages)
}

/** A tablet that shows one page of the made-up aircraft, ready to be operated. */
export async function openVariety(page: string, values: Parameters<Tablet['state']>[0] = {}) {
  const view = variety()
  const tablet = await openTablet()
  await tablet.ready(view, { ...positionsOf(view), ...values })
  await tablet.page.getByRole('button', { name: page, exact: true }).tap()
  return tablet
}
