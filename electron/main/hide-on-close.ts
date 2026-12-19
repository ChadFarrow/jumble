import type { BrowserWindow } from 'electron'

// A <video> in picture-in-picture has a window of its own: it plays on.
const PAUSE_MEDIA =
  "document.querySelectorAll('video, audio').forEach((m) => m !== document.pictureInPictureElement && m.pause())"

/**
 * Fork: on macOS the red X and Cmd+W hide the window, as Mail and Messages do.
 * The page stays loaded, so the Dock icon shows it again at once. When the app
 * quits, the window closes as usual. Other systems are not changed.
 */
export function attachHideOnClose(
  win: BrowserWindow,
  isQuitting: () => boolean,
  platform: NodeJS.Platform = process.platform
) {
  if (platform !== 'darwin') return

  const hide = () => {
    if (isQuitting()) return
    // The X always stopped the sound. Frames: YouTube plays in an <iframe>.
    for (const frame of win.webContents.mainFrame.framesInSubtree) {
      frame.executeJavaScript(PAUSE_MEDIA).catch(() => undefined)
    }
    win.hide()
  }

  let leavingFullScreen = false
  win.on('close', (event) => {
    if (isQuitting()) return
    event.preventDefault()
    if (!win.isFullScreen()) {
      hide()
      return
    }
    // A window that hides in full screen can leave a black screen behind.
    if (leavingFullScreen) return
    leavingFullScreen = true
    win.once('leave-full-screen', () => {
      leavingFullScreen = false
      hide()
    })
    win.setFullScreen(false)
  })
}

/** Brings a hidden, minimized or covered window to the front. */
export function showWindow(win: BrowserWindow) {
  // The X no longer makes a new window, so a page that crashed needs a reload.
  if (win.webContents.isCrashed()) win.webContents.reload()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}
