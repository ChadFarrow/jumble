// Real-app test: a video plays only on a click, and with sound (the fork's
// defaults for autoplay and mute). Fork-only script.
//
//   ELECTRON=true npx vite build --config vite.electron.config.ts
//   node scripts/fork/e2e-click-to-play.mjs
//
// Throwaway keys and data folder. The relay, the video files (made by ffmpeg)
// and the YouTube IFrame API are all on this machine (local-relay.mjs); the
// fake API starts muted, as YouTube does for a viewer who muted it before.
// The app starts with upstream's stored autoplay=true, which must not count.
// --mute-audio silences the output only: `muted` and `volume` of an element
// still tell what Chad would hear. The windows are invisible and click-through.
// The three parts run at the same time, each with its own app, relay and data
// folder. Env: JUMBLE_E2E_SHOTS, a folder for a screenshot of a part that fails.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { finalizeEvent, generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import { launchDevApp, makeProfile, startLocalRelay } from './local-relay.mjs'

const SECONDS = 4
const VIDEO_ID = 'jNQXAC9IVRw'
const results = []
const record = (name, ok, detail) => {
  results.push(!!ok)
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`
  )
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const waitFor = async (fn, ms = 15000) => {
  const end = Date.now() + ms
  let value
  while (!(value = await fn()) && Date.now() < end) await sleep(50)
  return value
}

const dir = mkdtempSync(path.join(tmpdir(), 'jumble-e2e-video-'))
const file = path.join(dir, 'v.mp4')
execFileSync('ffmpeg', [
  ...['-v', 'error', '-f', 'lavfi', '-i', `testsrc=s=640x160:d=${SECONDS}`],
  ...['-f', 'lavfi', '-i', `sine=d=${SECONDS}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p'],
  ...['-c:a', 'aac', '-movflags', '+faststart', file]
])
const video = readFileSync(file)
rmSync(dir, { recursive: true })

const FAKE_YOUTUBE = `window.YT = { Player: function (id, { videoId, playerVars, events }) {
  let muted = true, state = -1
  const set = (s) => { state = s; events.onStateChange({ data: s }) }
  Object.assign(this, {
    mute: () => { muted = true }, unMute: () => { muted = false }, isMuted: () => muted,
    playVideo: () => set(1), pauseVideo: () => set(2), stopVideo: () => set(5), destroy() {}
  })
  window.fake = () => ({ videoId, muteParam: playerVars.mute, muted, state })
  setTimeout(() => events.onReady({ target: this }), 100)
} }
window.onYouTubeIframeAPIReady()`

function serve(req, res) {
  if (req.headers.host === 'www.youtube.com' && req.url === '/iframe_api') {
    res.writeHead(200, { 'content-type': 'text/javascript' }).end(FAKE_YOUTUBE)
    return true
  }
  if (!req.url.endsWith('.mp4')) return false
  const [, from, to] = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '') ?? []
  const start = Number(from ?? 0)
  const end = to ? Math.min(Number(to), video.length - 1) : video.length - 1
  res.writeHead(from ? 206 : 200, {
    'content-type': 'video/mp4',
    'content-length': end - start + 1,
    'accept-ranges': 'bytes',
    ...(from && { 'content-range': `bytes ${start}-${end}/${video.length}` })
  })
  res.end(video.subarray(start, end + 1))
  return true
}

const now = () => Math.floor(Date.now() / 1000)
const mediaUrl = (name) => `https://media.example/${name}.mp4`

