// Real-app test: a link pasted into the post editor loses its tracking
// parameters (src/lib/tracking-params.ts, called from
// src/components/PostEditor/PostTextarea/ClipboardAndDropHandler.ts).
// Fork-only script.
//
//   ELECTRON=true npx vite build --config vite.electron.config.ts
//   node scripts/fork/e2e-paste-clean.mjs
//
// Read-only npub login (no key, no signer), so it can never publish an event;
// the test never presses Post. Uses the jumble-dev data folder, and logs out
// and empties the editor at the end.
// The first cases paste through the real clipboard (webContents.paste(), as
// Cmd+V does), with the text/plain and text/html a browser copy puts there.
// Chad's clipboard is saved first and put back at the end. The other cases
// send a paste event with a DataTransfer.
//
// Env:
//   JUMBLE_E2E_NPUB  the account (default: ChadF)
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { nip19 } from 'nostr-tools'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const require = createRequire(path.join(REPO, 'package.json'))
const { _electron } = require('playwright-core')
const electronPath = require('electron')

const NPUB =
  process.env.JUMBLE_E2E_NPUB ?? 'npub177fz5zkm87jdmf0we2nz7mm7uc2e7l64uzqrv6rvdrsg8qkrg7yqx0aaq7'
const PK = nip19.decode(NPUB).data

const results = []
const record = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail })
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`
  )
}

// [name, pasted text, expected editor text]
const CLIPBOARD_CASES = [
  [
    'YouTube youtu.be: si goes, t stays',
    'https://youtu.be/70yU9bb9Mok?si=AbC-12_xY&t=42',
    'https://youtu.be/70yU9bb9Mok?t=42'
  ],
  [
    'utm_* link in a sentence',
    'Read this https://example.com/a?utm_source=newsletter&id=2&utm_medium=email today.',
    'Read this https://example.com/a?id=2 today.'
  ],
  [
    'a link with nothing to remove stays as pasted',
    'https://github.com/CodyTseng/jumble/blob/master/README.md?ref=main#readme',
    'https://github.com/CodyTseng/jumble/blob/master/README.md?ref=main#readme'
  ]
]
const EVENT_CASES = [
  [
    'youtube.com: v, list and t stay; si, feature and pp go',
    'https://www.youtube.com/watch?v=70yU9bb9Mok&si=AbC&list=PL123&t=95s&feature=shared&pp=ygUF',
    'https://www.youtube.com/watch?v=70yU9bb9Mok&list=PL123&t=95s'
  ],
  [
    'only tracking parameters: the bare link is left',
    'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=8f2a1b',
    'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC'
  ],
  [
    'two lines, two links',
    'https://x.com/jack/status/20?s=20&t=Ab12Cd\n(https://example.com/c?fbclid=IwAR0x).',
    'https://x.com/jack/status/20\n(https://example.com/c).'
  ],
  ['text with no link stays as pasted', 'utm_source=x is not a link', 'utm_source=x is not a link']
]

const app = await _electron.launch({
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

const logs = []
let page
let clipboardSaved = false
try {
  page = await app.firstWindow()
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`.slice(0, 300)))
  await page.waitForLoadState('domcontentloaded')

  const saved = await app.evaluate(async ({ BrowserWindow, clipboard, shell, ClipboardItem }) => {
    shell.openExternal = async () => {}
    const w = BrowserWindow.getAllWindows()[0]
    w.setOpacity(0)
    w.setIgnoreMouseEvents(true)
    globalThis.__savedClipboard = []
    for (const item of await clipboard.read()) {
      const data = {}
      for (const t of item.types) {
        try {
          data[t] = await item.getType(t)
        } catch {}
      }
      if (Object.keys(data).length) globalThis.__savedClipboard.push(new ClipboardItem(data))
    }
    return globalThis.__savedClipboard.length
  })
  clipboardSaved = true
  console.log(`clipboard saved (${saved} item(s))`)

  // Read-only npub login, stored as the app stores it.
  await page.evaluate(
    ({ pk, npub }) => {
      localStorage.setItem('accounts', JSON.stringify([{ pubkey: pk, signerType: 'npub', npub }]))
      localStorage.setItem('currentAccount', JSON.stringify({ pubkey: pk, signerType: 'npub' }))
    },
    { pk: PK, npub: NPUB }
  )
  // The app backs localStorage up to main 50 ms after a change and restores
  // a newer backup on reload: let it save the login first.
  await page.waitForTimeout(500)
  await page.reload()
  await page.waitForSelector('[title="New post"]', { timeout: 30000 })
  // A DOM click: Playwright's own click waits for animation frames, which an
  // invisible window may not give.
  await page.evaluate(() => document.querySelector('[title="New post"]').click())
  await page.waitForSelector('[role="dialog"] .ProseMirror', { timeout: 10000 })

  const editorText = () =>
    page.evaluate(() => {
      const ed = document.querySelector('[role="dialog"] .ProseMirror').editor
      return ed.getText({ blockSeparator: '\n' })
    })
  const resetEditor = () =>
    page.evaluate(() => {
      const ed = document.querySelector('[role="dialog"] .ProseMirror').editor
      ed.commands.clearContent()
      ed.commands.focus()
    })
  const waitForText = async (expected) => {
    let got = ''
    for (let i = 0; i < 40; i++) {
      got = await editorText()
      if (got === expected) break
      await page.waitForTimeout(50)
    }
    return got
  }

  for (const [name, pasted, expected] of CLIPBOARD_CASES) {
    await resetEditor()
    await app.evaluate(async ({ BrowserWindow, clipboard, ClipboardItem }, text) => {
      clipboard.clear()
      const html = text.replace(/https?:\/\/\S+/g, (u) => `<a href="${u}">${u}</a>`)
      await clipboard.write([new ClipboardItem({ 'text/plain': text, 'text/html': html })])
      BrowserWindow.getAllWindows()[0].webContents.paste()
    }, pasted)
    const got = await waitForText(expected)
    record(`clipboard paste: ${name}`, got === expected, got === expected ? undefined : { got })
  }

  for (const [name, pasted, expected] of EVENT_CASES) {
    await resetEditor()
    await page.evaluate((text) => {
      const el = document.querySelector('[role="dialog"] .ProseMirror')
      const data = new DataTransfer()
      data.setData('text/plain', text)
      el.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
      )
    }, pasted)
    const got = await waitForText(expected)
    record(`paste event: ${name}`, got === expected, got === expected ? undefined : { got })
  }

  await resetEditor()
} catch (e) {
  record('test ran to the end', false, e.message.split('\n')[0])
} finally {
  if (clipboardSaved) {
    await app
      .evaluate(async ({ clipboard }) => {
        clipboard.clear()
        const saved = globalThis.__savedClipboard ?? []
        if (saved.length) await clipboard.write(saved)
        return saved.length
      })
      .then((n) => record('clipboard put back', true, { items: n }))
      .catch((e) => record('clipboard put back', false, e.message))
  }
  await page
    ?.evaluate(() => {
      localStorage.removeItem('accounts')
      localStorage.removeItem('currentAccount')
    })
    .catch(() => {})
  await page?.waitForTimeout(500).catch(() => {})
  await app.close().catch(() => {})
  record('no page errors', logs.length === 0, logs.length ? logs : undefined)
  const failed = results.filter((r) => !r.ok).length
  console.log(`DONE ${results.length - failed}/${results.length} passed`)
  process.exitCode = failed ? 1 : 0
}
