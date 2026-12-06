import { describe, expect, it } from 'vitest'
import { matchSnippets } from './match-snippets'

function ranges(text: string, word: string) {
  const found = []
  let index = text.indexOf(word)
  while (index >= 0) {
    found.push({ from: index, to: index + word.length })
    index = text.indexOf(word, index + word.length)
  }
  return found
}

describe('matchSnippets', () => {
  it('highlights every match of a short single line', () => {
    const text = '{{url}}/api/tags?tags=1'
    const snippets = matchSnippets(text, ranges(text, 'tags'))
    expect(snippets.hiddenMatches).toBe(0)
    expect(snippets.lines).toEqual([
      {
        parts: [
          { text: '{{url}}/api/', match: false },
          { text: 'tags', match: true },
          { text: '?', match: false },
          { text: 'tags', match: true },
          { text: '=1', match: false },
        ],
        clippedStart: false,
        clippedEnd: false,
      },
    ])
  })

  it('shows a window around the first match of a long line', () => {
    const text = `${'a'.repeat(100)}tags${'b'.repeat(300)}`
    const [line] = matchSnippets(text, ranges(text, 'tags'), { context: 10, maxLength: 40 }).lines
    expect(line.clippedStart).toBe(true)
    expect(line.clippedEnd).toBe(true)
    expect(line.parts).toEqual([
      { text: 'a'.repeat(10), match: false },
      { text: 'tags', match: true },
      { text: 'b'.repeat(26), match: false },
    ])
  })

  it('keeps the first lines and counts the matches left out', () => {
    const text = ['tags 1', 'none', 'tags 2', 'tags 3 tags', 'tags 4'].join('\n')
    const snippets = matchSnippets(text, ranges(text, 'tags'), { maxLines: 2 })
    expect(snippets.lines.map((line) => line.parts.map((part) => part.text).join(''))).toEqual(['tags 1', 'tags 2'])
    expect(snippets.hiddenMatches).toBe(3)
  })
})
