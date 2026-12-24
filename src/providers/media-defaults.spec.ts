// @vitest-environment jsdom
// Fork defaults (Chad, 2026-12-24): a video plays only on a click, with sound.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/services/client.service', () => ({ default: { setAllowInsecure: vi.fn() } }))
vi.mock('./ScreenSizeProvider', () => ({ useScreenSize: () => ({ isSmallScreen: false }) }))

let root: Root | undefined
beforeEach(() => {
  localStorage.clear()
  vi.resetModules()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})
afterEach(async () => {
  if (root) await act(() => root!.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const startStorage = async () => {
  vi.resetModules()
  return (await import('@/services/local-storage.service')).default
}

describe('autoplay', () => {
  it('is off when nothing is stored', async () => {
    expect((await startStorage()).getAutoplay()).toBe(false)
  })

  it("is off when upstream's switch stored true before the fork default", async () => {
    localStorage.setItem('autoplay', 'true')
    expect((await startStorage()).getAutoplay()).toBe(false)
  })

  it('keeps the choice made with the switch over a restart', async () => {
    ;(await startStorage()).setAutoplay(true)
    expect((await startStorage()).getAutoplay()).toBe(true)
    ;(await startStorage()).setAutoplay(false)
    expect((await startStorage()).getAutoplay()).toBe(false)
  })
})

describe('mute', () => {
  it('is off at the start, and a mute by the user holds for every player', async () => {
    const { UserPreferencesProvider, useUserPreferences } =
      await import('./UserPreferencesProvider')
    let preferences!: ReturnType<typeof useUserPreferences>
    function Probe() {
      preferences = useUserPreferences()
      return null
    }
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(() =>
      root!.render(createElement(UserPreferencesProvider, null, createElement(Probe)))
    )
    expect(preferences.muteMedia).toBe(false)
    await act(() => preferences.updateMuteMedia(true))
    expect(preferences.muteMedia).toBe(true)
  })
})
