import { isIPv4, isIPv6 } from 'node:net'
import { hostname, type NetworkInterfaceInfo, networkInterfaces } from 'node:os'
import { domainToASCII } from 'node:url'

/** Adapters of virtual machines, containers and VPNs. A tablet can rarely reach this PC through them. */
const VIRTUAL =
  /vethernet|wsl|hyper-v|virtualbox|vmware|docker|vpn|\btap|\btun|wireguard|nordlynx|tailscale|zerotier|hamachi/i

/** Lower comes first: home networks mostly use 192.168, some 10, few 172. */
function rank(adapter: string, { address, mac }: NetworkInterfaceInfo): number {
  // Tunnels have no hardware address.
  if (VIRTUAL.test(adapter) || /^[0:]+$/.test(mac)) return 5
  // The PC gave itself this address because no router answered.
  if (address.startsWith('169.254.')) return 4
  if (address.startsWith('192.168.')) return 0
  if (address.startsWith('10.')) return 1
  return /^172\.(1[6-9]|2\d|3[01])\./.test(address) ? 2 : 3
}

/** The computer's name as browsers write it, for example `desktop-ab12.local`. Empty when it cannot be in an address. */
const localName = (name: string) => (/^[^.]/.test(name) ? domainToASCII(`${name.split('.')[0]}.local`) : '')

/** Addresses for the tablet, the one that most likely works first. None while this PC is not on a network. */
export function tabletUrls(port: number, interfaces = networkInterfaces(), name = hostname()): string[] {
  const hosts = Object.entries(interfaces)
    .flatMap(([adapter, entries = []]) => entries.map((entry) => ({ ...entry, rank: rank(adapter, entry) })))
    .filter(({ family, internal }) => family === 'IPv4' && !internal)
    .sort((a, b) => a.rank - b.rank)
    .map(({ address }) => address)
  if (hosts.length === 0) return []
  return [...hosts, localName(name)].filter(Boolean).map((host) => `http://${host}:${port}`)
}

/**
 * Is this `Host` header an address of this PC? A web page on the internet can point its own name at this PC
 * (DNS rebinding), so names that others control are refused. The router names are a fixed list for the same
 * reason: anyone can register `<hostname>.<any top-level domain>`.
 */
export function isAllowedHost(header: string | undefined, name = hostname()): boolean {
  const [, v6, host = ''] = /^(?:\[([\da-f:.]+)\]|([\w.-]+))(?::\d{1,5})?$/.exec(header?.toLowerCase() ?? '') ?? []
  if (v6) return isIPv6(v6)
  if (host === 'localhost' || isIPv4(host)) return true
  const own = localName(name).replace(/\.local$/, '')
  const names = [name.toLowerCase(), own, ...['local', 'lan', 'home', 'fritz.box'].map((suffix) => `${own}.${suffix}`)]
  return own !== '' && names.includes(host)
}
