import { request } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { MediaServer } from '../../electron/main/media-server'

// Fork test. YouTube refuses some videos (player error 150, "This video is
// unavailable") when the embedding page's host is an IP address, so the shim
// must be served from http://localhost:<port>, not http://127.0.0.1:<port>.

let server: MediaServer | null = null

afterEach(() => {
  server?.stop()
  server = null
})

// Connects to 127.0.0.1 (the bound address) and sends the given Host header.
function get(port: number, host: string, path = '/yt-shim.html') {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers: { Host: host } }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => (body += chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    })
    req.on('error', reject)
    req.end()
  })
}

describe('MediaServer (YouTube shim)', () => {
  it('serves the shim from a localhost origin, not an IP address', async () => {
    server = new MediaServer()
    const origin = new URL(await server.start())
    expect(origin.protocol).toBe('http:')
    expect(origin.hostname).toBe('localhost')
    expect(Number(origin.port)).toBeGreaterThan(0)
  })

  it('answers the localhost Host and refuses every other Host', async () => {
    server = new MediaServer()
    const port = Number(new URL(await server.start()).port)

    const ok = await get(port, `localhost:${port}`)
    expect(ok.status).toBe(200)
    expect(ok.body).toContain('https://www.youtube.com/iframe_api')

    expect((await get(port, `127.0.0.1:${port}`)).status).toBe(421)
    expect((await get(port, `attacker.example:${port}`)).status).toBe(421)
    expect((await get(port, `localhost:${port}`, '/other')).status).toBe(404)
  })
})
