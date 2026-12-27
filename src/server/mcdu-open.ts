import { setTimeout as sleep } from 'node:timers/promises'
import { CommandError } from '../core/mapping.ts'

/** What the helper on Windows says to a question. */
export interface Answer {
  word: string
  body: Buffer
}

/** What the search for a screen can do in the aircraft. */
export interface Cockpit {
  press(control: string): Promise<unknown>
  /** Shows one instrument after the other on the PC, and at the end the view from before. */
  views(unit: string): AsyncIterable<unknown>
}

interface Tools extends Cockpit {
  ask(question: string): Promise<Answer>
  /** Tells the tablets what happens now. */
  say(text: string): void
  wait?: (ms: number) => Promise<unknown>
}

export const FAILED = 'The pictures of the MCDU do not work. The TouchDeck window on the PC tells why.'
const WORDS: Record<string, string> = {
  missing: 'TouchDeck does not find the simulator on this PC. Start it and load a flight.',
  behind: 'The simulator did not come to the front on the PC. Click on it there, then try again.',
  covered: 'Another window covers the simulator on the PC. Move it away, then try again.',
  nothing: 'The simulator opened no window for this screen. If it runs as administrator, TouchDeck must do so too.',
  blank: 'The PC gives TouchDeck an empty picture of the simulator. Is the flight loaded, and is the window visible?',
  unseen: 'TouchDeck did not find the screen. Is the MCDU switched on, and does its screen show text?',
}

/** Why there is no screen, in words for the user. */
export class Failure extends Error {
  /** The cockpit as the PC shows it now, when it can help that the user taps the screen in it. */
  picture: Buffer | undefined
  /** What TouchDeck has seen, for the log. */
  seen = ''
}

/** The main window of the simulator, in the answers of the helper. */
const MAIN = '0'
/** Until a key is on the screen and in the next picture. */
const REACTION_MS = 400
/** Until the cockpit stands still after a change of the view. */
export const SETTLE_MS = 1_000

/**
 * Finds the screen of an MCDU and gives the window that shows it alone. Nobody knows where the screen is, so TouchDeck
 * types one letter and looks where it comes and goes. In the cockpit it does there what the simulator asks of a user:
 * it holds the right Alt key and clicks the screen.
 */
export async function openScreen(
  unit: string,
  tap: { x: number; y: number } | undefined,
  { ask, press, views, say, wait = sleep }: Tools,
): Promise<string> {
  const seen: string[] = []
  let blank = false

  const look = async () => {
    const { word, body } = await ask('look')
    if (word !== 'looked') throw new Failure(WORDS[word] ?? FAILED)
    blank = String(body) === 'blank'
  }

  const search = async () => {
    await look()
    await look()
    await press(`${unit}.w`)
    // One CLR takes back one letter. Without a letter it would write "CLR".
    try {
      await wait(REACTION_MS)
      await look()
    } finally {
      await press(`${unit}.clr`)
    }
    await wait(REACTION_MS)
    await look()
    const { body } = await ask('find')
    const places = [...String(body).matchAll(/^(\d+) (\S+) (\S+) (\d+) (\d+)$/gm)].map(
      ([line, id, x, y, near, all]) => {
        seen.push(line)
        return { id: id ?? '', x: Number(x), y: Number(y), near: Number(near), all: Number(all) }
      },
    )
    const clear = places.filter(({ near, all }) => near >= 10 && near >= all / 2).sort((a, b) => b.near - a.near)
    return clear.find(({ id }) => id !== MAIN) ?? clear[0]
  }

  const take = async ({ id, x, y }: { id: string; x: number; y: number }) => {
    if (id !== MAIN) return id
    say('The PC opens the screen.')
    const { word, body } = await ask(`pop ${x.toFixed(4)} ${y.toFixed(4)}`)
    if (word !== 'opened') throw new Failure(WORDS[word] ?? FAILED, { cause: word })
    await ask(`hide ${body}`)
    return String(body)
  }

  try {
    if (tap) return await take({ id: MAIN, ...tap })
    say('The PC looks for the screen.')
    // The first letter takes the place of a message on the screen. Only the second one comes and goes.
    const place = (await search()) ?? (await search())
    if (place) return await take(place)
    say('The PC looks at one instrument after the other.')
    for await (const _ of views(unit)) {
      const found = await search()
      if (found) return await take(found)
    }
    throw new Failure(blank ? WORDS.blank : WORDS.unseen, { cause: blank ? 'blank' : 'unseen' })
  } catch (error) {
    const failure = error instanceof CommandError ? new Failure(error.text) : (error as Failure)
    failure.seen = seen.join(', ')
    if (failure.cause === 'unseen' || failure.cause === 'nothing') {
      await wait(SETTLE_MS)
      await look()
      const { word, body } = await ask('cockpit')
      if (word === 'cockpit') failure.picture = body
    }
    throw failure
  }
}