/** Starts the app, logged in with an npub that follows B, and runs `test`. */
async function part(title, settings, test) {
  const relay = await startLocalRelay({ serve })
  const profile = makeProfile()
  const skA = generateSecretKey()
  const skB = generateSecretKey()
  const A = getPublicKey(skA)
  const sign = (template, sk = skB) => {
    const event = finalizeEvent({ tags: [], created_at: now(), ...template }, sk)
    relay.add(event)
    return event
  }
  sign({ kind: 3, content: '', tags: [['p', getPublicKey(skB)]] }, skA)
  sign({ kind: 0, content: JSON.stringify({ name: 'Bea' }) })
  const one = sign({ kind: 1, created_at: now() - 60, content: `first ${mediaUrl('one')}` })
  sign({ kind: 1, created_at: now() - 120, content: `second ${mediaUrl('two')}` })
  for (let i = 0; i < 6; i++) {
    sign({ kind: 1, created_at: now() - 180 - i, content: `text ${i}\n`.repeat(8) })
  }
  sign({ kind: 1, created_at: now() - 300, content: `below ${mediaUrl('below')}` })
  const tube = sign({
    kind: 1,
    created_at: now() - 86400,
    content: `tube https://youtu.be/${VIDEO_ID}`
  })

  const check = (name, ok, detail) => record(`${title}: ${name}`, ok, detail)
  const app = await launchDevApp({ relay, profile })
  const pageErrors = []
  let page
  try {
    page = await app.firstWindow()
    page.setDefaultTimeout(10000)
    page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 300)))
    await page.waitForLoadState('domcontentloaded')
    const home = page.url()
    await app.evaluate(({ BrowserWindow, shell }) => {
      shell.openExternal = async () => {}
      const w = BrowserWindow.getAllWindows()[0]
      w.setOpacity(0)
      w.setIgnoreMouseEvents(true)
      w.setContentSize(1280, 1000)
    })

    let index = 0
    const restart = async (entries) => {
      await page.evaluate(
        ({ entries, home }) => {
          Object.entries(entries).forEach((entry) => localStorage.setItem(...entry))
          history.replaceState(null, '', home)
        },
        { entries, home }
      )
      await sleep(500) // the backup of localStorage in the main process
      index = 0
      await page.reload()
      await page.waitForSelector('[title="Notifications"]')
    }
    // The way browser Forward does it: a full load of a deep URL breaks the
    // relative asset paths of the Electron build.
    const open = (url) =>
      page.evaluate(
        (state) => {
          window.history.pushState(state, '', state.url)
          window.dispatchEvent(new PopStateEvent('popstate', { state }))
        },
        { index: index++, url }
      )
    const videos = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('video')].map((v) => {
          const { top, bottom } = v.getBoundingClientRect()
          return {
            name: v.src.split('/').pop().replace('.mp4', ''),
            visible: v.checkVisibility() && top >= 0 && bottom <= innerHeight,
            paused: v.paused,
            muted: v.muted,
            volume: v.volume,
            time: v.currentTime
          }
        })
      )
    const get = async (name) => (await videos()).findLast((v) => v.name === name)
    const plays = (name) => waitFor(async () => (await get(name))?.time > 0.3, 5000)
    // Autoplay waits 200 ms, then plays: 2 s without a frame is a paused video.
    const staysPaused = async (label, name) => {
      await waitFor(async () => (await get(name))?.visible)
      await sleep(2000)
      const v = await get(name)
      check(label, v?.visible && v.paused && v.time === 0, v)
    }
    const click = async (name) => {
      const box = await page.locator(`video[src$="/${name}.mp4"]`).last().boundingBox()
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    }
    const playsWithSound = async (label, name) => {
      await plays(name)
      const v = await get(name)
      check(label, v && !v.paused && v.time > 0.3 && !v.muted && v.volume === 1, v)
    }
    const youtube = () =>
      page
        .frames()
        .find((f) => f.url().includes('/yt-shim.html'))
        ?.evaluate(() => window.fake?.())
        .catch(() => null)

    await restart({
      ...settings,
      autoplay: 'true',
      accounts: JSON.stringify([{ pubkey: A, signerType: 'npub', npub: nip19.npubEncode(A) }]),
      currentAccount: JSON.stringify({ pubkey: A, signerType: 'npub' })
    })
    await test({
      ...{ page, sign, one, tube, check, restart, open, videos, get },
      ...{ plays, staysPaused, click, playsWithSound, youtube }
    })
  } catch (e) {
    check('ran to the end', false, e.message.split('\n')[0])
    if (process.env.JUMBLE_E2E_SHOTS) {
      const shot = path.join(process.env.JUMBLE_E2E_SHOTS, `${title}.png`)
      await page?.screenshot({ path: shot }).catch(() => {})
    }
  } finally {
    await app.close().catch(() => {})
    await relay.close()
    profile.remove()
  }
  check('no page errors', pageErrors.length === 0, pageErrors.length ? pageErrors : undefined)
}

