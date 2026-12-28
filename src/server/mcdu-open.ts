import { setTimeout as sleep } from 'node:timers/promises'
import { CommandError } from '../core/mapping.ts'
import type { Screens } from '../shared/mcdu.ts'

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
  /** Whether the aircraft is loaded, and whether its values say that it has no electrical power. */
  state?(): Pick<Screens, 'ready' | 'cold'>
}

interface Tools extends Cockpit {
  ask(question: string): Promise<Answer>
  /** Tells the tablets what happens now. */
  say(text: string): void
  wait?: (ms: number) => Promise<unknown>
}

export const FAILED = 'The pictures of the MCDU do not work. The TouchDeck window on the PC tells why.'
const WORDS: Record<string, string> = {
  missing: 'TouchDeck does not find the simulator on this PC.',
  behind: 'The simulator did not come to the front on the PC.',
  covered: 'Another window covers the simulator on the PC.',
  nothing: 'The simulator opened no window for this screen.',
  blank: 'The PC gives TouchDeck an empty picture of the simulator.',
  unseen: 'TouchDeck did not find the screen.',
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
  let [blank, searched, found] = [false, false, false]
  let missed: Failure | undefined

  const look = async () => {
    const { word, body } = await ask('look')
    if (word !== 'looked') throw new Failure(WORDS[word] ?? FAILED)
    blank = String(body) === 'blank'
  }

  const search = async () => {
    await look()
    // Twice, because a clock or a flashing light has another rhythm.
    for (let time = 0; time < 2; time++) {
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
    }
    searched = true
    const { body } = await ask('find')
    const places = [...String(body).matchAll(/^(\d+) (\S+) (\S+) (\d+) (\d+)$/gm)].map(
      ([line, id, x, y, near, all]) => {
        if (Number(near)) seen.push(line)
        return { id: id ?? '', x: Number(x), y: Number(y), near: Number(near), all: Number(all) }
      },
    )
    const clear = places.filter(({ near, all }) => near >= 10 && near >= all / 2).sort((a, b) => b.near - a.near)
    found ||= clear.length > 0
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

  /** Undefined without a place, or when the click there opened nothing. */
  const attempt = async (place: Awaited<ReturnType<typeof search>>) => {
    let id: string | undefined
    try {
      if (place) id = await take(place)
    } catch (error) {
      if ((error as Failure).cause !== 'nothing') throw error
      missed = error as Failure
    }
    return id
  }

  try {
    if (tap) return await take({ id: MAIN, ...tap })
    say('The PC looks for the screen.')
    // The first letters may only wipe a message from the screen. Then the second search finds it.
    const first = await attempt((await search()) ?? (await search()))
    if (first) return first
    say('The PC looks at one instrument after the other.')
    for await (const _ of views(unit)) {
      const id = await attempt(await search())
      if (id) return id
    }
    throw missed ?? new Failure(blank ? WORDS.blank : WORDS.unseen, { cause: blank ? 'blank' : 'unseen' })
  } catch (error) {
    // Keys that do not work are no dead end: the user can still tap the screen in the cockpit.
    const failure = error instanceof CommandError ? new Failure(error.text, { cause: 'unseen' }) : (error as Failure)
    failure.seen = [
      ...(searched && !found ? ['The key W changed nothing on any screen.'] : []),
      ...(seen.length ? [`Seen: ${seen.join(', ')}.`] : []),
      ...(failure.cause === 'nothing' ? ['If the simulator runs as administrator, TouchDeck must do so, too.'] : []),
    ].join(' ')
    if (failure.cause === 'unseen' || failure.cause === 'nothing') {
      await wait(SETTLE_MS)
      await look()
      const { word, body } = await ask('cockpit')
      if (word === 'cockpit') failure.picture = body
    }
    throw failure
  }
}
