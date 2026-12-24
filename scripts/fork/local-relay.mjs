// A Nostr relay on this machine for the fork's e2e scripts, and the flags that
// send every public host of the app to it. Fork-only.
//
// No test posts to a public relay, also not from a throwaway key (Chad,
// 2026-12-19). The app picks its relays itself (BIG_RELAY_URLS, outbox lists,
// the nostrconnect relays), so a relay list in the test is not enough: here
// every host name but localhost resolves to this relay, in Chromium
// (chromiumArgs) and in the Electron main process (local-net.cjs). The relay
// speaks TLS with a certificate of its own, so `wss://relay.primal.net/` works
// unchanged. One store stands behind all URLs, but an ephemeral event (kind
// 24133, remote signers) reaches only the REQs on the host it was sent to.
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { matchFilters, verifyEvent } from 'nostr-tools'
import WebSocket, { WebSocketServer } from 'ws'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const isEphemeral = (kind) => kind >= 20000 && kind < 30000
const isReplaceable = (kind) => kind === 0 || kind === 3 || (kind >= 10000 && kind < 20000)
const isAddressable = (kind) => kind >= 30000 && kind < 40000
const dTag = (event) => event.tags.find((t) => t[0] === 'd')?.[1] ?? ''
const address = (event) =>
  isReplaceable(event.kind)
    ? `${event.kind}:${event.pubkey}`
    : isAddressable(event.kind)
      ? `${event.kind}:${event.pubkey}:${dTag(event)}`
      : null

