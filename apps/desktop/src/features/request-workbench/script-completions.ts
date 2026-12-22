import { autocompletion, snippet, snippetCompletion } from '@codemirror/autocomplete'
import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import { javascriptLanguage } from '@codemirror/lang-javascript'
import type { Extension } from '@codemirror/state'
import type { LanguageContextValue } from '../../shared/i18n/language-context'
import { completionTheme, floatingTooltips } from './codemirror-shared'
import { automaticSuggestionsEnabled } from './completion-shortcuts'
import {
  destructuredModule,
  memberChainBefore,
  moduleChainMembers,
  moduleMembers,
  moduleNameCompletions,
  requiredModules,
} from './script-modules'

export type ScriptPhase = 'pre' | 'post'

type Translate = LanguageContextValue['t']

const fn = (label: string, template: string, detail: string, info: string): Completion =>
  snippetCompletion(template, { label, detail, info, type: 'function' })

const prop = (label: string, detail: string, info: string): Completion => ({ label, detail, info, type: 'property' })

/** require is also available as al.require (spec 0128). Picking it reopens
 * the list inside the quotes with the available modules. */
const applyRequire = snippet("require('${}')")

const requireCompletion = (t: Translate): Completion => ({
  label: 'require',
  detail: '(name) → module',
  info: t('scripts.completion.require'),
  type: 'function',
  apply: applyRequire,
})

