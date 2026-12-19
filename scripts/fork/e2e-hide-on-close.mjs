// Real-app test (macOS): the red X and Cmd+W hide the window, and quitting
// still quits (electron/main/hide-on-close.ts). Fork-only script.
//
//   ELECTRON=true npx vite build --config vite.electron.config.ts
//   node scripts/fork/e2e-hide-on-close.mjs
//
// Throwaway keys, data folder and Keychain, and a relay on this machine
// (local-relay.mjs). A logs in with a password-protected key (ncryptsec), as
// Chad does: the password dialog must show at the start of the app only. The
// app runs without the flags that turn Chromium's background throttling off.
// It runs without Playwright, whose focus emulation makes a hidden page look open.
// The window is transparent and click-through, but it takes the keyboard focus,
// and the full-screen step switches the Space for about 3 s.
import { execFileSync, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { finalizeEvent, generateSecretKey, getPublicKey, nip19 } from 'nostr-tools'
import * as nip49 from 'nostr-tools/nip49'
import { devAppCommand, launchBareApp, makeProfile, startLocalRelay } from './local-relay.mjs'

if (process.platform !== 'darwin') throw new Error('macOS only')

const PASSWORD = 'throwaway'
const skA = generateSecretKey()
const skB = generateSecretKey()
const A = getPublicKey(skA)
const B = getPublicKey(skB)
const now = () => Math.floor(Date.now() / 1000)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const record = (name, ok, detail) => {
  results.push(!!ok)
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`
  )
}
const waitFor = async (fn, ms = 10000) => {
  const end = Date.now() + ms
  let value
  while (!(value = await fn()) && Date.now() < end) await sleep(50)
  return value
}

const relay = await startLocalRelay()
const publishB = (template) =>
  relay.add(finalizeEvent({ tags: [], created_at: now(), ...template }, skB))
publishB({ kind: 0, content: JSON.stringify({ name: 'Bea' }) })
for (let i = 0; i < 40; i++) {
  publishB({ kind: 1, created_at: now() - 60 * (i + 1), content: `note ${i} `.repeat(30) })
}

/** 60 s of a silent WAV, and a page that holds it. */
async function startMediaServer() {
  const wav = Buffer.alloc(44 + 8000 * 60, 128)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20) // PCM
  wav.writeUInt16LE(1, 22) // mono
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(8000, 28)
  wav.writeUInt16LE(1, 32)
  wav.writeUInt16LE(8, 34) // bits
  wav.write('data', 36)
  wav.writeUInt32LE(wav.length - 44, 40)
  const server = createServer((req, res) => {
    const isWav = req.url === '/silence.wav'
    res.writeHead(200, { 'content-type': isWav ? 'audio/wav' : 'text/html' })
    res.end(isWav ? wav : '<audio src="/silence.wav"></audio>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://localhost:${server.address().port}`, close: () => server.close() }
}
const media = await startMediaServer()

const asksPassword = (app) =>
  app.page(() => !!document.querySelector('[role="dialog"] input[type="password"]'))
const isReady = (app) =>
  app.page(() => document.body?.innerText.trim().length > 0).catch(() => false)

/** Starts the app. The first page load of a new profile has no account yet. */
async function start(profile) {
  const app = launchBareApp({ relay, profile })
  await app.main(async ({ BrowserWindow, Notification, shell }) => {
    shell.openExternal = async () => {}
    // Keep the system notifications off the screen; the click is sent below.
    const shown = (globalThis.__shown = [])
    Notification.prototype.show = function () {
      shown.push(this)
    }
    while (!BrowserWindow.getAllWindows()[0]) await new Promise((r) => setTimeout(r, 20))
    const w = BrowserWindow.getAllWindows()[0]
    w.setOpacity(0)
    w.setIgnoreMouseEvents(true)
    globalThis.__navigations = 0
    w.webContents.on('did-navigate', () => globalThis.__navigations++)
  })
  await waitFor(() => isReady(app), 20000)
  return app
}
/** Saves A's login in a first run, as a login in the app does, and starts the
 * app again: the app reads the encrypted store once per start. */
