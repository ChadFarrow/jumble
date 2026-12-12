// Real-app test: a bell note reaches Notifications through the Electron main
// relay pool (the web test, e2e-notify-bell.mjs, covers the bell button and
// the relay copy of the list). Fork-only script.
//
//   ELECTRON=true npx vite build --config vite.electron.config.ts
//   node scripts/fork/e2e-notify-bell-electron.mjs
//
// Two throwaway keys. A is a read-only npub login (it cannot publish or
// decrypt), so the test puts the bell list in A's local copy
// (forkNotifyPosts:<A> in localStorage). B publishes one top-level note and
// one reply to public relays (JUMBLE_E2E_RELAYS). Nothing uses Chad's keys.
// The dev app uses the jumble-dev data folder: the test clears its IndexedDB
// first and logs out (and removes the local bell copy) at the end.
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { finalizeEvent, generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import { SimplePool, useWebSocketImplementation } from 'nostr-tools/pool'
import WebSocket from 'ws'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const require = createRequire(path.join(REPO, 'package.json'))
const { _electron } = require('playwright-core')
const electronPath = require('electron')

const pkg = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8'))
const UA = `JumbleChad-e2e/${pkg.version} (+https://github.com/ChadFarrow/jumble)`
class UAWebSocket extends WebSocket {
  constructor(url, protocols) {
    super(url, protocols, { headers: { 'User-Agent': UA } })
  }
}
useWebSocketImplementation(UAWebSocket)

const RELAYS = (
  process.env.JUMBLE_E2E_RELAYS ??
  'wss://relay.primal.net/,wss://offchain.pub/,wss://relay.ditto.pub/'
).split(',')
const skA = generateSecretKey()
const skB = generateSecretKey()
const A = getPublicKey(skA)
const B = getPublicKey(skB)
const now = () => Math.floor(Date.now() / 1000)
const tag = Math.random().toString(36).slice(2, 8)
const pool = new SimplePool()

const results = []
const record = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail })
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`
  )
}
async function publishB(template) {
  const event = finalizeEvent({ tags: [], ...template }, skB)
  const settled = await Promise.allSettled(pool.publish(RELAYS, event))
  if (!settled.some((s) => s.status === 'fulfilled')) throw new Error('no relay took the event')
}

const launch = () =>
  _electron.launch({
    executablePath: electronPath,
    args: [
      REPO,
      '--mute-audio',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--disable-background-timer-throttling'
    ],
    cwd: REPO,
    env: { ...process.env, VITE_DEV_SERVER_URL: '' }
  })
let app = await launch()

const logs = []
let page
try {
  page = await app.firstWindow()
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`.slice(0, 300)))
  await page.waitForLoadState('domcontentloaded')

  await app.evaluate(
    async ({ BrowserWindow, ipcMain, shell, session }, { b }) => {
      shell.openExternal = async () => {}
      const w = BrowserWindow.getAllWindows()[0]
      w.setOpacity(0)
      w.setIgnoreMouseEvents(true)
      await session.defaultSession.clearStorageData({ storages: ['indexdb'] })
      // Count the bell REQs that go through the main relay pool.
      const bellSubs = (globalThis.__bellSubs = [])
      const subscribe = ipcMain._invokeHandlers.get('relay:subscribe')
      ipcMain._invokeHandlers.set('relay:subscribe', (e, subId, url, filters) => {
        if (filters.some((f) => f.authors?.includes(b) && f.kinds?.includes(1))) {
          bellSubs.push({ subId, url, filters, events: 0, eose: false, close: null })
        }
        return subscribe(e, subId, url, filters)
      })
      const send = w.webContents.send.bind(w.webContents)
      w.webContents.send = (ch, p) => {
        const s = p && typeof p === 'object' && bellSubs.find((x) => x.subId === p.subId)
        if (s) {
          if (ch === 'relay:sub:event') s.events++
          else if (ch === 'relay:sub:eose') s.eose = true
          else if (ch === 'relay:sub:close') s.close = p.reason ?? 'closed'
        }
        return send(ch, p)
      }
    },
    { b: B }
  )

  await page.evaluate(
    ({ pk, npub, b, since }) => {
      localStorage.setItem('accounts', JSON.stringify([{ pubkey: pk, signerType: 'npub', npub }]))
      localStorage.setItem('currentAccount', JSON.stringify({ pubkey: pk, signerType: 'npub' }))
      localStorage.setItem(
        `forkNotifyPosts:${pk}`,
        JSON.stringify({ updatedAt: since, items: [{ pubkey: b, since }] })
      )
    },
    { pk: A, npub: nip19.npubEncode(A), b: B, since: now() - 3600 }
  )
  await page.waitForTimeout(500)
  await page.reload()
  await page.waitForSelector('[title="Notifications"]', { timeout: 30000 })

  const t0 = Date.now()
  let bellSubs = []
  while (Date.now() - t0 < 20000) {
    bellSubs = await app.evaluate(() => globalThis.__bellSubs)
    if (bellSubs.length > 0) break
    await page.waitForTimeout(250)
  }
  record('bell REQ goes through the main relay pool', bellSubs.length > 0, {
    urls: bellSubs.map((s) => s.url)
  })

  // The timeline treats an event as new only when its created_at is after the
  // second of the EOSE (client.service.ts _subscribeTimeline): wait past it.
  await page.waitForTimeout(3000)
  const newNote = `electron bell note ${tag}`
  const replyNote = `electron bell reply ${tag}`
  await publishB({ kind: 1, created_at: now(), content: newNote })
  await publishB({
    kind: 1,
    created_at: now(),
    content: replyNote,
    tags: [['e', 'f'.repeat(64), '', 'reply']]
  })

  let unread = ''
  const t1 = Date.now()
  while (Date.now() - t1 < 30000) {
    unread = await page.title()
    if (/^\(\d+\+?\) /.test(unread)) break
    await page.waitForTimeout(500)
  }
  record('unread count shows the bell note', /^\(\d+\+?\) /.test(unread), unread)

  await page.evaluate(() => document.querySelector('[title="Notifications"]').click())
  const hasText = (text) => page.evaluate((t) => document.body.innerText.includes(t), text)
  let shown = false
  const t2 = Date.now()
  while (Date.now() - t2 < 30000 && !(shown = await hasText(newNote))) {
    await page.waitForTimeout(500)
  }
  record('bell note in Notifications', shown)
  record('row says "posted a new note"', await hasText('posted a new note'))
  record('reply not shown', !(await hasText(replyNote)))
  if (!shown) {
    console.log(
      'bell subs:',
      JSON.stringify(
        (await app.evaluate(() => globalThis.__bellSubs)).map(
          ({ url, events, eose, close, filters }) => ({
            url,
            events,
            eose,
            close,
            filters
          })
        )
      )
    )
  }

  // Second start (fast at start): keep IndexedDB, hold back every answer to
  // the bell REQs. The note can then only come from the saved copy.
  await app.close()
  app = await launch()
  page = await app.firstWindow()
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`.slice(0, 300)))
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(
    async ({ BrowserWindow, ipcMain, shell }, { b }) => {
      shell.openExternal = async () => {}
      const w = BrowserWindow.getAllWindows()[0]
      w.setOpacity(0)
      w.setIgnoreMouseEvents(true)
      const held = (globalThis.__heldBellSubs = new Set())
      const subscribe = ipcMain._invokeHandlers.get('relay:subscribe')
      ipcMain._invokeHandlers.set('relay:subscribe', (e, subId, url, filters) => {
        if (filters.some((f) => f.authors?.includes(b) && f.kinds?.includes(1))) held.add(subId)
        return subscribe(e, subId, url, filters)
      })
      const send = w.webContents.send.bind(w.webContents)
      w.webContents.send = (ch, p) => {
        if (String(ch).startsWith('relay:sub:') && p && held.has(p.subId)) return
        return send(ch, p)
      }
    },
    { b: B }
  )
  // The hooks are in place only after the first load: reload once.
  await page.reload()
  await page.waitForSelector('[title="Notifications"]', { timeout: 30000 })
  const t3 = Date.now()
  await page.evaluate(() => document.querySelector('[title="Notifications"]').click())
  let fast = false
  while (Date.now() - t3 < 15000 && !(fast = await hasText(newNote))) {
    await page.waitForTimeout(250)
  }
  const heldCount = await app.evaluate(() => globalThis.__heldBellSubs.size)
  record(
    'second start: bell note shows from the saved copy, relays held back',
    fast && heldCount > 0,
    {
      ms: Date.now() - t3,
      heldBellSubs: heldCount
    }
  )
} catch (e) {
  record('test ran to the end', false, e.message.split('\n')[0])
} finally {
  await page
    ?.evaluate((pk) => {
      localStorage.removeItem('accounts')
      localStorage.removeItem('currentAccount')
      localStorage.removeItem(`forkNotifyPosts:${pk}`)
    }, A)
    .catch(() => {})
  await page?.waitForTimeout(500).catch(() => {})
  await app.close().catch(() => {})
  pool.close(RELAYS)
  record('no page errors', logs.length === 0, logs.length ? logs : undefined)
  const failed = results.filter((r) => !r.ok).length
  console.log(`DONE ${results.length - failed}/${results.length} passed`)
  process.exitCode = failed ? 1 : 0
}
