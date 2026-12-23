import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stepsFrom, stepsPerNotch, valueAfter } from '../../src/ui/controls/steps.ts'

const speed = { min: 100, max: 399 }
const heading = { min: 0, max: 359, wrap: true }
const altitude = { min: 100, max: 49_000, step: 100 }

test('a short drag is exact and a long one gets faster, the more so the bigger the range', () => {
  const perNotch = (spec: object) => [1, 6, 7, 12, 13, 40].map((notch) => stepsPerNotch(spec, notch))
  assert.deepEqual(perNotch(speed), [1, 1, 5, 5, 20, 20])
  assert.deepEqual(perNotch(altitude), [1, 1, 5, 5, 50, 50])
  assert.deepEqual(perNotch({ min: 0, max: 60 }), [1, 1, 1, 1, 1, 1], 'small ranges stay exact')
  assert.deepEqual(perNotch({}), [1, 1, 5, 5, 10, 10], 'a range that is not known')
})

test('fast steps land on round numbers', () => {
  assert.equal(valueAfter(speed, 253, stepsFrom(speed, 253, 5)), 255)
  assert.equal(valueAfter(speed, 253, stepsFrom(speed, 253, -5)), 250)
  assert.equal(valueAfter(speed, 250, stepsFrom(speed, 250, 5)), 255)
  assert.equal(valueAfter(altitude, 5_300, stepsFrom(altitude, 5_300, 10)), 6_000)
  assert.equal(valueAfter(speed, 253, stepsFrom(speed, 253, 1)), 254, 'single steps stay single')
})

test('the ends of a range stop a turn, and a compass goes round', () => {
  assert.equal(stepsFrom(speed, 397, 5), 2)
  assert.equal(stepsFrom(speed, 399, 1), 0)
  assert.equal(stepsFrom(speed, 100, -1), 0)
  assert.equal(valueAfter(heading, 359, stepsFrom(heading, 359, 1)), 0)
  assert.equal(valueAfter(heading, 0, stepsFrom(heading, 0, -1)), 359)
  assert.equal(valueAfter(heading, 358, stepsFrom(heading, 358, 5)), 0)
})

test('decimal steps do not pick up rounding errors', () => {
  assert.equal(valueAfter({ min: 0, max: 40, step: 0.1 }, 0.2, 1), 0.3)
  assert.equal(valueAfter({ min: 27, max: 32, step: 0.01, decimals: 2 }, 29.92, 1), 29.93)
})
