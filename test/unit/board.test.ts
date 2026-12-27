import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkBoard } from '../../src/core/board.ts'
import { type Board, drawnOf, type Part, touchOf } from '../../src/shared/board.ts'

const controls = new Map(
  Object.entries<{ states?: Record<string, number> }>({
    'elec.bat1': {},
    'elec.bat2': {},
    'fcu.alt': {},
    'fcu.alt_step': { states: { 100: 0, 1000: 1 } },
    'light.dome': { states: { OFF: 0, DIM: 1, BRT: 2 } },
    'eng.thr1': {},
    'fctl.flaps': { states: { UP: 0, 1: 1, FULL: 2 } },
  }),
)
const key = (id: string, x: number, extra: Partial<Part> = {}): Part => ({
  id,
  at: [x, 20],
  size: [18, 18],
  look: 'key',
  ...extra,
})
/** 200 × 100 mm fill the width of the page: 4.65 px for a mm, and 44 px are 9.46 mm. */
const board = (extra: Partial<Board>): Board => ({ size: [200, 100], ...extra })
const mistakes = (extra: Partial<Board>) => checkBoard(board(extra), controls).mistakes

test('a board without a mistake comes back with all its parts', () => {
  const file: Board = {
    size: [200, 100],
    plates: [
      { at: [0, 0, 200, 40] },
      {
        points: [
          [0, 50],
          [200, 50],
          [180, 100],
        ],
        colour: 'black',
      },
    ],
    lines: [
      {
        path: [
          [0, 45],
          [200, 45],
        ],
        colour: 'green',
      },
    ],
    texts: [{ at: [100, 35], text: 'DOME\nLT', size: 2, when: ['light.dome', 'BRT'] }],
    controls: [
      key('elec.bat1', 20, { legends: [['FAULT', 'amber'], ['OFF']] }),
      { id: 'light.dome', at: [60, 20], size: [10, 20], look: 'toggle', states: ['BRT', 'DIM', 'OFF'] },
      { id: 'light.dome', at: [150, 70], size: [20, 20], look: 'window' },
    ],
    dummies: [{ at: [100, 20], size: [12, 12], look: 'korry' }],
  }
  assert.deepEqual(checkBoard(file, controls), { board: file, mistakes: [] })
})

test('a mistake on a board leaves out one entry and says which one and why', () => {
  const good = key('elec.bat1', 20)
  const { board: rest, mistakes: found } = checkBoard(
    board({
      plates: [{ at: [150, 0, 60, 40] }, {}, { at: [0, 0, 10, 10], colour: 'pink' as 'blue' }],
      lines: [{ path: [[0, 0]] }],
      texts: [
        { at: [50, 50], text: 'SMALL', size: 1.5 },
        { at: [50, 50], text: 'WHEN', when: ['light.dome', 'ON'] },
      ],
      controls: [
        good,
        key('elec.bat3', 60),
        key('elec.bat2', 195),
        key('elec.bat2', 100, { look: 'button' as 'key' }),
        key('elec.bat2', 100, { size: 18 as unknown as [number, number] }),
        key('elec.bat2', 100, { text: 'BAT', textSize: 1 }),
        key('elec.bat2', 100, { legends: [['FAULT', 'orange' as 'amber']] }),
        key('elec.bat2', 100, { colour: 'green' as 'red' }),
        key('elec.bat2', 100, { guard: 'white' as 'red' }),
        key('elec.bat2', 100, { push: 'elec.bat4' }),
        key('elec.bat2', 100, { form: 'round' } as Partial<Part>),
        key('light.dome', 100, { state: 'ON' }),
        key('light.dome', 100, { look: 'toggle', states: ['OFF', 'BRT'] }),
        key('light.dome', 100, { look: 'knob', angles: { OFF: -45, BRT: 45 } }),
        { ...good, id: undefined },
        null as unknown as Part,
      ],
      dummies: [key('elec.bat2', 150)],
    }),
    controls,
  )
  assert.deepEqual(found, [
    'plate 1: it sticks out of the board',
    'plate 2: it needs "at" or "points"',
    'plate 3: unknown colour "pink"',
    'line 1: it needs 2 points [x, y] or more',
    'text "SMALL": its text is 9.3 px high, at least 11 are needed',
    'text "WHEN": "light.dome" has no position "ON"',
    'elec.bat3: there is no control "elec.bat3"',
    'elec.bat2: it sticks out of the board',
    'elec.bat2: unknown look "button"',
    'elec.bat2: "size" and "touch" must be [width, height]',
    'elec.bat2: its text is 6.2 px high, at least 11 are needed',
    'elec.bat2: unknown colour "orange"',
    'elec.bat2: unknown colour "green"',
    'elec.bat2: unknown guard "white"',
    'elec.bat2: there is no control "elec.bat4"',
    'elec.bat2: unknown field "form"',
    'light.dome: "light.dome" has no position "ON"',
    'light.dome: "states" must be OFF, DIM, BRT in the order of the panel',
    'light.dome: "angles" needs a number for each of OFF, DIM, BRT',
    'control 15: it has no id',
    `control 16: ${'something in it does not have the form that docs/ADDING_AIRCRAFT.md and docs/CONTROL_MODEL.md show'}`,
    'elec.bat2: a dummy has no id, or it belongs to the controls',
  ])
  assert.deepEqual(rest, { size: [200, 100], plates: [], lines: [], texts: [], controls: [good], dummies: [] })
  assert.throws(() => checkBoard({} as Board, controls), /"size" must be \[width, height\] in mm/)
  assert.throws(() => checkBoard(board({ keys: [] } as Partial<Board>), controls), /unknown field "keys"/)
})

