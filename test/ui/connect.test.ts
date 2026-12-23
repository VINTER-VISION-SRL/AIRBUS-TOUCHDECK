import assert from 'node:assert/strict'
import { test } from 'node:test'
import { api, newPage, SIZES, useBrowser } from './harness.ts'

useBrowser()

const open = async (info: typeof api.info, size?: (typeof SIZES)[keyof typeof SIZES]) => {
  api.info = info
  const { page, problems, goto } = await newPage(size)
  await goto('/connect')
  await page.waitForFunction(() => !document.getElementById('hint')?.textContent?.startsWith('Looking'))
  return {
    page,
    hint: await page.locator('#hint').innerText(),
    async close() {
      await page.context().close()
      return problems
    },
  }
}

test('the connect page leads through three steps and shows the first address big, the others small', async () => {
  const urls = ['http://192.168.1.20:8320/', 'http://10.0.0.5:8320/', 'http://172.20.10.2:8320/']
  const { page, hint, close } = await open({ version: '0.1.0', mode: 'simulator', urls })
  assert.deepEqual(await page.locator('h2').allInnerTexts(), [
    'Use the same network',
    'Scan the code or type the address',
    'Add TouchDeck to the home screen for full screen',
  ])
  const links = page.locator('#addresses a')
  assert.deepEqual(await links.allInnerTexts(), urls)
  assert.deepEqual(await links.evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href)), urls)
  assert.match(hint, /If the large one does not work, try the others\.$/)
  const [big, small, last] = await page
    .locator('#addresses svg')
    .evaluateAll((all) => all.map((svg) => svg.getBoundingClientRect().width))
  assert(big && small && last)
  assert(big > 1.5 * small, `${big} and ${small}`)
  assert.equal(small, last)
  assert.equal(await page.getByText('mock').count(), 0)
  assert.deepEqual(await close(), [])
})

test('the code can be read: dark on light, with an empty border of four modules', async () => {
  const { page, close } = await open({ version: '0.1.0', mode: 'mock', urls: ['http://192.168.1.20:8320/'] })
  assert(await page.getByText('TouchDeck runs with a mock simulator.').isVisible())
  const svg = page.locator('#addresses svg')
  assert.match((await svg.getAttribute('viewBox')) ?? '', /^-4 -4 (33|37) \1$/)
  const colours = await svg.evaluate((el) => {
    const path = el.querySelector('path')
    return [getComputedStyle(el).backgroundColor, path && getComputedStyle(path).fill]
  })
  assert.deepEqual(colours, ['rgb(255, 255, 255)', 'rgb(0, 0, 0)'])
  assert.deepEqual(await close(), [])
})

test('without a network or without an answer the page says what to do', async () => {
  const none = await open({ version: '0.1.0', mode: 'simulator', urls: [] })
  assert.match(none.hint, /^This PC is not connected to a network\. Connect it/)
  assert.equal(await none.page.locator('#addresses a').count(), 0)
  assert.deepEqual(await none.close(), [])
  const failed = await open(null)
  assert.match(failed.hint, /^TouchDeck does not answer\. Check that it is still running/)
  await failed.close()
})

test('the connect page fits the screen of a tablet and of a phone', async () => {
  for (const size of [...Object.values(SIZES), { width: 360, height: 740 }]) {
    const urls = ['http://192.168.100.200:8320/', 'http://172.20.10.2:8320/']
    const { page, close } = await open({ version: '0.1.0', mode: 'simulator', urls }, size)
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    assert.equal(wide, 0, `${size.width} px`)
    assert.deepEqual(await close(), [])
  }
})
