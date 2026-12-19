// Real-app test: a bell note reaches Notifications through the Electron main
// relay pool (the web test, e2e-notify-bell.mjs, covers the bell button and
// the relay copy of the list). Fork-only script.
//
//   ELECTRON=true npx vite build --config vite.electron.config.ts
//   node scripts/fork/e2e-notify-bell-electron.mjs
//
// Two throwaway keys. A is a read-only npub login (it cannot publish or
// decrypt), so the test puts the bell list in A's local copy
// (forkNotifyPosts:<A> in localStorage). B's top-level note and reply go to a
// relay on this machine, and so does every relay URL of the app
// (local-relay.mjs): nothing reaches a public relay. Nothing uses Chad's keys.
// The dev app runs with a throwaway data folder.
import { finalizeEvent, generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import { launchDevApp, makeProfile, startLocalRelay } from './local-relay.mjs'

const relay = await startLocalRelay()
const profile = makeProfile()
const skA = generateSecretKey()
const skB = generateSecretKey()
const A = getPublicKey(skA)
const B = getPublicKey(skB)
const now = () => Math.floor(Date.now() / 1000)
const tag = Math.random().toString(36).slice(2, 8)

const results = []
const record = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail })
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`
  )
}
const publishB = (template) => relay.add(finalizeEvent({ tags: [], ...template }, skB))

const launch = () =>
  launchDevApp({
    relay,
    profile,
    args: [
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--disable-background-timer-throttling'
    ]
  })
let app = await launch()

const logs = []
let page
try {
  page = await app.firstWindow()
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`.slice(0, 300)))
  await page.waitForLoadState('domcontentloaded')

  await app.evaluate(
    ({ BrowserWindow, ipcMain, shell }, { b }) => {
      shell.openExternal = async () => {}
      const w = BrowserWindow.getAllWindows()[0]
      w.setOpacity(0)
      w.setIgnoreMouseEvents(true)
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
  // The app asked for its public relays, and the local relay answered.
  record('public relay names reach the local relay', relay.hosts.has('relay.primal.net'), {
    hosts: [...relay.hosts]
  })

  // The timeline treats an event as new only when its created_at is after the
  // second of the EOSE (client.service.ts _subscribeTimeline): wait past it.
  await page.waitForTimeout(3000)
  const newNote = `electron bell note ${tag}`
  const replyNote = `electron bell reply ${tag}`
  publishB({ kind: 1, created_at: now(), content: newNote })
  publishB({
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
  await app.close().catch(() => {})
  await relay.close()
  profile.remove()
  record('no page errors', logs.length === 0, logs.length ? logs : undefined)
  const failed = results.filter((r) => !r.ok).length
  console.log(`DONE ${results.length - failed}/${results.length} passed`)
  process.exitCode = failed ? 1 : 0
}
