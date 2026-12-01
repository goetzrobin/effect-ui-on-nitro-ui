/**
 * Makes realistic notes from a seed. The same seed always gives the same
 * notes, in Node, Hermes, or anywhere else, because it uses only integer
 * math and fixed word lists.
 */
import type { Note } from './types'

/** mulberry32: a small 32-bit generator. Returns numbers in [0, 1). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const COMMON = `the a to and of in for on with at from by about as into like through after over between out
against during without before under around among is was be have do say get make go know take see come
think look want give use find tell ask work seem feel try leave call need`.split(/\s+/)

const TOPICS = `meeting agenda notes plan project budget review design launch deadline client team call email
draft report invoice receipt travel flight hotel train ticket passport packing list grocery groceries
milk eggs bread coffee tea recipe dinner lunch breakfast pasta soup salad garden tomato seeds water
plants workout running training recovery sleep stretch knee shoulder doctor dentist appointment
pharmacy reminder birthday gift party wedding anniversary book reading chapter author quote idea
ideas journal week month year morning evening weekend holiday school class lecture exam homework
essay research paper experiment data analysis chart results summary question answer problem bug
fix release version feature backlog sprint retro standup roadmap goal goals habit habits money
savings rent bills insurance taxes car repair bike phone laptop backup password update music
playlist podcast movie series episode concert museum city walk hike trail mountain beach lake river
camera photo album family kids parents friends neighbor dog cat vet food walk park library
category categories concatenate catalog cathedral catch carrier career careful`.split(/\s+/)

const WORLD = `café naïve résumé Zürich München Straße Köln Malmö Ångström São Paulo Kraków Łódź İstanbul
Reykjavík ΑΘΗΝΑ λόγος Москва привет 東京 京都 서울 Ελλάδα façade jalapeño crème brûlée`.split(/\s+/)

function pick<T>(random: () => number, items: readonly T[]): T {
  return items[Math.floor(random() * items.length)]!
}

/** Topic words follow a rough Zipf curve, so a few words are common and most are rare. */
function topicWord(random: () => number): string {
  const r = random()
  return TOPICS[Math.floor(r * r * TOPICS.length)]!
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

function sentence(random: () => number, length: number): string {
  const parts: string[] = []
  for (let i = 0; i < length; i++) {
    const r = random()
    if (r < 0.45) parts.push(pick(random, COMMON))
    else if (r < 0.97) parts.push(topicWord(random))
    else parts.push(pick(random, WORLD))
  }
  if (random() < 0.3) parts.push(String(1 + Math.floor(random() * 31)))
  return capitalize(parts.join(' ')) + pick(random, ['.', '.', '.', '!', '?', ':'])
}

const START = Date.UTC(2023, 0, 1)
const SPAN = Date.UTC(2026, 11, 1) - START

export function generateNotes(count: number, seed = 1): Note[] {
  const random = seededRandom(seed)
  const notes: Note[] = []
  for (let i = 0; i < count; i++) {
    const titleLength = 1 + Math.floor(random() * 5)
    const title: string[] = []
    for (let w = 0; w < titleLength; w++) title.push(random() < 0.95 ? topicWord(random) : pick(random, WORLD))
    const sentences = 1 + Math.floor(random() * 6)
    const body: string[] = []
    for (let s = 0; s < sentences; s++) body.push(sentence(random, 4 + Math.floor(random() * 12)))
    notes.push({
      id: `note-${String(i + 1).padStart(6, '0')}`,
      title: capitalize(title.join(' ')),
      body: body.join(' '),
      // Whole minutes, so the value survives a round trip through any number type.
      updatedAt: START + Math.floor(random() * (SPAN / 60000)) * 60000,
    })
  }
  return notes
}
