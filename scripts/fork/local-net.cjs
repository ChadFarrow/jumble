// Preload of the Electron main process in the fork's e2e scripts
// (`electron -r`, see local-relay.mjs). The main process opens its relay
// sockets with `ws`, so Chromium's --host-resolver-rules do not hold for them:
//   - each connection to a host that is not this machine goes to the local relay
//     (JUMBLE_E2E_RELAY_PORT), whose certificate is its own;
//   - the app's data folder is under JUMBLE_E2E_APP_DATA, not under
//     ~/Library/Application Support.
const net = require('node:net')
const tls = require('node:tls')
const { app } = require('electron')

const port = Number(process.env.JUMBLE_E2E_RELAY_PORT)
const appData = process.env.JUMBLE_E2E_APP_DATA
if (!port || !appData) {
  // Never run the app without the redirect and the throwaway profile.
  console.error('local-net.cjs: JUMBLE_E2E_RELAY_PORT or JUMBLE_E2E_APP_DATA is missing')
  process.exit(1)
}
app.setPath('appData', appData)

const isLocal = (host) => !host || /^(localhost|127(\.\d+){3}|::1|\[::1\])$/i.test(String(host))

const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  // net.connect() passes its arguments already normalized, as one array.
  const normalized = Array.isArray(args[0])
  const first = normalized ? args[0][0] : args[0]
  if (first && typeof first === 'object') {
    if (first.path || isLocal(first.host)) return connect.apply(this, args)
    const options = { ...first, host: '127.0.0.1', port }
    if (!normalized) return connect.call(this, options, ...args.slice(1))
    // Node marks the normalized array with a symbol: change it in place.
    args[0][0] = options
    return connect.apply(this, args)
  }
  if (typeof args[1] === 'string' && !isLocal(args[1])) {
    return connect.call(this, port, '127.0.0.1', ...args.slice(2))
  }
  return connect.apply(this, args)
}

const tlsConnect = tls.connect
tls.connect = function (...args) {
  if (args[0] && typeof args[0] === 'object') args[0] = { ...args[0], rejectUnauthorized: false }
  return tlsConnect.apply(this, args)
}

// For launchBareApp (local-relay.mjs): runs a function of the test in the main
// process or in the page, with no debugger attached.
if (process.send) {
  process.on('message', async ({ id, where, code, arg }) => {
    const electron = require('electron')
    try {
      const value =
        where === 'main'
          ? await (0, eval)(`(${code})`)(electron, arg)
          : await electron.BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(
              `(${code})(${JSON.stringify(arg)})`,
              true
            )
      process.send({ id, value })
    } catch (error) {
      process.send({ id, error: String(error?.message ?? error) })
    }
  })
  // The test is gone: do not stay behind.
  process.on('disconnect', () => app.quit())
}
