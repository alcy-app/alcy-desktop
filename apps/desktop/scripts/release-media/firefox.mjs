// Drives the Firefox installed on the machine through WebDriver BiDi, the
// protocol it ships with: no browser automation library is involved.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const KEYS = { Control: '\uE009', Shift: '\uE008', Enter: '\uE007', Escape: '\uE00C', ArrowDown: '\uE015' }

/** `cache` must be a folder in the repository: a sandboxed Firefox does not see the system's temporary one. */
export async function launchFirefox(cache) {
  mkdirSync(cache, { recursive: true })
  const profile = mkdtempSync(join(cache, 'firefox-'))
  // Captures show the app, never the animations of whoever runs the script.
  writeFileSync(join(profile, 'user.js'), 'user_pref("ui.prefersReducedMotion", 1);\nuser_pref("ui.caretBlinkTime", 0);\n')
  const browser = spawn('firefox', ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', '0', 'about:blank'])
  const address = await new Promise((resolve, reject) => {
    let log = ''
    const timer = setTimeout(() => reject(new Error(`Firefox did not start:\n${log}`)), 15_000)
    browser.stderr.on('data', (chunk) => {
      log += chunk
      const match = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(log)
      if (!match) return
      clearTimeout(timer)
      resolve(match[1])
    })
    browser.on('error', reject)
    browser.on('exit', () => reject(new Error(`Firefox closed:\n${log}`)))
  }).catch((error) => {
    browser.kill()
    rmSync(profile, { recursive: true, force: true })
    throw error
  })

  const socket = new WebSocket(`${address}/session`)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  let nextId = 0
  const pending = new Map()
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data)
    const call = pending.get(message.id)
    if (!call) return
    pending.delete(message.id)
    if (message.type === 'error') call.reject(new Error(`${call.method}: ${message.error} ${message.message}`))
    else call.resolve(message.result)
  })
  const send = (method, params) =>
    new Promise((resolve, reject) => {
      const id = (nextId += 1)
      pending.set(id, { resolve, reject, method })
      socket.send(JSON.stringify({ id, method, params }))
    })
  await send('session.new', { capabilities: {} })

  return {
    openPage: (options) => openPage(send, options),
    async close() {
      socket.close()
      const exited = new Promise((resolve) => browser.once('exit', resolve))
      browser.kill()
      await exited
      rmSync(profile, { recursive: true, force: true })
    },
  }
}

/** A fresh window with its own storage: background tabs are not painted, so tabs cannot run side by side. `preload` runs before the page scripts, with `argument`. */
async function openPage(send, { url, width, height, scale, preload, argument }) {
  const { userContext } = await send('browser.createUserContext', {})
  const { context } = await send('browsingContext.create', { type: 'window', userContext })
  await send('browsingContext.setViewport', { context, viewport: { width, height }, devicePixelRatio: scale })
  await send('script.addPreloadScript', { contexts: [context], functionDeclaration: `() => { (${preload})(${JSON.stringify(argument)}) }` })
  await send('browsingContext.navigate', { context, url, wait: 'complete' })

  const evaluate = async (source) => {
    const { type, result, exceptionDetails } = await send('script.evaluate', { target: { context }, expression: source, awaitPromise: true })
    if (type === 'exception') throw new Error(`${exceptionDetails.text}\n${source}`)
    return result.value
  }
  const keys = (actions) => send('input.performActions', { context, actions: [{ type: 'key', id: 'keyboard', actions }] })
  const pointer = (actions) => send('input.performActions', { context, actions: [{ type: 'pointer', id: 'mouse', actions }] })

  return {
    evaluate,
    pointer,
    async waitFor(selector) {
      const deadline = Date.now() + 15_000
      while (!(await evaluate(`document.querySelector(${JSON.stringify(selector)}) !== null`))) {
        if (Date.now() > deadline) throw new Error(`"${selector}" did not show up:\n${await evaluate('document.body.innerText.slice(0, 600)')}`)
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    },
    async screenshot() {
      const { data } = await send('browsingContext.captureScreenshot', { context })
      return Buffer.from(data, 'base64')
    },
    /** `page.press('Control', 'Shift', 'P')`: holds the first keys while hitting the last. */
    async press(...names) {
      const values = names.map((name) => KEYS[name] ?? name)
      await keys([...values.map((value) => ({ type: 'keyDown', value })), ...values.toReversed().map((value) => ({ type: 'keyUp', value }))])
    },
    async type(text) {
      await keys([...text].flatMap((value) => [{ type: 'keyDown', value }, { type: 'keyUp', value }]))
    },
    /** Presses the element's center; `text` picks one among equals. */
    async click(selector, text = '') {
      await this.waitFor(selector)
      const center = await evaluate(`(() => {
        const found = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) => element.textContent.includes(${JSON.stringify(text)}))
        if (!found) throw new Error('nothing to click: ' + ${JSON.stringify(`${selector} ${text}`)})
        found.scrollIntoView({ block: 'nearest' })
        const { left, top, width, height } = found.getBoundingClientRect()
        return JSON.stringify({ x: Math.round(left + width / 2), y: Math.round(top + height / 2) })
      })()`)
      await pointer([{ type: 'pointerMove', ...JSON.parse(center) }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }])
    },
    async close() {
      await send('browser.removeUserContext', { userContext })
    },
  }
}
