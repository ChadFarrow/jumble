import { existsSync } from 'node:fs'
import path from 'node:path'

/**
 * Fork-only. On Linux the panel and Alt-Tab read the icon from the window
 * itself (_NET_WM_ICON); macOS takes it from the app bundle. The fork's Linux
 * build ("Jumble Chad", scripts/fork/electron-builder.chad.cjs) ships its "C"
 * icon as resources/icon-chad.png. Upstream builds have no such file, so their
 * windows keep no icon, as before.
 */
export const WINDOW_ICON_FILE = 'icon-chad.png'

export function windowIconPath(
  platform: NodeJS.Platform = process.platform,
  resourcesPath: string | undefined = process.resourcesPath
) {
  if (platform !== 'linux' || !resourcesPath) return undefined
  const file = path.join(resourcesPath, WINDOW_ICON_FILE)
  return existsSync(file) ? file : undefined
}
