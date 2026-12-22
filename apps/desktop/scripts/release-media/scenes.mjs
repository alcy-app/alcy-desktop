// One scene per highlight in `src/features/updates/release-highlights.ts`; the
// name is the image's. A still returns nothing; an animation returns its frames,
// and the one at `poster` is what people who prefer reduced motion see.

const settle = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms))

/** Opens the store collection and its orders folder, which sits right below it. */
async function expandStore(page) {
  for (const index of [0, 1]) {
    await page.waitFor('.collections-toggle')
    await page.evaluate(`document.querySelectorAll('.collections-toggle')[${index}].click()`)
    await settle(80)
  }
}

/** Opens the demo recording in the bottom panel, whose first tab is the recorder. */
async function openHar(page) {
  await page.click('.rw-statusbar-console')
  await page.click('.console-panel-tabs [role="tab"]')
  // Start, save, open.
  await page.click('.har-command-bar button:nth-of-type(3)')
  await page.waitFor('.har-table-row')
  await settle(400)
  await page.evaluate(`document.querySelectorAll('.ui-toast').forEach((toast) => { toast.style.display = 'none' })`)
}

/** Collects screenshots with how long each one stays on screen. */
function recorder(page) {
  const frames = []
  return {
    frames,
    async hold(ms) {
      frames.push({ image: await page.screenshot(), ms })
    },
  }
}

/** Captures have no pointer, so gestures draw their own. */
async function showPointer(page, x, y) {
  await page.evaluate(`(() => {
    let cursor = document.getElementById('demo-pointer')
    if (!cursor) {
      cursor = document.createElement('div')
      cursor.id = 'demo-pointer'
      cursor.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M4 2v15l4-3.6 2.7 6 2.9-1.3-2.7-5.9H16z" fill="#fff" stroke="#111216" stroke-width="1.4" stroke-linejoin="round"/></svg>'
      cursor.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;pointer-events:none'
      document.body.append(cursor)
    }
    cursor.style.transform = 'translate(${x - 4}px, ${y - 2}px)'
  })()`)
}

const easeInOut = (step) => (step < 0.5 ? 2 * step * step : 1 - (-2 * step + 2) ** 2 / 2)

export const SCENES = {
  async 'new-look'(page) {
    await expandStore(page)
    await page.click('.rw-endpoint-action')
    await page.waitFor('.rw-response-summary')
    await settle()
  },

  async 'command-palette'(page, language) {
    await expandStore(page)
    const { frames, hold } = recorder(page)
    await hold(900)
    await page.press('Control', 'Shift', 'p')
    await page.waitFor('.command-palette')
    await settle()
    await hold(1100)
    for (const character of language === 'pt-BR' ? 'pedido' : 'order') {
      await page.type(character)
      await settle(60)
      await hold(130)
    }
    const poster = frames.length - 1
    frames[poster].ms = 1000
    await page.press('ArrowDown')
    await settle(80)
    await hold(350)
    await page.press('ArrowDown')
    await settle(80)
    await hold(800)
    await page.press('Enter')
    await settle()
    await hold(1900)
    return { frames, poster }
  },

  async 'floating-panels'(page) {
    await expandStore(page)
    await openHar(page)

    const { frames, hold } = recorder(page)
    const header = JSON.parse(await page.evaluate(`(() => {
      const { left, top, width } = document.querySelector('.console-panel-header').getBoundingClientRect()
      return JSON.stringify({ x: Math.round(left + width * 0.6), y: Math.round(top + 14) })
    })()`))
    const drag = async (from, to, steps) => {
      await page.pointer([{ type: 'pointerMove', ...from }, { type: 'pointerDown', button: 0 }])
      for (let step = 1; step <= steps; step += 1) {
        const progress = easeInOut(step / steps)
        const at = { x: Math.round(from.x + (to.x - from.x) * progress), y: Math.round(from.y + (to.y - from.y) * progress) }
        await page.pointer([{ type: 'pointerMove', ...at }])
        await showPointer(page, at.x, at.y)
        await settle(40)
        await hold(55)
      }
      await page.pointer([{ type: 'pointerUp', button: 0 }])
      await settle(120)
    }

    await showPointer(page, header.x, header.y)
    await hold(900)
    const middle = { x: header.x - 90, y: 190 }
    await drag(header, middle, 12)
    await hold(800)
    await drag(middle, { x: middle.x + 150, y: 300 }, 12)
    await hold(1900)
    return { frames, poster: frames.length - 1 }
  },

  async 'find-replace'(page) {
    await page.press('Control', 'Shift', 'f')
    await page.waitFor('.fr-form')
    await page.click('.fr-input input, .fr-input textarea')
    await page.type('AUR-1020')
    await page.press('Enter')
    await page.waitFor('.fr-results-list')
    await page.click('.fr-scope-tabs [role="tab"]:nth-of-type(2)')
    await settle(400)
  },

  async 'har-viewer'(page) {
    await openHar(page)
    await page.click('.har-table-row', '/api/session')
    await page.click('.har-inspector-tabs [role="tab"]:nth-of-type(2)')
    await settle()
  },

  async 'mcp-server'(page) {
    await page.press('Control', ',')
    await page.waitFor('[role="dialog"]')
    await page.click('[role="dialog"] button', 'Agent')
    await page.waitFor('.settings-mcp[data-state="running"]')
    await page.evaluate(`document.querySelector('.settings-mcp').scrollIntoView({ block: 'start' })`)
    await settle(400)
  },
}
