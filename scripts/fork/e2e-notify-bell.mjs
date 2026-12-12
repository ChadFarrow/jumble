// Fork e2e: the notification bell, in the web build and headless Chrome.
//
//   npx vite build --outDir <dir>   (the web build; do not overwrite dist/ if you need it)
//   JUMBLE_E2E_WEB_DIR=<dir> node scripts/fork/e2e-notify-bell.mjs
//
// Two throwaway keys: A is logged in (nsec in a temporary Chrome profile), B
// posts. Nothing uses Chad's keys. B's notes and A's bell list (kind 30078,
// NIP-44 to A itself) go to public relays (JUMBLE_E2E_RELAYS, default: the
// app's big relays that answer from the Mac mini).
// Checks: bell on, the list on the relay, a new top-level note of B in the
// unread count and in Notifications (not B's reply, not B's note from before
// the bell window), the bell and the note after a browser restart, the bell
// from the relay copy alone, bell off.
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { finalizeEvent, generateSecretKey, getPublicKey, nip19, nip44 } from 'nostr-tools'
import { SimplePool, useWebSocketImplementation } from 'nostr-tools/pool'
import { chromium } from 'playwright-core'
import WebSocket from 'ws'

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
const UA = `JumbleChad-e2e/${pkg.version} (+https://github.com/ChadFarrow/jumble)`
class UAWebSocket extends WebSocket {
  constructor(url, protocols) {
    super(url, protocols, { headers: { 'User-Agent': UA } })
  }
}
useWebSocketImplementation(UAWebSocket)

const WEB_DIR = process.env.JUMBLE_E2E_WEB_DIR
if (!WEB_DIR) throw new Error('Set JUMBLE_E2E_WEB_DIR to a web build folder')
const PORT = Number(process.env.JUMBLE_E2E_PORT ?? 4180)
const BASE = `http://localhost:${PORT}`
const RELAYS = (
  process.env.JUMBLE_E2E_RELAYS ??
  'wss://relay.primal.net/,wss://offchain.pub/,wss://relay.ditto.pub/'
).split(',')
const CHROME =
  process.env.JUMBLE_E2E_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PROFILE = join(
  process.env.TMPDIR ?? tmpdir(),
  `chrome-${process.env.CLAUDE_CODE_SESSION_ID ?? process.pid}-bell`
)
const D_TAG = 'jumble-notify-posts'

const skA = generateSecretKey()
const skB = generateSecretKey()
const A = getPublicKey(skA)
const B = getPublicKey(skB)
const now = () => Math.floor(Date.now() / 1000)
const tag = Math.random().toString(36).slice(2, 8)
const pool = new SimplePool()
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function publishB(template) {
  const event = finalizeEvent({ tags: [], ...template }, skB)
  const settled = await Promise.allSettled(pool.publish(RELAYS, event))
  const okCount = settled.filter((s) => s.status === 'fulfilled').length
  if (okCount === 0) throw new Error(`no relay took ${template.kind}`)
  return event
}

async function bellListOnRelay() {
  const events = await pool.querySync(RELAYS, { kinds: [30078], authors: [A], '#d': [D_TAG] })
  const latest = events.sort((a, b) => b.created_at - a.created_at)[0]
  if (!latest) return null
  const key = nip44.getConversationKey(skA, A)
  return JSON.parse(nip44.decrypt(latest.content, key)).items.map((i) => i.pubkey)
}

async function launch() {
  return chromium.launchPersistentContext(PROFILE, {
    executablePath: CHROME,
    headless: true,
    args: ['--mute-audio', '--disable-features=MacAppCodeSignClone'],
    viewport: { width: 1280, height: 900 }
  })
}

