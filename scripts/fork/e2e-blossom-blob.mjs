// Real-app test: a Blossom URL with no file extension
// (https://<server>/<sha256>) shows as a picture in a dev (unpackaged)
// Electron run. Fork-only script.
//
//   ELECTRON=true npx vite build --config vite.electron.config.ts
//   node scripts/fork/e2e-blossom-blob.mjs
//
// It opens a real note: by default ChadF's onlyboosts note of 2026-12-06 with
// https://podtards.com/8d8ad548…3fdf (an image/webp blob on Chad's Haven
// Blossom server), which showed only as a link before (src/lib/blossom-blob.ts,
// src/components/BlossomBlob). The blob must load as an <img>; the note's .png
// banner must still load; its episode link (a web page) must stay a link.
//
// Needs the internet (relays and the Blossom server). No login: it sends REQs
// only and can never publish. Uses the jumble-dev data folder. The window is
// invisible and click-through.
//
// Env: JUMBLE_E2E_NOTE (nevent of a note with a Blossom URL),
// JUMBLE_E2E_BLOB_HASH (the sha256 in that URL), JUMBLE_E2E_LINK (text of a
// plain link in the note that must stay a link).
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const require = createRequire(path.join(REPO, 'package.json'))
const { _electron } = require('playwright-core')
const electronPath = require('electron')

const NOTE =
  process.env.JUMBLE_E2E_NOTE ??
  'nevent1qvzqqqqqqypzpauj9g9dk0aymkj7aj4x9ahhaes4nal4tcyqxe5xc68qswpvx3ugqyt8wumn8ghj7un9d3shjtnswf5k6ctv9ehx2aqqyqtp368tzl9h9jgv48t77zut9cwrjwfdl2lx2wztstdpckd33rlvuzftw8t'
const HASH =
  process.env.JUMBLE_E2E_BLOB_HASH ??
  '8d8ad548fc7eb409022ac53c03b74d1c812c55b0775833943a15477895223fdf'
const LINK = process.env.JUMBLE_E2E_LINK ?? 'onlyboosts.social/episode/'

const results = []
const record = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail })
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`
  )
}

async function waitFor(fn, timeoutMs) {
  const end = Date.now() + timeoutMs
  let last = null
  while (Date.now() < end) {
    last = await fn().catch(() => null)
    if (last) return last
    await new Promise((r) => setTimeout(r, 250))
  }
  return null
}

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

try {
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  const setup = await app.evaluate(({ app: eapp, BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]
    w.setOpacity(0)
    w.setIgnoreMouseEvents(true)
    return { muted: eapp.commandLine.hasSwitch('mute-audio'), userData: eapp.getPath('userData') }
  })
  record('audio is muted', setup.muted)
  record('dev data folder (jumble-dev)', setup.userData.endsWith('jumble-dev'), setup.userData)

  // A full load of a deep URL breaks the relative asset paths of the Electron
  // build, so open the note the way browser Forward does (see e2e-youtube.mjs).
  await waitFor(() => page.evaluate(() => document.body.innerText.trim().length > 0), 30000)
  await page.waitForTimeout(2000)
  await page.evaluate((url) => {
    const state = { index: 0, url }
    window.history.pushState(state, '', url)
    window.dispatchEvent(new PopStateEvent('popstate', { state }))
  }, `/notes/${NOTE}`)

  const images = () =>
    page.evaluate(() =>
      [...document.images].map((i) => ({
        src: i.src,
        loaded: i.complete && i.naturalWidth > 0
      }))
    )
  const blob = await waitFor(async () => {
    const img = (await images()).find((i) => i.src.includes(HASH))
    return img?.loaded ? img : null
  }, 45000)
  record('the Blossom URL shows as a loaded picture', !!blob, blob?.src)

  const extensionImages = async () =>
    (await images()).filter((i) => !i.src.includes(HASH) && /\.(png|jpe?g)/.test(i.src))
  // The banner can still be loading when the blob is done (2026-12-12: read
  // once, it failed with the <img> in place). Wait for it, then read again.
  await waitFor(async () => (await extensionImages()).some((i) => i.loaded) || null, 20000)
  const others = await extensionImages()
  record(
    "the note's extension image still loads",
    others.some((i) => i.loaded),
    others.map((i) => i.src.slice(0, 80))
  )

  const state = await page.evaluate(
    ({ hash, link }) => {
      const leaves = [...document.querySelectorAll('span,a,div')].filter(
        (e) => e.children.length === 0
      )
      return {
        blobAsText: document.body.innerText.includes(hash.slice(0, 12)),
        linkKept: leaves.some((e) => e.textContent.includes(link))
      }
    },
    { hash: HASH, link: LINK }
  )
  record('the Blossom URL is not shown as link text', !state.blobAsText)
  record('the plain link stays a link', state.linkKept, LINK)
} catch (e) {
  record('test ran without an exception', false, String(e?.stack ?? e).slice(0, 400))
} finally {
  await app.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length ? 1 : 0)
