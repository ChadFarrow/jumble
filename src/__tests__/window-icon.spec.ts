import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WINDOW_ICON_FILE, windowIconPath } from '../../electron/main/window-icon'

describe('windowIconPath (fork Linux build)', () => {
  const dirs: string[] = []
  const tempDir = (withIcon: boolean) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'jumble-window-icon-'))
    dirs.push(dir)
    if (withIcon) writeFileSync(path.join(dir, WINDOW_ICON_FILE), 'png')
    return dir
  }

  afterEach(() => {
    dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
  })

  it('is the icon in resources on Linux', () => {
    const dir = tempDir(true)
    expect(windowIconPath('linux', dir)).toBe(path.join(dir, WINDOW_ICON_FILE))
  })

  it('is undefined for a Linux build without the icon (upstream)', () => {
    expect(windowIconPath('linux', tempDir(false))).toBeUndefined()
  })

  it('is undefined on macOS and Windows: the app bundle gives the icon', () => {
    const dir = tempDir(true)
    expect(windowIconPath('darwin', dir)).toBeUndefined()
    expect(windowIconPath('win32', dir)).toBeUndefined()
  })

  it('is undefined when there is no resources path (dev run)', () => {
    expect(windowIconPath('linux', undefined)).toBeUndefined()
    expect(windowIconPath('linux', '')).toBeUndefined()
  })
})
