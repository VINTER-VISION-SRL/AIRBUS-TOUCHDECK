import qrcode from 'qrcode-generator'
import { h } from './dom.ts'

const SVG = 'http://www.w3.org/2000/svg'

/** The code as SVG elements, because the page allows no `data:` images. */
function qrCode(text: string): SVGElement {
  const code = qrcode(0, 'M')
  code.addData(text)
  code.make()
  const size = code.getModuleCount()
  let path = ''
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (code.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`
  const svg = document.createElementNS(SVG, 'svg')
  // Cameras need an empty border of four modules around the code.
  svg.setAttribute('viewBox', `-4 -4 ${size + 8} ${size + 8}`)
  svg.setAttribute('shape-rendering', 'crispEdges')
  svg.setAttribute('aria-hidden', 'true')
  const dark = document.createElementNS(SVG, 'path')
  dark.setAttribute('d', path)
  svg.append(dark)
  return svg
}

async function show(hint: HTMLElement, addresses: HTMLElement) {
  const response = await fetch('/api/info').catch(() => undefined)
  if (!response?.ok) {
    hint.textContent = 'TouchDeck does not answer. Check that it is still running on this PC, then reload this page.'
    return
  }
  const { mode, urls } = (await response.json()) as { mode: string; urls: string[] }
  hint.textContent = urls.length
    ? `Point the camera of the tablet at the code and open the link.${urls.length > 1 ? ' If the large one does not work, try the others.' : ''}`
    : 'This PC is not connected to a network. Connect it to your network, then reload this page.'
  addresses.replaceChildren(...urls.map((url) => h('a', { href: url }, qrCode(url), url)))
  if (mode === 'mock')
    hint.before(
      h('p', {}, 'TouchDeck runs with a mock simulator. The tablet shows an example aircraft, not your flight.'),
    )
}

const [hint, addresses] = ['hint', 'addresses'].map((id) => document.getElementById(id))
if (hint && addresses) void show(hint, addresses)