test('a lever covers its slot and every place of its head', () => {
  const flaps: Part = { id: 'fctl.flaps', at: [50, 50], size: [4, 40], look: 'lever', handle: [20, 10] }
  const stops = { UP: -20, 1: 0, FULL: 24 }
  assert.deepEqual(drawnOf({ ...flaps, stops }), [40, 25, 60, 79])
  assert.deepEqual(drawnOf(flaps), [40, 30, 60, 70])
  assert.deepEqual(touchOf({ ...flaps, stops }, 14, 3), [[40, 25, 60, 79]])
  assert.deepEqual(touchOf({ ...flaps, handle: [10, 10], stops }, 14, 3), [[43, 25, 57, 79]])

  const thrust: Part = { ...flaps, id: 'eng.thr1', stops: { 0: 20, 100: -20 } }
  assert.deepEqual(mistakes({ controls: [{ ...flaps, stops }] }), [])
  assert.deepEqual(mistakes({ controls: [flaps] }), [])
  assert.deepEqual(mistakes({ controls: [thrust] }), [])
  assert.deepEqual(mistakes({ controls: [{ ...flaps, stops: { UP: -20, FULL: 20 } }] }), [
    'fctl.flaps: "stops" needs a number for each of 1, UP, FULL',
  ])
  assert.deepEqual(mistakes({ controls: [{ ...thrust, stops: { IDLE: 20, FULL: -20 } }] }), [
    'eng.thr1: "stops" needs a number for each of two values or more',
  ])
  assert.deepEqual(mistakes({ controls: [{ ...thrust, stops: { 0: 50, 100: -20 } }] }), [
    'eng.thr1: it sticks out of the board',
  ])
})

test('parts and their places for a finger have room, and no control is there twice', () => {
  const close = 'it stands too close to elec.bat1, or its place for a finger does'
  // The drawings lie over each other.
  assert.deepEqual(mistakes({ controls: [key('elec.bat1', 20), key('elec.bat2', 37)] }), [`elec.bat2: ${close}`])
  assert.deepEqual(mistakes({ controls: [key('elec.bat1', 20)], dummies: [{ ...key('', 37), id: undefined }] }), [
    `dummy at 37,20: ${close}`,
  ])
  // Two small keys, 8 mm from centre to centre, where a finger needs 9.46 mm.
  const small = { size: [6, 6] as [number, number] }
  assert.deepEqual(mistakes({ controls: [key('elec.bat1', 20, small), key('elec.bat2', 28, small)] }), [
    `elec.bat2: ${close}`,
  ])
  assert.deepEqual(mistakes({ controls: [key('elec.bat1', 20, small), key('elec.bat2', 29.5, small)] }), [])
  assert.deepEqual(mistakes({ controls: [key('elec.bat1', 4, small)] }), [
    'elec.bat1: its place for a finger sticks out of the board',
  ])
  // A window only shows, so a place for a finger may lie over it.
  const window: Part = { id: 'elec.bat2', at: [28, 20], size: [6, 6], look: 'window' }
  assert.deepEqual(mistakes({ controls: [key('elec.bat1', 20, small), window] }), [])

  assert.deepEqual(mistakes({ controls: [key('elec.bat1', 20), key('elec.bat1', 60)] }), [
    'elec.bat1: it is on the board twice',
  ])
  const state = (name: string, x: number) => key('light.dome', x, { state: name })
  assert.deepEqual(mistakes({ controls: [state('OFF', 20), state('DIM', 60), state('OFF', 100)] }), [
    'light.dome "OFF": it is on the board twice',
  ])
  // Two windows in the same place that are never shown together.
  const when = (name: string): Part => ({ ...window, when: ['light.dome', name] })
  assert.deepEqual(mistakes({ controls: [when('OFF'), when('BRT')] }), [])
  assert.equal(mistakes({ controls: [when('OFF'), window] }).length, 1)
})

test('a part has a place for each thing a finger can do with it', () => {
  const places = (extra: Partial<Part>, positions = 0) =>
    touchOf({ id: 'x', at: [50, 50], size: [10, 10], look: 'key', ...extra }, 14, positions)
  assert.deepEqual(places({}), [[43, 43, 57, 57]])
  assert.deepEqual(places({ size: [20, 20] }), [[40, 40, 60, 60]])
  assert.deepEqual(places({ touch: [30, 16] }), [[35, 42, 65, 58]])
  // Left and right, or up and down, when there are more than two positions.
  assert.deepEqual(places({ look: 'knob' }, 2), [[43, 43, 57, 57]])
  assert.deepEqual(places({ look: 'knob' }, 3), [[36, 43, 64, 57]])
  assert.deepEqual(places({ look: 'toggle' }, 3), [[43, 36, 57, 64]])
  assert.deepEqual(places({ look: 'toggle', across: true }, 3), [[36, 43, 64, 57]])
  assert.deepEqual(places({ look: 'dial' }), [[36, 43, 64, 57]])
  assert.deepEqual(places({ look: 'dial', push: 'y' }), [[43, 43, 57, 57]])
  assert.deepEqual(places({ look: 'dial', touch: [16, 16] }), [[42, 42, 58, 58]])
  // The upper button of a spring-loaded switch, and the lower one.
  assert.deepEqual(places({ look: 'toggle', pair: 'y' }, 2), [
    [43, 36, 57, 50],
    [43, 50, 57, 64],
  ])
  // The knob for kHz, and the one around it for MHz.
  assert.deepEqual(places({ look: 'dial', ring: 'y' }), [
    [36, 50, 64, 64],
    [36, 36, 64, 50],
  ])
  // The altitude knob with 100 and 1000 above it.
  assert.deepEqual(places({ look: 'fcu', size: [30, 30], touch: [44, 34], ring: 'y' }), [
    [28, 35, 72, 67],
    [35, 21, 65, 35],
  ])
})