function makeCertificate() {
  const dir = mkdtempSync(path.join(tmpdir(), 'jumble-e2e-cert-'))
  try {
    const key = path.join(dir, 'key.pem')
    const cert = path.join(dir, 'cert.pem')
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '2',
        '-subj',
        '/CN=localhost'
      ].concat(['-keyout', key, '-out', cert]),
      { stdio: 'ignore' }
    )
    return { key: readFileSync(key), cert: readFileSync(cert) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** `serve(req, res)` answers an HTTP request of the app to any host (a file, a
 * fake API) and returns true; without it, or when it returns false: 404. */
export async function startLocalRelay({ serve } = {}) {
  const events = new Map()
  const subs = new Map() // socket -> { host, filters: Map(subId -> filters) }
  const hosts = new Set() // the host names that the app asked for

  const query = (filters) => {
    const found = new Map()
    for (const filter of filters) {
      ;[...events.values()]
        .filter((event) => matchFilters([filter], event))
        .sort((a, b) => b.created_at - a.created_at)
        .slice(0, filter.limit ?? Infinity)
        .forEach((event) => found.set(event.id, event))
    }
    return [...found.values()].sort((a, b) => b.created_at - a.created_at)
  }

  /** Stores a signed event and sends it to the open REQs. */
  const add = (event, host) => {
    if (!verifyEvent(event)) throw new Error('invalid event')
    if (events.has(event.id)) return
    if (!isEphemeral(event.kind)) {
      const key = address(event)
      if (key) {
        const old = [...events.values()].find((e) => address(e) === key)
        if (old && old.created_at > event.created_at) return
        if (old) events.delete(old.id)
      }
      events.set(event.id, event)
    }
    for (const [socket, sub] of subs) {
      if (isEphemeral(event.kind) && sub.host !== host) continue
      for (const [id, filters] of sub.filters) {
        if (matchFilters(filters, event)) socket.send(JSON.stringify(['EVENT', id, event]))
      }
    }
  }

  const server = createServer(makeCertificate(), (req, res) => {
    hosts.add(req.headers.host)
    if (req.headers.accept?.includes('application/nostr+json')) {
      res.writeHead(200, {
        'content-type': 'application/nostr+json',
        'access-control-allow-origin': '*'
      })
      return res.end(JSON.stringify({ name: 'jumble e2e', supported_nips: [1, 11] }))
    }
    if (serve?.(req, res)) return
    res.writeHead(404, { 'access-control-allow-origin': '*' })
    res.end()
  })
  const wss = new WebSocketServer({ server })
  wss.on('connection', (socket, req) => {
    const { host } = req.headers
    hosts.add(host)
    subs.set(socket, { host, filters: new Map() })
    socket.on('close', () => subs.delete(socket))
    socket.on('error', () => {})
    socket.on('message', (data) => {
      const [type, ...rest] = JSON.parse(String(data))
      const reply = (...message) => socket.send(JSON.stringify(message))
      if (type === 'REQ') {
        const [id, ...filters] = rest
        subs.get(socket)?.filters.set(id, filters)
        query(filters).forEach((event) => reply('EVENT', id, event))
        reply('EOSE', id)
      } else if (type === 'CLOSE') {
        subs.get(socket)?.filters.delete(rest[0])
      } else if (type === 'COUNT') {
        reply('COUNT', rest[0], { count: query(rest.slice(1)).length })
      } else if (type === 'EVENT') {
        try {
          add(rest[0], host)
          reply('OK', rest[0].id, true, '')
        } catch (error) {
          reply('OK', rest[0]?.id ?? '', false, `invalid: ${error.message}`)
        }
      }
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address()

  return {
    port,
    hosts,
    add: (event) => add(event),
    query: (filter) => query([filter]),
    /** Chromium flags: every host but this machine is the local relay. */
    chromiumArgs: [
      `--host-resolver-rules=MAP * 127.0.0.1:${port}, EXCLUDE localhost, EXCLUDE 127.0.0.1`,
      '--ignore-certificate-errors'
    ],
    /** A WebSocket for nostr-tools in the test script itself: any relay URL,
     * always this relay. */
    WebSocket: class extends WebSocket {
      constructor(url, protocols) {
        super(`wss://127.0.0.1:${port}/`, protocols, {
          rejectUnauthorized: false,
          headers: { Host: new URL(url).host }
        })
      }
    },
    close: () =>
      new Promise((resolve) => {
        wss.clients.forEach((client) => client.terminate())
        wss.close()
        server.closeAllConnections()
        server.close(resolve)
      })
  }
}

/** A throwaway "Application Support" folder for launchDevApp. */
export function makeProfile() {
  const dir = mkdtempSync(path.join(tmpdir(), 'jumble-e2e-profile-'))
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) }
}

/** The command line and environment of the dev app, with a throwaway profile
 * and no way to a public host. */
export function devAppCommand({ relay, profile, args = [] }) {
  const require = createRequire(path.join(REPO, 'package.json'))
  return {
    executablePath: require('electron'),
    args: [
      '-r',
      path.join(REPO, 'scripts', 'fork', 'local-net.cjs'),
      REPO,
      '--mute-audio',
      '--use-mock-keychain',
      ...relay.chromiumArgs,
      ...args
    ],
    cwd: REPO,
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: '',
      JUMBLE_E2E_RELAY_PORT: String(relay.port),
      JUMBLE_E2E_APP_DATA: profile.dir
    }
  }
}

export function launchDevApp(options) {
  const require = createRequire(path.join(REPO, 'package.json'))
  return require('playwright-core')._electron.launch(devAppCommand(options))
}

/** The dev app with no Playwright. Playwright emulates focus on every page
 * (Emulation.setFocusEmulationEnabled), so a hidden page still says it is
 * visible and focused: the app then sends no system notification, and
 * Chromium throttles nothing. Use this one to test a hidden window.
 * `main(fn, arg)` calls fn(electron, arg) in the main process, `page(fn, arg)`
 * calls fn(arg) in the page. Both send the source of fn, so it sees no
 * variable of the script. */
export function launchBareApp(options) {
  const { executablePath, args, cwd, env } = devAppCommand(options)
  const child = spawn(executablePath, args, {
    cwd,
    env,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  })
  const calls = new Map()
  let nextId = 0
  const settleAll = () => {
    calls.forEach(({ reject }) => reject(new Error('the app ended')))
    calls.clear()
  }
  child.on('message', ({ id, value, error }) => {
    const call = calls.get(id)
    calls.delete(id)
    if (error) call?.reject(new Error(error))
    else call?.resolve(value)
  })
  const exited = new Promise((resolve) =>
    child.on('exit', (code, signal) => {
      settleAll()
      resolve({ code, signal })
    })
  )
  const call = (where) => (fn, arg) =>
    new Promise((resolve, reject) => {
      if (!child.connected) return reject(new Error('the app ended'))
      const id = nextId++
      calls.set(id, { resolve, reject })
      child.send({ id, where, code: String(fn), arg })
    })
  const main = call('main')
  return {
    pid: child.pid,
    exited,
    main,
    page: call('page'),
    close: async () => {
      if (child.connected) await main(({ app }) => app.quit()).catch(() => {})
      const timer = setTimeout(() => child.kill('SIGKILL'), 10000)
      await exited
      clearTimeout(timer)
    }
  }
}
