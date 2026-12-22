import { CompletionContext } from '@codemirror/autocomplete'
import type { CompletionResult } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { translate, type Language, type TranslationKey } from '../../shared/i18n/translations'
import { completionSource, type ScriptPhase } from './script-completions'

/** `|` marks the cursor; without it the cursor is at the end. */
function contextAt(text: string, explicit = false): CompletionContext {
  const cursor = text.includes('|') ? text.indexOf('|') : text.length
  const state = EditorState.create({ doc: text.replace('|', '') })
  return new CompletionContext(state, cursor, explicit)
}

const translator = (language: Language) => (key: TranslationKey) => translate(language, key)
const english = translator('en')

function complete(text: string, phase: ScriptPhase, explicit = false): CompletionResult | null {
  return completionSource(phase, () => english)(contextAt(text, explicit))
}

const labels = (result: CompletionResult | null) => result?.options.map((option) => option.label) ?? []

describe('completionSource', () => {
  it('suggests al and require after the first letter', () => {
    expect(labels(complete('a', 'pre'))).toEqual(['al', 'require'])
  })

  it('suggests nothing when no text has been entered', () => {
    expect(complete('', 'pre')).toBeNull()
  })

  it('offers al and require on an empty word when opened by the shortcut', () => {
    expect(labels(complete('', 'pre', true))).toEqual(['al', 'require'])
  })

  it('offers skipping the send only before it', () => {
    expect(labels(complete('al.execution.', 'pre'))).toEqual(['skipRequest', 'setNextRequest', 'stopRun', 'location'])
    expect(labels(complete('al.execution.', 'post'))).toEqual(['setNextRequest', 'stopRun', 'location'])
  })

  it('lists al members, including response in post-response scripts', () => {
    const runnerMembers = ['test', 'expect', 'iteration', 'iterationData', 'sendRequest', 'execution', 'require']
    const scopes = ['environment', 'collection', 'folder', 'variables', 'runtime', 'info']
    expect(labels(complete('al.', 'pre'))).toEqual(['request', ...scopes.slice(0, 3), ...scopes.slice(3), 'console', ...runnerMembers])
    expect(labels(complete('al.', 'post'))).toEqual(['request', 'response', ...scopes.slice(0, 3), ...scopes.slice(3), 'console', ...runnerMembers])
  })

  it('completes get and set in variable scopes', () => {
    for (const scope of ['environment', 'collection', 'folder', 'variables', 'runtime']) {
      expect(labels(complete(`al.${scope}.`, 'pre'))).toEqual(['get', 'set', 'has', 'unset', 'clear', 'toObject', 'replaceIn'])
    }
  })

  it('completes nested members and replaces only the text after the last dot', () => {
    const result = complete('al.request.hea', 'pre')

    expect(result?.from).toBe('al.request.'.length)
    expect(labels(result)).toContain('headers')
    expect(labels(complete('al.request.headers.', 'pre'))).toEqual(['get', 'set', 'remove', 'has', 'toObject', 'setAll', 'removeAll'])
  })

  it('offers al.response methods only in post-response scripts', () => {
    expect(labels(complete('al.response.', 'post'))).toEqual(['grpc', 'websocket', 'status', 'time', 'statusText', 'size', 'url', 'body', 'headers', 'text', 'json'])
    expect(complete('al.response.', 'pre')).toBeNull()
  })

  it('completes WebSocket request and response fields', () => {
    expect(labels(complete('al.request.websocket.', 'pre'))).toEqual(['subprotocols', 'message'])
    expect(labels(complete('al.response.websocket.', 'post'))).toContain('closeCode')
    expect(complete('al.response.websocket.', 'pre')).toBeNull()
  })

  it('completes gRPC message, metadata and status fields', () => {
    expect(labels(complete('al.request.grpc.', 'pre'))).toEqual(['service', 'method', 'message', 'metadata'])
    expect(labels(complete('al.request.grpc.metadata.', 'pre'))).toContain('set')
    expect(labels(complete('al.response.grpc.', 'post'))).toEqual(['code', 'codeName', 'message', 'trailers', 'messages'])
    expect(complete('al.response.grpc.', 'pre')).toBeNull()
  })

  it('suggests nothing for an unknown path', () => {
    expect(complete('foo.', 'pre')).toBeNull()
  })

  it('lists the bundled modules inside require quotes', () => {
    const modules = ['lodash', 'crypto-js', 'moment', 'uuid', 'npm:']
    expect(labels(complete("const _ = require('", 'pre'))).toEqual(modules)
    expect(labels(complete("const _ = al.require(\"lo", 'pre'))).toEqual(modules)
    expect(complete("const _ = require('lo", 'pre')?.from).toBe("const _ = require('".length)
    expect(complete("x.require('", 'pre')).toBeNull()
  })

  it('lists the members of a variable bound to a bundled module', () => {
    expect(labels(complete("const _ = require('lodash')\n_.", 'pre'))).toContain('chunk')
    expect(labels(complete("const uuid = al.require('uuid')\nuuid.", 'post'))).toContain('v4')
    const result = complete("const CryptoJS = require('crypto-js')\nCryptoJS.SHA", 'pre')
    expect(result?.from).toBe("const CryptoJS = require('crypto-js')\nCryptoJS.".length)
    expect(labels(result)).toContain('SHA256')
  })

  it('follows nested namespaces, calls and return types', () => {
    const crypto = "const CryptoJS = require('crypto-js')\n"
    expect(labels(complete(`${crypto}CryptoJS.enc.`, 'pre'))).toContain('Base64')
    expect(labels(complete(`${crypto}CryptoJS.enc.Base64.`, 'pre'))).toEqual(['stringify', 'parse'])
    expect(labels(complete(`${crypto}CryptoJS.HmacSHA256(body, 'k').`, 'pre'))).toContain('toString')
    expect(labels(complete(`${crypto}CryptoJS.AES.encrypt('a', key).`, 'pre'))).toContain('ciphertext')

    const moment = "const moment = require('moment')\n"
    expect(labels(complete(`${moment}moment().`, 'pre'))).toContain('format')
    expect(labels(complete(`${moment}moment().add(1, 'day')\n  .startOf('day').`, 'pre'))).toContain('toISOString')
    expect(labels(complete(`${moment}moment.`, 'pre'))).toContain('duration')
    expect(labels(complete(`${moment}moment.duration(2, 'h').`, 'pre'))).toContain('humanize')
  })

  it('lists members of a module required inline', () => {
    expect(labels(complete("require('uuid').", 'pre'))).toContain('v4')
    expect(labels(complete("al.require('crypto-js').enc.", 'pre'))).toContain('Utf8')
  })

  it('offers the exports inside a destructuring require', () => {
    expect(labels(complete("const { | } = require('uuid')", 'pre', true))).toContain('v4')
    expect(labels(complete("const { v4, va| } = require('uuid')", 'pre'))).toContain('validate')
    expect(labels(complete("const { v4: | } = require('uuid')", 'pre', true))).not.toContain('v1')
  })

  it('suggests nothing for unknown members or npm packages', () => {
    expect(complete("const _ = require('lodash')\n_.chunk.", 'pre')).toBeNull()
    expect(complete("const dayjs = require('npm:dayjs@1.11.13')\ndayjs.", 'pre')).toBeNull()
    expect(complete("const moment = require('moment')\nmoment.format().", 'pre')).toBeNull()
  })

  it('keeps suggesting al members', () => {
    expect(labels(complete("const _ = require('lodash')\nal.environment.", 'pre'))).toContain('get')
  })

  it('uses the current language for module names and members', () => {
    let t = english
    const source = completionSource('pre', () => t)
    const option = (text: string, label: string) => source(contextAt(text))?.options.find((item) => item.label === label)

    expect(option("require('", 'uuid')).toMatchObject({ detail: 'bundled', info: 'uuid 8.3.2 generates and validates UUIDs.' })
    expect(option("require('uuid').", 'v4')?.info).toBe('Random UUID.')

    t = translator('pt-BR')

    expect(option("require('", 'uuid')).toMatchObject({ detail: 'embutido', info: 'uuid 8.3.2: geração e validação de UUIDs.' })
    expect(option("require('uuid').", 'v4')?.info).toBe('UUID aleatório.')
  })
})
