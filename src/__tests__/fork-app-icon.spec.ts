import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(import.meta.dirname, '..', '..')
const require = createRequire(import.meta.url)

function pngSize(file: string) {
  const buf = readFileSync(file)
  expect(buf.subarray(1, 4).toString('ascii')).toBe('PNG')
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

describe('Jumble Chad app icon (fork build)', () => {
  const chad = require(path.join(REPO, 'scripts/fork/electron-builder.chad.cjs'))
  const base = require(path.join(REPO, 'electron-builder.config.cjs'))

  it('uses the fork icon for the macOS build', () => {
    expect(chad.mac.icon).toBe('scripts/fork/icon-chad.png')
  })

  it('has a 1024 x 1024 PNG icon file', () => {
    const file = path.join(REPO, chad.mac.icon)
    expect(existsSync(file)).toBe(true)
    expect(pngSize(file)).toEqual({ width: 1024, height: 1024 })
  })

  it('keeps the SVG source next to the PNG', () => {
    expect(existsSync(path.join(REPO, 'scripts/fork/icon-chad.svg'))).toBe(true)
  })

  it("does not use upstream's icon", () => {
    expect(chad.mac.icon).not.toBe(base.mac.icon)
  })
})

describe('Jumble Chad Linux build (fork)', () => {
  const chad = require(path.join(REPO, 'scripts/fork/electron-builder.chad.cjs'))

  it('builds one x64 AppImage with no publish target', () => {
    expect(chad.publish).toBeNull()
    expect(chad.linux.target).toEqual([{ target: 'AppImage', arch: ['x64'] }])
  })

  it('names the binary, the window class and the desktop file jumble-chad', () => {
    // Electron takes the X11 WM_CLASS from desktopName; build-linux.sh's
    // .desktop file has StartupWMClass=jumble-chad.
    expect(chad.linux.executableName).toBe('jumble-chad')
    expect(chad.extraMetadata.desktopName).toBe('jumble-chad.desktop')
    const script = readFileSync(path.join(REPO, 'scripts/fork/build-linux.sh'), 'utf8')
    expect(script).toContain('StartupWMClass=jumble-chad\n')
  })

  it('uses the fork icon, and ships it for the window icon', () => {
    expect(chad.linux.icon).toBe('scripts/fork/icon-chad.png')
    expect(chad.linux.extraResources).toContainEqual({
      from: 'scripts/fork/icon-chad-256.png',
      to: 'icon-chad.png'
    })
    // 256 px: a 1024 px window icon is a 4 MB X11 property.
    expect(pngSize(path.join(REPO, 'scripts/fork/icon-chad-256.png'))).toEqual({
      width: 256,
      height: 256
    })
  })
})
