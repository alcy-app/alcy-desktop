import type { EditorSearchRange } from '../request-workbench/editor-search'

export interface SnippetPart {
  text: string
  match: boolean
}

export interface SnippetLine {
  parts: SnippetPart[]
  /** Text cut before or after the window shown. */
  clippedStart: boolean
  clippedEnd: boolean
}

export interface MatchSnippets {
  lines: SnippetLine[]
  /** Matches on lines left out. */
  hiddenMatches: number
}

interface SnippetOptions {
  maxLines: number
  /** Characters kept before the first match of a line. */
  context: number
  /** Longest window shown per line. */
  maxLength: number
}

const DEFAULT_OPTIONS: SnippetOptions = { maxLines: 3, context: 40, maxLength: 160 }

/**
 * Short excerpts of the lines holding the matches, each a window around its
 * first match, so a long body or script shows only what was found.
 */
export function matchSnippets(text: string, matches: readonly EditorSearchRange[], options: Partial<SnippetOptions> = {}): MatchSnippets {
  const { maxLines, context, maxLength } = { ...DEFAULT_OPTIONS, ...options }
  const lines: SnippetLine[] = []
  let shown = 0
  let index = 0
  while (index < matches.length && lines.length < maxLines) {
    const first = matches[index]
    const lineStart = first.from === 0 ? 0 : text.lastIndexOf('\n', first.from - 1) + 1
    const newline = text.indexOf('\n', first.from)
    const lineEnd = newline < 0 ? text.length : newline
    const start = Math.max(lineStart, first.from - context)
    const end = Math.min(Math.max(lineEnd, Math.min(first.to, start + maxLength)), start + maxLength)

    const parts: SnippetPart[] = []
    let position = start
    while (index < matches.length && matches[index].from < Math.max(end, lineEnd)) {
      const match = matches[index]
      index += 1
      if (match.from >= end) continue
      shown += 1
      if (match.from > position) parts.push({ text: text.slice(position, match.from), match: false })
      const matchEnd = Math.min(match.to, end)
      parts.push({ text: text.slice(Math.max(match.from, position), matchEnd), match: true })
      position = matchEnd
    }
    if (position < end) parts.push({ text: text.slice(position, Math.min(end, lineEnd)), match: false })
    lines.push({ parts: parts.filter((part) => part.text.length > 0), clippedStart: start > lineStart, clippedEnd: end < lineEnd })
  }
  return { lines, hiddenMatches: matches.length - shown }
}