const timeline = part('timeline', {}, async (t) => {
  const { page, sign, check, videos, get, staysPaused, click, playsWithSound } = t
  await staysPaused('a video in view at the start stays paused', 'one')
  await page.locator('video[src$="/below.mp4"]').scrollIntoViewIfNeeded()
  await staysPaused('a video that scrolls into view stays paused', 'below')
  await page.evaluate(() => document.querySelectorAll('*').forEach((e) => (e.scrollTop = 0)))
  await waitFor(async () => (await get('one')).visible)
  sign({ kind: 1, content: `new ${mediaUrl('new')}` })
  await staysPaused('the video of a new note stays paused', 'new')

  await click('new')
  await playsWithSound('one click plays with sound', 'new')
  const next = await get('one')
  check('the next video is in view while the first one plays', next.visible, next)
  await waitFor(async () => (await get('new')).paused, (SECONDS + 3) * 1000)
  await sleep(1500)
  const after = await videos()
  check(
    'the end of a video starts no other video',
    after.every((v) => v.paused) && after.find((v) => v.name === 'new').time >= SECONDS - 0.2,
    after.map(({ name, paused, time }) => ({ name, paused, time }))
  )

  const setMuted = async (muted) => {
    await page.evaluate((m) => (document.querySelector('video[src$="/one.mp4"]').muted = m), muted)
    await sleep(300)
  }
  await setMuted(true)
  await click('new')
  await sleep(1000)
  const all = await videos()
  check(
    'a mute by the user holds for each video, also after a click',
    all.every((v) => v.muted) && !all.find((v) => v.name === 'new').paused
  )
  await setMuted(false)
  const unmuted = await videos()
  check(
    'an unmute by the user does too',
    unmuted.every((v) => !v.muted)
  )
})

const opened = part('opened note', {}, async (t) => {
  const { one, tube, check, open, videos, staysPaused, click, playsWithSound, youtube } = t
  await open(`/notes/${nip19.neventEncode({ id: one.id })}`)
  await waitFor(async () => (await videos()).filter((v) => v.name === 'one').length === 2)
  await staysPaused('the video stays paused', 'one')
  await click('one')
  await playsWithSound('one click plays with sound', 'one')

  await open(`/notes/${nip19.neventEncode({ id: tube.id })}`)
  await waitFor(youtube)
  await sleep(1500)
  const player = await youtube()
  check('YouTube loads and does not play', player?.state === -1, player)
  check('YouTube is not muted', player?.muteParam === 0 && !player.muted, player)
})

// "Show media" shows all media of a note, so a file waits for its own click.
const onClick = part('media on click', { mediaAutoLoadPolicy: 'never' }, async (t) => {
  const {
    page,
    sign,
    check,
    restart,
    open,
    get,
    plays,
    staysPaused,
    click,
    playsWithSound,
    youtube
  } = t
  await page.getByText('Show media').first().click()
  await staysPaused('"Show media" plays nothing', 'one')
  await click('one')
  await playsWithSound('a click plays the file with sound', 'one')
  // A note in Markdown has a load line for each video.
  const markdown = sign({
    kind: 1,
    created_at: now() - 86400,
    content: `# Clip\n\n- **one**\n- two\n\nhttps://youtu.be/${VIDEO_ID}\n`
  })
  await open(`/notes/${nip19.neventEncode({ id: markdown.id })}`)
  await page.getByText('Click to load YouTube video').last().click()
  await waitFor(async () => (await youtube())?.state === 1, 5000)
  const player = await youtube()
  check('the click that loads YouTube plays it', player?.state === 1 && !player.muted, player)

  // The switch in Settings still turns autoplay on.
  await restart({ mediaAutoLoadPolicy: 'always' })
  await open('/settings/general')
  const autoplaySwitch = page.locator('#autoplay')
  await autoplaySwitch.waitFor()
  check('the Autoplay switch is off', !(await autoplaySwitch.isChecked()))
  await autoplaySwitch.click()
  await restart({})
  await plays('one')
  const v = await get('one')
  check('with the Autoplay switch on, a video in view plays', v?.time > 0.3, v)
})

await Promise.all([timeline, opened, onClick])
const failed = results.filter((ok) => !ok).length
console.log(`DONE ${results.length - failed}/${results.length} passed`)
process.exitCode = failed ? 1 : 0