async function startLoggedIn(profile) {
  const first = await start(profile)
  await first.page(
    async ({ pubkey, ncryptsec }) => {
      // The app keeps the protected key in its encrypted store.
      await window.electron.secrets.save({
        nsec: {},
        ncryptsec: { [pubkey]: ncryptsec },
        bunkerClientSecretKey: {},
        encryptionKeyPrivkey: {},
        retiredEncryptionKeyPrivkey: {}
      })
      localStorage.setItem('accounts', JSON.stringify([{ pubkey, signerType: 'ncryptsec' }]))
      localStorage.setItem('currentAccount', JSON.stringify({ pubkey, signerType: 'ncryptsec' }))
      localStorage.setItem('systemNotificationsEnabled', 'true')
      localStorage.setItem('systemNotificationsPrompted', 'true')
    },
    { pubkey: A, ncryptsec: nip49.encrypt(skA, PASSWORD, 4) }
  )
  await sleep(500)
  await first.close()

  const app = await start(profile)
  const asked = await waitFor(() => asksPassword(app), 20000)
  if (!asked) {
    await app.close()
    throw new Error('no password dialog at the start')
  }
  await app.page((password) => {
    const input = document.querySelector('[role="dialog"] input[type="password"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, password)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, PASSWORD)
  await sleep(200)
  await app.page(() =>
    [...document.querySelectorAll('[role="dialog"] button')]
      .find((b) => b.textContent.trim() === 'Confirm')
      .click()
  )
  await waitFor(async () => !(await asksPassword(app)))
  return app
}

const windowState = (app) =>
  app.main(({ BrowserWindow }) => {
    const all = BrowserWindow.getAllWindows()
    return {
      count: all.length,
      id: all[0]?.id,
      visible: !!all[0]?.isVisible(),
      fullScreen: !!all[0]?.isFullScreen()
    }
  })
const isVisible = async (app) => (await windowState(app)).visible
// BrowserWindow.close() is performClose:, the action of the red button.
const pressX = (app) => app.main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())

// ---- 1. Hide and show --------------------------------------------------------
async function hideAndShow() {
  const profile = makeProfile()
  const app = await startLoggedIn(profile)
  try {
    record('the password dialog shows at the start', true)
    await sleep(2000)
    // Open a long page and scroll it.
    await app.page(
      (url) => {
        const state = { index: 0, url }
        window.history.pushState(state, '', url)
        window.dispatchEvent(new PopStateEvent('popstate', { state }))
      },
      `/users/${nip19.npubEncode(B)}`
    )
    await waitFor(() => app.page(() => document.body.innerText.includes('note 5 note 5')), 20000)
    await sleep(1000)
    const scrolled = await app.page((media) => {
      const note = [...document.querySelectorAll('*')].findLast((el) =>
        el.textContent.includes('note 5 note 5')
      )
      let el = note
      while (el && !(el.scrollHeight > el.clientHeight + 400 && el.scrollTop + 1)) {
        el = el.parentElement
      }
      window.__scroller = el
      el.scrollTop = 700
      window.__mark = 'same page'
      // Something that plays, in the page and in a frame of another origin, as
      // the YouTube player is.
      const audio = document.createElement('audio')
      audio.src = `${media}/silence.wav`
      const frame = document.createElement('iframe')
      frame.src = `${media}/frame`
      frame.allow = 'autoplay'
      frame.style.cssText = 'position:fixed;width:10px;height:10px'
      document.body.append(audio, frame)
      return { top: el.scrollTop, tag: el.tagName }
    }, media.url)
    record('the page is scrolled', scrolled.top === 700, scrolled)
    const navigated = await app.main(() => globalThis.__navigations)
    const navigationsNow = async () => (await app.main(() => globalThis.__navigations)) - navigated
    const before = await windowState(app)

    const checkSame = async (how, ms) => {
      const state = await windowState(app)
      const inPage = await app.page(() => ({
        mark: window.__mark,
        top: window.__scroller?.scrollTop,
        visibility: document.visibilityState
      }))
      const password = await asksPassword(app)
      const navigations = await navigationsNow()
      record(
        `${how}: same window, page and scroll position, no reload, no password`,
        state.visible &&
          state.count === 1 &&
          state.id === before.id &&
          inPage.mark === 'same page' &&
          inPage.top === 700 &&
          inPage.visibility === 'visible' &&
          navigations === 0 &&
          !password,
        { ms, ...inPage, navigations, password }
      )
    }

    // The red X, then a click on the Dock icon. `open` on a running app sends
    // it the same "reopen" Apple event as the Dock.
    const inMediaFrames = (code) =>
      app.main(
        ({ BrowserWindow }, code) =>
          Promise.all(
            BrowserWindow.getAllWindows()[0].webContents.mainFrame.framesInSubtree.map((frame) =>
              frame.executeJavaScript(code, true)
            )
          ),
        code
      )
    const playing = () =>
      inMediaFrames("[...document.querySelectorAll('audio')].filter((a) => !a.paused).length")
    await sleep(500)
    await inMediaFrames("document.querySelector('audio').play().then(() => true)")
    record('audio plays in the page and in a frame', String(await playing()) === '1,1')
    await pressX(app)
    await waitFor(async () => !(await isVisible(app)))
    const hidden = await windowState(app)
    record('red X: the window is hidden, not destroyed', !hidden.visible && hidden.count === 1)
    record(
      'red X: what plays is paused, also in the frame',
      await waitFor(async () => String(await playing()) === '0,0', 3000)
    )
    const bundle = path.resolve(devAppCommand({ relay, profile }).executablePath, '../../..')
    let t = Date.now()
    execFileSync('open', [bundle])
    await waitFor(() => isVisible(app))
    await checkSame('Dock icon', Date.now() - t)

    // Cmd+W: the menu item must exist, and its action goes to the key window.
    const menu = await app.main(({ Menu }) => {
      const items = Menu.getApplicationMenu().items.flatMap((m) => m.submenu?.items ?? [])
      const close = items.find((i) => i.role === 'close')
      return close && { enabled: close.enabled, accelerator: close.accelerator ?? 'role default' }
    })
    record('the menu has the Close Window item (Cmd+W)', menu?.enabled, menu)
    await waitFor(() =>
      app.main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFocused())
    )
    await app.main(({ Menu }) => Menu.sendActionToFirstResponder('performClose:'))
    record('Cmd+W: the window is hidden', await waitFor(async () => !(await isVisible(app)), 3000))

    // A second start of the app.
    const second = devAppCommand({ relay, profile })
    t = Date.now()
    const child = spawn(second.executablePath, second.args, {
      cwd: second.cwd,
      env: second.env,
      stdio: 'ignore'
    })
    const exited = new Promise((resolve) => child.on('exit', resolve))
    await waitFor(() => isVisible(app))
    const ms = Date.now() - t
    record('second start: the new process ends', (await exited) === 0)
    await checkSame('second start', ms)

    // Notifications while hidden, and a click on one.
    await pressX(app)
    await waitFor(async () => !(await isVisible(app)))
    await sleep(3000)
    t = Date.now()
    publishB({
      kind: 1,
      content: `hello nostr:${nip19.npubEncode(A)}`,
      tags: [['p', A]]
    })
    const shown = await waitFor(() => app.main(() => globalThis.__shown[0]?.body), 20000)
    record('a notification comes while the window is hidden', shown?.startsWith('Bea'), {
      ms: Date.now() - t,
      body: shown
    })
    record('the notification does not show the window', !(await isVisible(app)))
    await waitFor(async () => (await app.page(() => document.title)) !== 'Jumble', 5000)
    const unread = await app.page(() => document.title)
    await app.main(() => globalThis.__shown[0].emit('click'))
    record('a click on it shows the window', await waitFor(() => isVisible(app)))
    // The title counts unread notifications until their page is open.
    const title = await waitFor(async () => (await app.page(() => document.title)) === 'Jumble')
    record(
      'and opens the notifications, with no password',
      unread === '(1) Jumble' &&
        title &&
        (await navigationsNow()) === 0 &&
        !(await asksPassword(app)),
      { unread, after: await app.page(() => document.title) }
    )

    // Full screen: leave it, then hide.
    await app.main(
      ({ BrowserWindow }) =>
        new Promise((resolve) => {
          const w = BrowserWindow.getAllWindows()[0]
          // The calls, not the `hide` event: macOS also sends that event for a
          // window that is covered, for example while the Space switches.
          const hides = (globalThis.__hides = [])
          const hide = w.hide
          w.hide = () => {
            hides.push({ fullScreen: w.isFullScreen() })
            hide.call(w)
          }
          w.once('enter-full-screen', resolve)
          w.setFullScreen(true)
        })
    )
    await sleep(500)
    await pressX(app)
    await waitFor(async () => !(await isVisible(app)))
    await sleep(500)
    const full = await windowState(app)
    const hides = await app.main(() => globalThis.__hides)
    record(
      'full screen: the window leaves it, then hides',
      !full.visible && !full.fullScreen && hides.length === 1 && !hides[0].fullScreen,
      hides
    )
    execFileSync('open', [bundle])
    await waitFor(() => isVisible(app))
    const back = await windowState(app)
    record('full screen: it comes back as a normal window', back.visible && !back.fullScreen)

    // The page crashes while hidden: the window must not come back dead.
    await pressX(app)
    await waitFor(async () => !(await isVisible(app)))
    await app.main(
      ({ BrowserWindow }) =>
        new Promise((resolve) => {
          const { webContents } = BrowserWindow.getAllWindows()[0]
          webContents.once('render-process-gone', resolve)
          webContents.forcefullyCrashRenderer()
        })
    )
    execFileSync('open', [bundle])
    const alive = await waitFor(
      () =>
        app.main(({ BrowserWindow }) => {
          const { webContents } = BrowserWindow.getAllWindows()[0]
          return (
            !webContents.isCrashed() &&
            !webContents.isLoading() &&
            webContents.executeJavaScript('document.body.innerText.length > 0')
          )
        }),
      20000
    )
    record('a page that crashed while hidden loads again', alive)
  } finally {
    await app.close()
    profile.remove()
  }
}

// ---- 2. Quit while hidden ------------------------------------------------------
const QUITS = {
  // The role of "Quit" (Cmd+Q) is terminate:.
  'Cmd+Q': (app) =>
    app.main(({ Menu }) => Menu.sendActionToFirstResponder('terminate:')).catch(() => {}),
  SIGTERM: (_app, pid) => process.kill(pid, 'SIGTERM'),
  // The "quit" Apple event, which the Dock's Quit, a logout and a shutdown send.
  'quit event (Dock, logout)': (_app, pid) =>
    execFileSync('osascript', [
      '-l',
      'JavaScript',
      '-e',
      `ObjC.import("AppKit"); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid}).terminate`
    ])
}
async function quitWhileHidden(name, quit, index) {
  const profile = makeProfile()
  let second
  const app = await startLoggedIn(profile)
  const { pid } = app
  try {
    const bounds = { x: 120 + index * 10, y: 130, width: 900 + index * 10, height: 700 }
    await app.main(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0].setBounds(b), bounds)
    await pressX(app)
    await waitFor(async () => !(await isVisible(app)))
    await sleep(1000)
    // A change while the window is hidden, just before the quit.
    await app.page((v) => localStorage.setItem('e2eQuit', v), name)
    await sleep(200)
    const t = Date.now()
    quit(app, pid)
    const gone = await Promise.race([app.exited, sleep(15000)])
    const ms = Date.now() - t
    const saved = JSON.parse(
      readFileSync(path.join(profile.dir, 'jumble-dev', 'window-state.json'), 'utf8')
    )
    record(
      `${name} while hidden: the app quits and saves the window`,
      !!gone && Object.entries(bounds).every(([k, v]) => saved[k] === v),
      { ms, ...gone, saved }
    )
    second = await start(profile)
    const stored = await waitFor(
      () => second.page(() => localStorage.getItem('e2eQuit')).catch(() => null),
      10000
    )
    const asks = await waitFor(() => asksPassword(second).catch(() => false), 20000)
    record(
      `${name}: the next start has the storage, and asks for the password`,
      stored === name && asks,
      {
        stored,
        asks
      }
    )
  } finally {
    await app.close()
    await second?.close()
    profile.remove()
  }
}

try {
  await hideAndShow()
  await Promise.all(Object.entries(QUITS).map(([name, quit], i) => quitWhileHidden(name, quit, i)))
} catch (error) {
  record('the test ran to the end', false, error.message.split('\n')[0])
} finally {
  media.close()
  await relay.close()
}
const failed = results.filter((ok) => !ok).length
console.log(`E2E: ${failed ? 'FAIL' : 'PASS'} (${results.length - failed}/${results.length})`)
process.exit(failed ? 1 : 0)
