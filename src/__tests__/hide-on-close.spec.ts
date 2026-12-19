import type { BrowserWindow } from 'electron'
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { attachHideOnClose, showWindow } from '../../electron/main/hide-on-close'

class FakeWindow extends EventEmitter {
  fullScreen = false
  minimized = false
  crashed = false
  frames = [{ executeJavaScript: vi.fn(() => Promise.resolve()) }]
  webContents = {
    isCrashed: () => this.crashed,
    reload: vi.fn(),
    mainFrame: { framesInSubtree: this.frames }
  }
  hide = vi.fn()
  show = vi.fn()
  focus = vi.fn()
  restore = vi.fn()
  setFullScreen = vi.fn()
  isFullScreen = () => this.fullScreen
  isMinimized = () => this.minimized

  /** The red X, Cmd+W or app.quit(). Returns false when the window stays. */
  pressClose() {
    const event = { preventDefault: vi.fn() }
    this.emit('close', event)
    return event.preventDefault.mock.calls.length === 0
  }
}

function setup(platform: NodeJS.Platform = 'darwin') {
  const win = new FakeWindow()
  let quitting = false
  attachHideOnClose(win as unknown as BrowserWindow, () => quitting, platform)
  return { win, quit: () => (quitting = true) }
}

describe('attachHideOnClose (fork, macOS)', () => {
  it('hides the window and keeps it, each time', () => {
    const { win } = setup()
    expect(win.pressClose()).toBe(false)
    expect(win.pressClose()).toBe(false)
    expect(win.hide).toHaveBeenCalledTimes(2)
  })

  it('pauses what plays in every frame, so no sound comes from a hidden window', () => {
    const { win } = setup()
    win.pressClose()
    expect(win.frames[0].executeJavaScript).toHaveBeenCalledWith(expect.stringContaining('pause()'))
  })

  it('lets the window close when the app quits', () => {
    const { win, quit } = setup()
    win.pressClose()
    quit()
    expect(win.pressClose()).toBe(true)
    expect(win.hide).toHaveBeenCalledTimes(1)
  })

  it('leaves full screen first and hides after that, once', () => {
    const { win } = setup()
    win.fullScreen = true
    expect(win.pressClose()).toBe(false)
    expect(win.pressClose()).toBe(false)
    expect(win.setFullScreen).toHaveBeenCalledWith(false)
    expect(win.hide).not.toHaveBeenCalled()
    win.fullScreen = false
    win.emit('leave-full-screen')
    expect(win.hide).toHaveBeenCalledTimes(1)
    // Full screen left by hand later does not hide the window.
    win.emit('leave-full-screen')
    expect(win.hide).toHaveBeenCalledTimes(1)
  })

  it('does not hide after full screen when the app quits in between', () => {
    const { win, quit } = setup()
    win.fullScreen = true
    win.pressClose()
    quit()
    expect(win.pressClose()).toBe(true)
    win.emit('leave-full-screen')
    expect(win.hide).not.toHaveBeenCalled()
  })

  it('closes the window on Linux and Windows, as upstream does', () => {
    for (const platform of ['linux', 'win32'] as const) {
      const { win } = setup(platform)
      expect(win.pressClose()).toBe(true)
      expect(win.hide).not.toHaveBeenCalled()
    }
  })
})

describe('showWindow', () => {
  it('shows and focuses the same window, with no reload', () => {
    const { win } = setup()
    showWindow(win as unknown as BrowserWindow)
    expect(win.show).toHaveBeenCalledTimes(1)
    expect(win.focus).toHaveBeenCalledTimes(1)
    expect(win.restore).not.toHaveBeenCalled()
    expect(win.webContents.reload).not.toHaveBeenCalled()
  })

  it('restores a minimized window', () => {
    const { win } = setup()
    win.minimized = true
    showWindow(win as unknown as BrowserWindow)
    expect(win.restore).toHaveBeenCalledTimes(1)
  })

  it('reloads a page that crashed while it was hidden', () => {
    const { win } = setup()
    win.crashed = true
    showWindow(win as unknown as BrowserWindow)
    expect(win.webContents.reload).toHaveBeenCalledTimes(1)
  })
})