/** Members of al by dotted path. al.response exists only after a response (spec 0054). */
function membersOf(path: string, phase: ScriptPhase, t: Translate): Completion[] {
  switch (path) {
    case 'al':
      return [
        prop('request', t('scripts.completion.detail.request'), t('scripts.completion.request')),
        ...(phase === 'post' ? [prop('response', t('scripts.completion.detail.response'), t('scripts.completion.response'))] : []),
        prop('environment', t('scripts.completion.detail.environment'), t('scripts.completion.environment')),
        prop('collection', t('scripts.completion.detail.collection'), t('scripts.completion.collection')),
        prop('folder', t('scripts.completion.detail.folder'), t('scripts.completion.folder')),
        prop('variables', 'local', t('scripts.completion.variables')),
        prop('runtime', 'runtime', t('scripts.completion.runtime')),
        prop('info', t('scripts.completion.detail.info'), t('scripts.completion.info')),
        prop('console', 'console', t('scripts.completion.console')),
        fn(
          'test',
          "test('${name}', function () {\n  al.expect(${value}).toBe(${expected})\n})",
          '(name, fn)',
          t('scripts.completion.test'),
        ),
        fn(
          'expect',
          'expect(${value}).toBe(${expected})',
          '(value) → matchers',
          t('scripts.completion.expect'),
        ),
        prop('iteration', t('scripts.completion.detail.iteration'), t('scripts.completion.iteration')),
        prop('iterationData', t('scripts.completion.detail.iterationData'), t('scripts.completion.iterationData')),
        fn(
          'sendRequest',
          "sendRequest({ url: '${url}', method: '${GET}' })",
          '(options) → Promise<response>',
          t('scripts.completion.sendRequest'),
        ),
        prop('execution', t('scripts.completion.detail.execution'), t('scripts.completion.execution')),
        requireCompletion(t),
      ]
    case 'al.execution':
      return [
        ...(phase === 'pre' ? [fn('skipRequest', 'skipRequest()', '()', t('scripts.completion.execution.skipRequest'))] : []),
        fn('setNextRequest', "setNextRequest('${name}')", '(name)', t('scripts.completion.execution.setNextRequest')),
        fn('stopRun', 'stopRun()', '()', t('scripts.completion.execution.stopRun')),
        prop('location', 'array', t('scripts.completion.execution.location')),
      ]
    case 'al.request':
      return [
        prop('grpc', 'gRPC', t('scripts.completion.request.grpc')),
        prop('websocket', 'WebSocket', t('scripts.completion.request.websocket')),
        prop('url', 'string', t('scripts.completion.request.url')),
        prop('method', 'string', t('scripts.completion.request.method')),
        prop('body', 'string', t('scripts.completion.request.body')),
        prop('headers', 'headers', t('scripts.completion.request.headers')),
        fn('getUrl', 'getUrl()', '() → string', t('scripts.completion.request.getUrl')),
        fn('setUrl', 'setUrl(${url})', '(url)', t('scripts.completion.request.setUrl')),
        fn('getMethod', 'getMethod()', '() → string', t('scripts.completion.request.getMethod')),
        fn('setMethod', 'setMethod(${method})', '(method)', t('scripts.completion.request.setMethod')),
        fn('getBody', 'getBody()', '() → string', t('scripts.completion.request.getBody')),
        fn('setBody', 'setBody(${body})', '(body)', t('scripts.completion.request.setBody')),
        fn('json', 'json()', '() → any', t('scripts.completion.request.json')),
        fn('setJson', 'setJson(${value})', '(value)', t('scripts.completion.request.setJson')),
      ]
    case 'al.request.grpc':
      return [
        prop('service', 'string', t('scripts.completion.request.grpc.service')),
        prop('method', 'string', t('scripts.completion.request.grpc.method')),
        prop('message', 'JSON', t('scripts.completion.request.grpc.message')),
        prop('metadata', 'metadata', t('scripts.completion.request.grpc.metadata')),
      ]
    case 'al.request.websocket':
      return [
        prop('subprotocols', 'array', t('scripts.completion.request.websocket.subprotocols')),
        prop('message', 'string', t('scripts.completion.request.websocket.message')),
      ]
    case 'al.request.grpc.metadata':
    case 'al.request.headers':
      return [
        fn('get', "get('${name}')", '(name) → string', t('scripts.completion.headers.get')),
        fn('set', "set('${name}', '${value}')", '(name, value)', t('scripts.completion.headers.set')),
        fn('remove', "remove('${name}')", '(name)', t('scripts.completion.headers.remove')),
        fn('has', "has('${name}')", '(name) → boolean', t('scripts.completion.headers.has')),
        fn('toObject', 'toObject()', '() → object', t('scripts.completion.headers.toObject')),
        fn('setAll', 'setAll(${headers})', '(object)', t('scripts.completion.headers.setAll')),
        fn('removeAll', 'removeAll()', '()', t('scripts.completion.headers.removeAll')),
      ]
    case 'al.response.grpc':
      return phase === 'post'
        ? [
            prop('code', 'number', t('scripts.completion.response.grpc.code')),
            prop('codeName', 'string', t('scripts.completion.response.grpc.codeName')),
            prop('message', 'string', t('scripts.completion.response.grpc.message')),
            prop('trailers', 'array', t('scripts.completion.response.grpc.trailers')),
            prop('messages', 'array', t('scripts.completion.response.grpc.messages')),
          ]
        : []
    case 'al.response.websocket':
      return phase === 'post'
        ? [
            prop('closeCode', 'number', t('scripts.completion.response.websocket.closeCode')),
            prop('closeReason', 'string', t('scripts.completion.response.websocket.closeReason')),
            prop('closedBy', 'string', t('scripts.completion.response.websocket.closedBy')),
            prop('subprotocol', 'string', t('scripts.completion.response.websocket.subprotocol')),
            prop('sent', 'number', t('scripts.completion.response.websocket.sent')),
            prop('received', 'number', t('scripts.completion.response.websocket.received')),
            prop('messages', 'array', t('scripts.completion.response.websocket.messages')),
          ]
        : []
    case 'al.response':
      return phase === 'post'
        ? [
            prop('grpc', 'gRPC', t('scripts.completion.response.grpc')),
            prop('websocket', 'WebSocket', t('scripts.completion.response.websocket')),
            prop('status', 'number', t('scripts.completion.response.status')),
            prop('time', 'number', t('scripts.completion.response.time')),
            prop('statusText', 'string', t('scripts.completion.response.statusText')),
            prop('size', 'number', t('scripts.completion.response.size')),
            prop('url', 'string', t('scripts.completion.response.url')),
            prop('body', 'string', t('scripts.completion.response.body')),
            prop('headers', 'headers', t('scripts.completion.response.headers')),
            fn('text', 'text()', '() → string', t('scripts.completion.response.text')),
            fn('json', 'json()', '() → any', t('scripts.completion.response.json')),
          ]
        : []
    case 'al.response.headers':
      return phase === 'post' ? [fn('get', "get('${name}')", '(name) → string', t('scripts.completion.headers.get'))] : []
    case 'al.environment':
    case 'al.variables':
    case 'al.runtime':
    case 'al.collection':
    case 'al.folder':
      return [
        fn('get', "get('${name}')", '(name) → value', t('scripts.completion.scope.get')),
        fn('set', "set('${name}', ${value})", '(name, value)', t('scripts.completion.scope.set')),
        fn('has', "has('${name}')", '(name) → boolean', t('scripts.completion.scope.has')),
        fn('unset', "unset('${name}')", '(name)', t('scripts.completion.scope.unset')),
        fn('clear', 'clear()', '()', t('scripts.completion.scope.clear')),
        fn('toObject', 'toObject()', '() → object', t('scripts.completion.scope.toObject')),
        fn('replaceIn', 'replaceIn(${text})', '(text) → string', t('scripts.completion.scope.replaceIn')),
      ]
    case 'al.iteration':
      return [
        prop('index', 'number', t('scripts.completion.iteration.index')),
        prop('count', 'number', t('scripts.completion.iteration.count')),
      ]
    case 'al.iterationData':
      return [
        fn('get', "get('${name}')", '(name) → string', t('scripts.completion.iterationData.get')),
        fn('toObject', 'toObject()', '() → object', t('scripts.completion.iterationData.toObject')),
      ]
    case 'al.info':
      return [
        prop('phase', 'string', t('scripts.completion.info.phase')),
        prop('requestName', 'string', t('scripts.completion.info.requestName')),
        prop('iteration', 'number', t('scripts.completion.info.iteration')),
        prop('iterationCount', 'number', t('scripts.completion.info.iterationCount')),
      ]
    case 'al.console':
      return [
        fn('info', 'info(${message})', '(...args)', t('scripts.completion.console.info')),
        fn('warn', 'warn(${message})', '(...args)', t('scripts.completion.console.warn')),
        fn('error', 'error(${message})', '(...args)', t('scripts.completion.console.error')),
        fn('log', 'log(${message})', '(...args)', t('scripts.completion.console.log')),
      ]
    default:
      return []
  }
}

