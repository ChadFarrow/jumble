// Real-app test of YouTube embeds in a dev (unpackaged) Electron run.
// Fork-only script.
//
//   ELECTRON=true npx vite build --config vite.electron.config.ts
//   node scripts/fork/e2e-youtube.mjs
//
// The Electron renderer runs on app://renderer, so the YouTube player lives
// in a shim page on a loopback server (electron/main/media-server.ts).
// YouTube refuses some videos (player error 150, "This video is unavailable")
// when that page's host is an IP address (http://127.0.0.1:<port>), and plays
// them for http://localhost:<port>.
//
// Step 1 opens a real note through the app's own player: by default Chad's
// note with https://youtu.be/70yU9bb9Mok, the video that showed "This video
// is unavailable" on 2026-11-28. Step 2 loads a control video that has no
// embed limits (jNQXAC9IVRw) through the same shim. Each player must reach
// state 1 (playing) after a play command, with no YouTube error text.
//
// Needs the internet (relays and YouTube). No login: it sends REQs only and
// can never publish. Uses the jumble-dev data folder. Audio is muted twice:
// --mute-audio for the app and mute=1 for the player. The window is
// invisible and click-through.
//
// Env: JUMBLE_E2E_NOTE (nevent or note id of a note with a YouTube link),
// JUMBLE_E2E_VIDEO (the video id in that note), JUMBLE_E2E_CONTROL_VIDEO.
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const require = createRequire(path.join(REPO, 'package.json'))
const { _electron } = require('playwright-core')
const electronPath = require('electron')

const NOTE =
  process.env.JUMBLE_E2E_NOTE ??
  'nevent1qvzqqqqqqypzpqmefhl9r54jwcqcjlutwddtau90c8wsj52lj7jlugpjc8jxce3kqyt8wumn8ghj7un9d3shjtnyd968gmewwp6kytcqyz8ta4y5jw44950zdf23hp2dh5fg66w8930vguxu2hd8z7w9v8xxupffpaw'
const VIDEO = process.env.JUMBLE_E2E_VIDEO ?? '70yU9bb9Mok'
const CONTROL = process.env.JUMBLE_E2E_CONTROL_VIDEO ?? 'jNQXAC9IVRw'
const UNAVAILABLE = /video is unavailable|video unavailable|error/i

const results = []
const record = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail })
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`
  )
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

const embedFrame = (page, videoId) =>
  page.frames().find((f) => f.url().startsWith(`https://www.youtube.com/embed/${videoId}`))

async function waitFor(fn, timeoutMs) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const v = await fn()
    if (v) return v
    await new Promise((r) => setTimeout(r, 250))
  }
  return null
}

// Reads the player state and its visible text inside YouTube's embed frame.
const playerInfo = (frame) =>
  frame
    .evaluate(() => ({
      state: document.querySelector('#movie_player')?.getPlayerState?.() ?? null,
      text: (document.body?.innerText ?? '').slice(0, 160)
    }))
    .catch((e) => ({ state: null, text: `evaluate failed: ${e.message}` }))

// Presses play (muted) and waits for state 1. Returns the last player info.
async function playAndWait(frame) {
  await frame
    .evaluate(() => {
      const p = document.querySelector('#movie_player')
      p?.mute?.()
      p?.playVideo?.()
    })
    .catch(() => {})
  let last = await playerInfo(frame)
  const end = Date.now() + 20000
  while (Date.now() < end && last.state !== 1 && !UNAVAILABLE.test(last.text)) {
    await new Promise((r) => setTimeout(r, 500))
    last = await playerInfo(frame)
  }
  return last
}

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

  const shimOrigin = await page.evaluate(() => window.electron.media.getShimOrigin())
  record(
    'shim origin is http://localhost:<port>',
    /^http:\/\/localhost:\d+$/.test(shimOrigin),
    shimOrigin
  )

  // Step 1: the real note, rendered by the app's own YouTube player. A full
  // load of a deep URL breaks the relative asset paths of the Electron build,
  // so open the note the way browser Forward does: PageManager pushes the page
  // of a popstate whose state index is above the current page.
  await waitFor(() => page.evaluate(() => document.body.innerText.trim().length > 0), 30000)
  await page.waitForTimeout(2000)
  await page.evaluate((url) => {
    const state = { index: 0, url }
    window.history.pushState(state, '', url)
    window.dispatchEvent(new PopStateEvent('popstate', { state }))
  }, `/notes/${NOTE}`)
  const loadLink = await waitFor(
    () =>
      embedFrame(page, VIDEO) ??
      page
        .getByText('Click to load YouTube video')
        .first()
        .isVisible()
        .then((v) => (v ? 'click' : null))
        .catch(() => null),
    30000
  )
  if (loadLink === 'click') {
    await page.getByText('Click to load YouTube video').first().dispatchEvent('click')
  }
  const frame = await waitFor(() => embedFrame(page, VIDEO), 30000)
  record('note shows a YouTube embed for the video', !!frame, frame?.url().slice(0, 120))
  if (frame) {
    const shimFrame = frame.parentFrame()
    record(
      'the embed is inside the shim page',
      shimFrame?.url().startsWith(`${shimOrigin}/yt-shim.html`),
      shimFrame?.url().slice(0, 80)
    )
    await waitFor(async () => (await playerInfo(frame)).state !== null, 20000)
    const before = await playerInfo(frame)
    record('no "video unavailable" before play', !UNAVAILABLE.test(before.text), before)
    const after = await playAndWait(frame)
    record(
      "the note's video plays (state 1)",
      after.state === 1 && !UNAVAILABLE.test(after.text),
      after
    )
  }

  // Step 2: a control video with no embed limits, through the same shim.
  await page.evaluate(
    ({ origin, video }) => {
      const f = document.createElement('iframe')
      f.src = `${origin}/yt-shim.html?videoId=${video}&mute=1&parentOrigin=${encodeURIComponent(location.origin)}`
      f.setAttribute(
        'sandbox',
        'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation'
      )
      f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
      f.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px'
      document.body.appendChild(f)
    },
    { origin: shimOrigin, video: CONTROL }
  )
  const control = await waitFor(() => embedFrame(page, CONTROL), 30000)
  record('control video embed loads', !!control)
  if (control) {
    await waitFor(async () => (await playerInfo(control)).state !== null, 20000)
    const after = await playAndWait(control)
    record(
      'control video plays (state 1)',
      after.state === 1 && !UNAVAILABLE.test(after.text),
      after
    )
  }
} catch (e) {
  record('test ran without an exception', false, String(e?.stack ?? e).slice(0, 400))
} finally {
  await app.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
process.exit(failed.length ? 1 : 0)
