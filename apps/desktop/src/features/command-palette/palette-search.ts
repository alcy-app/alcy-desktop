import { normalizeSearch } from '../../shared/search-text'

export interface Searchable {
  label: string
  /** Everything else that finds the item: path, address, synonyms. */
  keywords: string
}

interface IndexedItem<T> {
  item: T
  label: string
  keywords: string
}

/** Folded once when the palette opens, so typing only compares strings. */
export type SearchIndex<T> = IndexedItem<T>[]

export function buildSearchIndex<T extends Searchable>(items: T[]): SearchIndex<T> {
  return items.map((item) => ({ item, label: normalizeSearch(item.label), keywords: normalizeSearch(item.keywords) }))
}

const NO_MATCH = -1
const EXACT = 0
const PREFIX = 1
const WORD_START = 2
const INSIDE = 3
/** Words found apart rank below any label holding the whole query. */
const SPLIT_WORDS = 4
const KEYWORDS_ONLY = 5

function labelRank(label: string, text: string): number {
  if (label === text) return EXACT
  let at = label.indexOf(text)
  if (at < 0) return NO_MATCH
  if (at === 0) return PREFIX
  for (; at > 0; at = label.indexOf(text, at + 1)) {
    if (!/[\p{L}\p{N}]/u.test(label[at - 1])) return WORD_START
  }
  return INSIDE
}

/** Lower is better. Every word has to appear somewhere; the label counts more than the keywords. */
function rank({ label, keywords }: IndexedItem<unknown>, query: string, words: string[]): number {
  const whole = labelRank(label, query)
  if (whole !== NO_MATCH) return whole
  let total = 0
  for (const word of words) {
    const inLabel = labelRank(label, word)
    if (inLabel === NO_MATCH && !keywords.includes(word)) return NO_MATCH
    total += inLabel === NO_MATCH ? KEYWORDS_ONLY : inLabel
  }
  return SPLIT_WORDS + total / words.length
}

/** Matches from best to worst; ties go to the shorter label, then to the order of the index. */
export function searchItems<T>(index: SearchIndex<T>, rawQuery: string): T[] {
  const query = normalizeSearch(rawQuery)
  if (query === '') return []
  const words = query.split(/\s+/)
  const matches: { item: T; rank: number; length: number }[] = []
  for (const entry of index) {
    const score = rank(entry, query, words)
    if (score !== NO_MATCH) matches.push({ item: entry.item, rank: score, length: entry.label.length })
  }
  return matches.sort((a, b) => a.rank - b.rank || a.length - b.length).map((match) => match.item)
}

export interface LabelPart {
  text: string
  match: boolean
}

/** Splits a label into matched and unmatched parts, comparing the way the search does. */
export function highlightParts(label: string, rawQuery: string): LabelPart[] {
  const query = normalizeSearch(rawQuery)
  if (query === '') return [{ text: label, match: false }]
  // Folding can change the length, so every folded unit remembers its character.
  const characters = [...label]
  const source: number[] = []
  let folded = ''
  characters.forEach((character, index) => {
    const text = /\s/.test(character) ? ' ' : normalizeSearch(character)
    folded += text
    for (let unit = 0; unit < text.length; unit += 1) source.push(index)
  })
  const matched = new Set<number>()
  for (const word of folded.includes(query) ? [query] : query.split(/\s+/)) {
    const at = folded.indexOf(word)
    if (at >= 0) for (let unit = at; unit < at + word.length; unit += 1) matched.add(source[unit])
  }
  const parts: LabelPart[] = []
  characters.forEach((character, index) => {
    const match = matched.has(index)
    const last = parts.at(-1)
    if (last?.match === match) last.text += character
    else parts.push({ text: character, match })
  })
  return parts
}