/** How far back the source looks for the member chain before the cursor. */
const CHAIN_LOOKBEHIND = 500

/** Inside the quotes of `require('…')` / `al.require('…')`. */
const REQUIRE_ARGUMENT = /(?<![\w$.])(?:al\s*\.\s*)?require\s*\(\s*['"`]([\w@:/.-]*)$/

/** Modules and their members: `require('|')`, `const { v4| } = require('uuid')`
 * and members of a variable bound to a bundled module (`_.`, `CryptoJS.enc.`,
 * `moment().`). `null` when the cursor is in none of these places; no
 * options for a module whose members are unknown (`npm:` packages). */
function moduleCompletions(context: CompletionContext, t: Translate): CompletionResult | null {
  const before = context.state.sliceDoc(Math.max(0, context.pos - CHAIN_LOOKBEHIND), context.pos)

  const argument = REQUIRE_ARGUMENT.exec(before)
  if (argument) return { from: context.pos - argument[1].length, options: moduleNameCompletions(t), validFor: /^[\w@:/.-]*$/ }

  const partial = /[\w$]*$/.exec(before)?.[0] ?? ''
  const destructured = destructuredModule(before, context.state.sliceDoc(context.pos, context.pos + CHAIN_LOOKBEHIND))
  if (destructured !== null) return { from: context.pos - partial.length, options: moduleMembers(destructured, t), validFor: /^[\w$]*$/ }

  const chain = memberChainBefore(before)
  if (!chain) return null
  const options = moduleChainMembers(chain.segments, requiredModules(context.state.sliceDoc(0, context.pos)), t)
  if (options === null) return null
  return { from: context.pos - chain.partial.length, options, validFor: /^[\w$]*$/ }
}

export function completionSource(phase: ScriptPhase, getTranslate: () => Translate) {
  return (context: CompletionContext): CompletionResult | null => {
    const t = getTranslate()
    const modules = moduleCompletions(context, t)
    if (modules) return modules.options.length > 0 ? modules : null

    const word = context.matchBefore(/[\w$.]*/)
    if (!word) return null
    const segments = word.text.split('.')
    const partial = segments.pop() ?? ''
    const path = segments.join('.')
    const from = word.to - partial.length

    if (path === '') {
      // No dot: offers `al` and `require` once at least one letter is typed,
      // or right away when the list is opened by the shortcut.
      if (partial === '' && !context.explicit) return null
      return {
        from,
        options: [{ label: 'al', type: 'variable', detail: 'Alcy', info: t('scripts.completion.al') }, requireCompletion(t)],
      }
    }

    const options = membersOf(path, phase, t)
    return options.length > 0 ? { from, options, validFor: /^\w*$/ } : null
  }
}

/** Add al completions alongside JavaScript suggestions; completionShortcutsExtension owns acceptance/toggling shortcuts. */
export function scriptCompletionExtension(phase: ScriptPhase, getTranslate: () => Translate): Extension {
  return [
    autocompletion({ icons: false, activateOnCompletion: (completion) => completion.apply === applyRequire && automaticSuggestionsEnabled() }),
    javascriptLanguage.data.of({ autocomplete: completionSource(phase, getTranslate) }),
    completionTheme,
    floatingTooltips(),
  ]
}
