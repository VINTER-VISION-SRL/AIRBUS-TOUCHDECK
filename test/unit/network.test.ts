import assert from 'node:assert/strict'
import type { NetworkInterfaceInfo } from 'node:os'
import { test } from 'node:test'
import { isAllowedHost, tabletUrls } from '../../src/server/network.ts'

const v4 = (address: string, more: { internal?: boolean; mac?: string } = {}): NetworkInterfaceInfo => ({
  address,
  netmask: '255.255.255.0',
  family: 'IPv4',
  mac: '3c:22:fb:01:02:03',
  internal: false,
  cidr: `${address}/24`,
  ...more,
})
const v6: NetworkInterfaceInfo = { ...v4('fe80::1'), family: 'IPv6', scopeid: 4 }

test('lists the likely address first and virtual adapters last', () => {
  const adapters = {
    'vEthernet (WSL (Hyper-V firewall))': [v6, v4('172.27.0.1')],
    'VirtualBox Host-Only Network': [v4('192.168.56.1')],
    'Ethernet 3': [v4('169.254.10.20')],
    'Work VPN': [v4('192.168.200.4')],
    'Loopback Pseudo-Interface 1': [v4('127.0.0.1', { internal: true })],
    utun7: [v4('10.8.0.2', { mac: '00:00:00:00:00:00' })],
    'Ethernet 2': [v4('10.0.0.7')],
    'Wi-Fi': [v6, v4('192.168.1.20')],
  }
  assert.deepEqual(tabletUrls(8320, adapters, 'DESKTOP-AB12'), [
    'http://192.168.1.20:8320',
    'http://10.0.0.7:8320',
    'http://169.254.10.20:8320',
    'http://172.27.0.1:8320',
    'http://192.168.56.1:8320',
    'http://192.168.200.4:8320',
    'http://10.8.0.2:8320',
    'http://desktop-ab12.local:8320',
  ])
})

test('writes the computer name the way a browser does', () => {
  const byName = (name: string) => tabletUrls(1, { 'Wi-Fi': [v4('192.168.1.20')] }, name).slice(1)
  assert.deepEqual(byName('Mac.local'), ['http://mac.local:1'])
  assert.deepEqual(byName('pc.example.org'), ['http://pc.local:1'])
  assert.deepEqual(byName('Răzvan-PC'), ['http://xn--rzvan-pc-z7a.local:1'])
  for (const unusable of ['', '.', 'a b']) assert.deepEqual(byName(unusable), [])
})

test('has no address while this computer is not on a network, so the page can say so', () => {
  assert.deepEqual(tabletUrls(1, {}, 'pc'), [])
  assert.deepEqual(tabletUrls(1, { lo: [v4('127.0.0.1', { internal: true })] }, 'pc'), [])
})

test('works with the real adapters of this computer', () => {
  for (const url of tabletUrls(8320)) assert.ok(isAllowedHost(new URL(url).host), url)
})

test('accepts the addresses and names of this computer', () => {
  const hosts = [
    'localhost',
    'localhost:8320',
    'LOCALHOST:8320',
    '127.0.0.1:8320',
    '192.168.1.20',
    '[::1]:8320',
    '[fe80::1]',
    'desktop-ab12',
    'DESKTOP-AB12:8320',
    'desktop-ab12.local:8320',
    'desktop-ab12.lan',
    'desktop-ab12.home',
    'desktop-ab12.fritz.box:8320',
  ]
  for (const host of hosts) assert.equal(isAllowedHost(host, 'DESKTOP-AB12'), true, host)
  assert.equal(isAllowedHost('pc.example.org', 'pc.example.org'), true)
  assert.equal(isAllowedHost('xn--rzvan-pc-z7a.local:8320', 'Răzvan-PC'), true)
})

test('refuses every other name', () => {
  const hosts = [
    undefined,
    '',
    ':8320',
    'evil.example',
    'evil.example:8320',
    'desktop-ab12.com',
    'desktop-ab12.local.evil.example',
    'desktop-ab12.evil.lan',
    'evil.desktop-ab12.local',
    'other-pc.local',
    'localhost.evil.example',
    '127.0.0.1.evil.example',
    '127.1',
    '2130706433',
    '0x7f000001',
    '[evil.example]',
    '[::1',
    '::1',
    '[]',
    'localhost:',
    'localhost:port',
    'localhost:8320:1',
    'localhost/',
    'user@localhost',
    'localhost evil.example',
    'localhost;script-src *',
    'localhost\nx',
    'localhost\n',
  ]
  for (const host of hosts) assert.equal(isAllowedHost(host, 'DESKTOP-AB12'), false, String(host))
  // A computer without a usable name must not open the door for names made of a suffix only.
  for (const host of ['', '.local', 'local', 'lan', '.fritz.box']) assert.equal(isAllowedHost(host, ''), false, host)
})
