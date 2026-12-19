import net from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'

// vitest.config.ts loads scripts/fork/loopback-only.cjs: no unit test can reach
// a public relay. 192.0.2.1 is TEST-NET-1 (RFC 5737): no host answers there.
describe('network guard of the unit tests', () => {
  const connect = (port: number, host: string) =>
    new Promise<string>((resolve) => {
      const socket = net.connect({ port, host })
      socket.on('connect', () => {
        socket.destroy()
        resolve('connected')
      })
      socket.on('error', (error) => resolve(error.message))
    })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('refuses a public address and a public name', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await connect(443, '192.0.2.1')).toContain('may not reach 192.0.2.1')
    expect(await connect(443, 'relay.example.com')).toContain('may not reach relay.example.com')
    await expect(fetch('https://relay.example.com/')).rejects.toThrow()
  })

  it('lets this machine through', async () => {
    const server = net.createServer((socket) => socket.end())
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as net.AddressInfo
    expect(await connect(port, '127.0.0.1')).toBe('connected')
    server.close()
  })
})