const bell = (page) => page.locator('[data-testid="notify-bell"]')
// A first start can show a dialog (for example the system notification
// prompt). Log its text and close it, so it does not cover the bell.
async function closeDialogs(page) {
  for (let i = 0; i < 3; i++) {
    const dialog = page.locator('[role="dialog"], [role="alertdialog"]').first()
    if ((await dialog.count()) === 0) return
    console.log('dialog:', (await dialog.innerText()).replace(/\s+/g, ' ').slice(0, 160))
    await page.keyboard.press('Escape')
    await sleep(500)
  }
}
async function openProfile(page) {
  await page.goto(`${BASE}/users/${nip19.npubEncode(B)}`)
  await bell(page).waitFor({ timeout: 30_000 })
  await sleep(1500)
  await closeDialogs(page)
}
async function waitPressed(page, value, timeout = 20_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if ((await bell(page).getAttribute('aria-pressed')) === String(value)) return true
    await sleep(250)
  }
  return false
}
async function openNotifications(page) {
  await page.goto(`${BASE}/?page=notifications`)
}
async function waitText(page, text, timeout = 40_000) {
  try {
    await page.getByText(text, { exact: false }).first().waitFor({ timeout })
    return true
  } catch {
    return false
  }
}

// vite itself (not npx), so the kill below stops the server.
const preview = spawn(
  new URL('../../node_modules/.bin/vite', import.meta.url).pathname,
  ['preview', '--outDir', WEB_DIR, '--port', String(PORT), '--strictPort', '--host', 'localhost'],
  { stdio: 'ignore' }
)
let context
try {
  await sleep(2500)
  rmSync(PROFILE, { recursive: true, force: true })

  await publishB({
    kind: 0,
    created_at: now(),
    content: JSON.stringify({ name: `Bell Test ${tag}` })
  })
  const oldNote = `old bell note ${tag}`
  await publishB({ kind: 1, created_at: now() - 3 * 86400, content: oldNote })

  context = await launch()
  let page = context.pages()[0] ?? (await context.newPage())
  await page.goto(BASE)
  await page.evaluate(
    ({ pubkey, nsec }) => {
      localStorage.setItem('accounts', JSON.stringify([{ pubkey, signerType: 'nsec', nsec }]))
      localStorage.setItem('currentAccount', JSON.stringify({ pubkey, signerType: 'nsec' }))
    },
    { pubkey: A, nsec: nip19.nsecEncode(skA) }
  )
  // Saved tabs from before the bell (upstream's four, no 'posts', no fork
  // flag): the app must add 'posts' to All and the Posts tab once.
  await page.evaluate(() => {
    localStorage.setItem(
      'notificationTabs',
      JSON.stringify([
        {
          id: 'all',
          label: 'All',
          filters: [
            'mentions',
            'replies',
            'likes',
            'quotes',
            'reposts',
            'zaps',
            'highlights',
            'pollResponses'
          ]
        },
        {
          id: 'mentions',
          label: 'Mentions',
          filters: ['mentions', 'replies', 'quotes', 'highlights']
        },
        { id: 'reactions', label: 'Reactions', filters: ['likes', 'reposts', 'pollResponses'] },
        { id: 'zaps', label: 'Zaps', filters: ['zaps'] }
      ])
    )
    localStorage.setItem('notificationTabsVersion', '3')
    localStorage.removeItem('forkNotificationPostsTabAdded')
  })
  await sleep(500)

  // 1. Bell on.
  await openProfile(page)
  check('bell is off at first', await waitPressed(page, false, 5_000))
  await bell(page).click()
  check('bell turns on', await waitPressed(page, true))
  await sleep(2000)
  const listOn = await bellListOnRelay()
  check('bell list on the relay holds B (encrypted)', !!listOn?.includes(B), JSON.stringify(listOn))
  await page.screenshot({ path: join(WEB_DIR, '..', 'bell-on.png') })

  // 2. A new note of B reaches the unread count and the list; a reply does not.
  await page.goto(BASE)
  await sleep(3000)
  const newNote = `new bell note ${tag}`
  const replyNote = `reply bell note ${tag}`
  await publishB({ kind: 1, created_at: now(), content: newNote })
  await publishB({
    kind: 1,
    created_at: now(),
    content: replyNote,
    tags: [['e', 'f'.repeat(64), '', 'reply']]
  })
  let unread = ''
  const end = Date.now() + 30_000
  while (Date.now() < end) {
    unread = await page.title()
    if (/^\(\d+\+?\) /.test(unread)) break
    await sleep(500)
  }
  check('unread count shows the new note', /^\(\d+\+?\) /.test(unread), unread)
  await openNotifications(page)
  check('new note in Notifications', await waitText(page, newNote))
  check('row says "posted a new note"', await waitText(page, 'posted a new note', 5_000))
  check('reply of B not shown', !(await waitText(page, replyNote, 3_000)))
  check('note from before the bell window not shown', !(await waitText(page, oldNote, 1_000)))
  await page.screenshot({ path: join(WEB_DIR, '..', 'bell-notifications.png') })
  const postsTab = page.getByText('Posts', { exact: true }).first()
  check('Posts tab exists', (await postsTab.count()) > 0)

  const savedTabs = await page.evaluate(() => JSON.parse(localStorage.getItem('notificationTabs')))
  check(
    'saved tabs got posts in All and the Posts tab',
    savedTabs.find((t) => t.id === 'all')?.filters.includes('posts') &&
      savedTabs.some((t) => t.id === 'posts')
  )

  // Phone width (CDP device emulation): the profile row with the bell does
  // not overflow, and the bell is a 24 px target at least.
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    mobile: true
  })
  await openProfile(page)
  const phone = await page.evaluate(() => {
    const b = document.querySelector('[data-testid="notify-bell"]').getBoundingClientRect()
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      bell: [Math.round(b.width), Math.round(b.height)],
      bellInView: b.left >= 0 && b.right <= window.innerWidth
    }
  })
  check(
    'phone width: no overflow, bell in view and at least 24x24',
    phone.scrollWidth <= phone.clientWidth &&
      phone.bellInView &&
      phone.bell[0] >= 24 &&
      phone.bell[1] >= 24,
    JSON.stringify(phone)
  )
  await page.screenshot({ path: join(WEB_DIR, '..', 'bell-phone.png') })
  await cdp.send('Emulation.clearDeviceMetricsOverride')

  // 3. Restart the browser: bell and note stay.
  await context.close()
  context = await launch()
  page = context.pages()[0] ?? (await context.newPage())
  await openNotifications(page)
  check('new note in Notifications after restart', await waitText(page, newNote))
  await openProfile(page)
  check('bell still on after restart', await waitPressed(page, true))

  // 4. The relay copy alone restores the bell (as on another device).
  await page.evaluate((pubkey) => localStorage.removeItem(`forkNotifyPosts:${pubkey}`), A)
  await page.reload()
  await bell(page).waitFor({ timeout: 30_000 })
  check('bell restored from the relay copy', await waitPressed(page, true, 30_000))

  // 5. Bell off: the list on the relay empties and the note leaves Notifications.
  await bell(page).click()
  check('bell turns off', await waitPressed(page, false))
  await sleep(2000)
  const listOff = await bellListOnRelay()
  check('bell list on the relay is empty', Array.isArray(listOff) && listOff.length === 0)
  await openNotifications(page)
  await sleep(5000)
  check('note gone from Notifications after bell off', !(await waitText(page, newNote, 3_000)))
} finally {
  if (context) await context.close().catch(() => {})
  rmSync(PROFILE, { recursive: true, force: true })
  preview.kill('SIGTERM')
  pool.close(RELAYS)
}

const failed = results.filter((r) => !r.ok).length
console.log(
  `${failed === 0 ? 'E2E: PASS' : 'E2E: FAIL'} (${results.length - failed}/${results.length})`
)
process.exit(failed === 0 ? 0 : 1)
