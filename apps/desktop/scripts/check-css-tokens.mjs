#!/usr/bin/env node
// Light sensor: fails when feature CSS uses raw colors, font sizes, font weights
// or radii, animates every property, or reads a custom property nobody defines.
// Values must come from src/styles/tokens.css. A justified exception goes in the
// CSS itself, on the same line or the one above: `/* token-exception: reason */`.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const EXCLUDED_FILES = new Set(['styles/tokens.css', 'styles/fonts.css'])
const EXCEPTION = /token-exception:\s*\S/

const HEX_COLOR = /#[0-9a-fA-F]{3,8}\b/
const RGB_COLOR = /\brgba?\(/
const isRaw = (value) => value !== 'inherit' && !value.startsWith('var(')

/** Declaration checks: pattern, whether the value is a violation, message. */
const DECLARATIONS = [
  [/font-size:\s*([^;}]+)/, isRaw, 'raw font-size'],
  [/font-weight:\s*([^;}]+)/, isRaw, 'raw font-weight'],
  [/border-radius:\s*([^;}]+)/, (value) => value.split(/\s+/).some((part) => /^\d/.test(part) && part !== '0'), 'raw border-radius'],
  [/outline:\s*([^;}]+)/, (value) => /^2px solid var\(--focus\)/.test(value), 'raw focus ring (use --focus-ring, which pointer focus turns off)'],
  [/transition(?:-property)?:\s*([^;}]+)/, (value) => /\ball\b/.test(value), 'transition on every property'],
]

function collectFiles(dir, extensions, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) collectFiles(full, extensions, out)
    else if (extensions.some((extension) => entry.endsWith(extension))) out.push(full)
  }
  return out
}

const cssFiles = collectFiles(SRC_DIR, ['.css'])
const violations = []

// Custom properties can be set in any stylesheet or inline from a component.
const defined = new Set()
for (const file of [...cssFiles, ...collectFiles(SRC_DIR, ['.ts', '.tsx'])]) {
  const source = readFileSync(file, 'utf8')
  for (const [, name] of source.matchAll(/(--[a-z0-9-]+)['"]?\]?\s*:/g)) defined.add(name)
  for (const [, name] of source.matchAll(/setProperty\(\s*['"](--[a-z0-9-]+)/g)) defined.add(name)
}

for (const file of cssFiles) {
  const relPath = relative(SRC_DIR, file)
  const lines = readFileSync(file, 'utf8').split('\n')
  lines.forEach((line, index) => {
    const report = (message) => violations.push(`${relPath}:${index + 1}: ${message} — ${line.trim()}`)

    // A fallback (`var(--x, …)`) makes an undefined property intentional.
    for (const [, name, next] of line.matchAll(/var\((--[a-z0-9-]+)\s*([,)])/g)) {
      if (next === ')' && !defined.has(name)) report(`undefined token ${name}`)
    }

    if (EXCLUDED_FILES.has(relPath) || EXCEPTION.test(line) || EXCEPTION.test(lines[index - 1] ?? '')) return
    if (HEX_COLOR.test(line) || RGB_COLOR.test(line)) report('raw color')
    for (const [pattern, isViolation, message] of DECLARATIONS) {
      const match = pattern.exec(line)
      if (match && isViolation(match[1].trim())) report(message)
    }
  })
}

if (violations.length > 0) {
  console.error('check-css-tokens: values outside the design tokens:\n')
  for (const violation of violations) console.error(`  ${violation}`)
  console.error(`\n${violations.length} violation(s). Use the tokens in src/styles/tokens.css.`)
  process.exit(1)
}

console.log('check-css-tokens: ok')
