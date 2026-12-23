import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseClientMessage, readKnown } from '../../src/server/messages.ts'

const cmd = { type: 'cmd', n: 1, epoch: 2, id: 'elec.bat1', op: 'set', value: 'AUTO' }

test('accepts every message a tablet may send', () => {
  const messages = [
    cmd,
    { ...cmd, value: 12.5 },
    { ...cmd, value: '' },
    { ...cmd, value: 'x'.repeat(32) },
    { ...cmd, id: 'x'.repeat(64) },
    { ...cmd, n: 0, epoch: 0 },
    { ...cmd, n: Number.MAX_SAFE_INTEGER },
    { type: 'cmd', n: 1, epoch: 2, id: 'elec.idg1', op: 'press' },
    { type: 'cmd', n: 1, epoch: 2, id: 'fcu.hdg', op: 'inc', count: 1 },
    { type: 'cmd', n: 1, epoch: 2, id: 'fcu.hdg', op: 'dec', count: 100 },
    { type: 'select', key: 'a320neo' },
    { type: 'select', key: null },
    { type: 'debug', on: true },
    { type: 'debug', on: false },
    { type: 'mock', aircraft: 'a320neo' },
    { type: 'mock', aircraft: null },
  ]
  for (const message of messages) assert.deepEqual(parseClientMessage(JSON.stringify(message)), message)
})

test('refuses commands with a missing, wrong, oversized or extra field', () => {
  const { n, epoch, id, op, ...rest } = cmd
  const malformed = [
    { ...rest, epoch, id, op },
    { ...rest, n, id, op },
    { ...rest, n, epoch, op },
    { ...rest, n, epoch, id },
    ...[-1, 1.5, '1', null, true, [1], 2 ** 53].map((wrong) => ({ ...cmd, n: wrong })),
    ...[-1, 1.5, '2', null, {}].map((wrong) => ({ ...cmd, epoch: wrong })),
    ...[7, null, ['elec.bat1'], 'x'.repeat(65)].map((wrong) => ({ ...cmd, id: wrong })),
    ...['toString', 'SET', '', null, 0, ['set']].map((wrong) => ({ ...cmd, op: wrong })),
    ...[null, true, {}, [], ['AUTO'], 'x'.repeat(33)].map((wrong) => ({ ...cmd, value: wrong })),
    ...[0, -1, 101, 1.5, '3', null].map((wrong) => ({ ...cmd, count: wrong })),
    { ...cmd, extra: 1 },
    { ...cmd, constructor: 1 },
  ]
  for (const message of malformed)
    assert.equal(parseClientMessage(JSON.stringify(message)), null, JSON.stringify(message))
  // These cannot be written with JSON.stringify.
  assert.equal(parseClientMessage('{"type":"cmd","n":1,"epoch":2,"id":"a","op":"set","value":1e999}'), null)
  assert.equal(parseClientMessage('{"type":"cmd","n":1,"epoch":2,"id":"a","op":"set","__proto__":{"value":1}}'), null)
})

test('refuses the other messages when a field is wrong', () => {
  const malformed = [
    { type: 'select' },
    { type: 'select', key: 1 },
    { type: 'select', key: 'x'.repeat(65) },
    { type: 'debug' },
    { type: 'debug', on: 1 },
    { type: 'debug', on: 'true' },
    { type: 'debug', on: true, n: 1 },
    { type: 'mock' },
    { type: 'mock', aircraft: 7 },
    { type: 'mock', aircraft: 'x'.repeat(65) },
  ]
  for (const message of malformed)
    assert.equal(parseClientMessage(JSON.stringify(message)), null, JSON.stringify(message))
})

test('tells a malformed message from something that is no TouchDeck message', () => {
  const foreign = [
    '',
    'hello',
    '{',
    '{"type":"debug","on":true',
    'null',
    '1',
    '"cmd"',
    '[]',
    '[{"type":"debug","on":true}]',
    '{}',
    '{"type":null}',
    '{"type":["cmd"]}',
    '{"type":"CMD"}',
    '{"type":"hello"}',
    '{"type":"toString"}',
    '{"type":"__proto__"}',
    '{"type":"constructor"}',
  ]
  for (const json of foreign) {
    assert.equal(readKnown(json), null, json)
    assert.equal(parseClientMessage(json), null, json)
  }
  assert.deepEqual(readKnown('{"type":"cmd","n":7}'), { type: 'cmd', n: 7 })
})
