import { insertParagraphLinkPreviews } from '@/components/Content/link-previews'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getProbedBlossomBlobKind,
  isBlossomBlobUrl,
  markBlossomBlobNodes,
  probeBlossomBlobKind
} from './blossom-blob'
import {
  EmbeddedBareDomainParser,
  EmbeddedEventParser,
  EmbeddedHashtagParser,
  EmbeddedUrlParser,
  parseContent
} from './content-parser'

const HASH = '8d8ad548fc7eb409022ac53c03b74d1c812c55b0775833943a15477895223fdf'
const BLOB = `https://podtards.com/${HASH}`
const EPISODE = 'https://onlyboosts.social/episode/1c8b3ce3-45b6-4f7e-b5d6-10568e3328e4'
const BANNER = 'https://onlyboosts.social/assets/note-banner-boost-2026-12.png'

// The content of ChadF's onlyboosts note of 2026-12-06 (event 1618e8eb…):
// a .png banner, the Blossom URL in quotes, a plain link and a nevent.
const ONLYBOOSTS_NOTE = `${BANNER}
⚡Just boosted 3,333 sats 📱 via onlyboosts.social
💬 "${BLOB}"

🎙️ The Heycitizen Experience • It's Christmastime Again!
${EPISODE}
nostr:nevent1qvzqqqpxqupzqw585xwgq82hzydsjp2kjgja9vst88g4flynhm663u5xp3qfhpxeqyxhwumn8ghj7mn0wvhxcmmvqy2hwumn8ghj7un9d3shjtnyd968gmewwp6kyqg4waehxw309aex2mrp0yhx6mmnw3ezuur4vgqzpe3rtf4h0hf9wcpc9r9ve7czpvkrcslewr2dqfw0zyvl49utyzq2l7ez9c`

const parse = (content: string) =>
  parseContent(content, [
    EmbeddedEventParser,
    EmbeddedUrlParser,
    EmbeddedHashtagParser,
    EmbeddedBareDomainParser
  ])

describe('isBlossomBlobUrl', () => {
  it('matches an https URL whose whole path is one sha256 (BUD-01 GET /<sha256>)', () => {
    expect(isBlossomBlobUrl(BLOB)).toBe(true)
    expect(isBlossomBlobUrl(`https://cdn.example.com/${HASH.toUpperCase()}`)).toBe(true)
    expect(isBlossomBlobUrl(`${BLOB}?download=1`)).toBe(true)
  })

  it('leaves out everything else', () => {
    // An extension is already handled by isImage / isMedia.
    expect(isBlossomBlobUrl(`${BLOB}.webp`)).toBe(false)
    // Only the root path: a hash under a prefix is a transaction, a commit ...
    expect(isBlossomBlobUrl(`https://mempool.space/tx/${HASH}`)).toBe(false)
    expect(isBlossomBlobUrl(`${BLOB}/`)).toBe(false)
    expect(isBlossomBlobUrl(`http://podtards.com/${HASH}`)).toBe(false)
    expect(isBlossomBlobUrl(`https://podtards.com/${HASH.slice(1)}`)).toBe(false)
    expect(isBlossomBlobUrl(`https://podtards.com/${HASH}0`)).toBe(false)
    expect(isBlossomBlobUrl(`https://podtards.com/${HASH.slice(1)}g`)).toBe(false)
    expect(isBlossomBlobUrl('not a url')).toBe(false)
  })
})

describe('markBlossomBlobNodes', () => {
  it('marks the Blossom URL of the real note and keeps the other nodes', () => {
    const nodes = parse(ONLYBOOSTS_NOTE)
    // The bug: the parser alone leaves the Blossom URL a plain link.
    expect(nodes).toContainEqual({ type: 'url', data: BLOB })

    const marked = markBlossomBlobNodes(nodes)
    expect(marked).toContainEqual({ type: 'blossom-blob', data: BLOB })
    expect(marked).not.toContainEqual({ type: 'url', data: BLOB })
    expect(marked).toContainEqual({ type: 'images', data: [BANNER] })
    expect(marked).toContainEqual({ type: 'url', data: EPISODE })
    expect(marked.filter((node) => node.type !== 'blossom-blob')).toEqual(
      nodes.filter((node) => node.data !== BLOB)
    )
  })

  it('keeps a .jpg an image and a link with a hash under a prefix a link', () => {
    const jpg = 'https://example.com/photo.jpg'
    const tx = `https://mempool.space/tx/${HASH}`
    const marked = markBlossomBlobNodes(parse(`${jpg}\n${tx}`))
    expect(marked.filter((node) => node.type !== 'text')).toEqual([
      { type: 'images', data: [jpg] },
      { type: 'url', data: tx }
    ])
  })

  it('gives the Blossom URL no link preview card, and the plain link keeps its card', () => {
    const nodes = insertParagraphLinkPreviews(markBlossomBlobNodes(parse(ONLYBOOSTS_NOTE)))
    expect(nodes).not.toContainEqual({ type: 'web-preview', data: BLOB })
    expect(nodes).toContainEqual({ type: 'web-preview', data: EPISODE })
  })
})

describe('probeBlossomBlobKind', () => {
  const created: FakeImage[] = []
  class FakeImage {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    private _src = ''
    constructor() {
      created.push(this)
    }
    get src() {
      return this._src
    }
    set src(value: string) {
      this._src = value
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    created.length = 0
  })

  it('says image when the URL loads as an image, and caches the answer', async () => {
    vi.stubGlobal('Image', FakeImage)
    const url = `https://a.example/${HASH}`
    const first = probeBlossomBlobKind(url)
    const second = probeBlossomBlobKind(url)
    await vi.waitFor(() => expect(created).toHaveLength(1))
    expect(created[0].src).toBe(url)
    expect(getProbedBlossomBlobKind(url)).toBeUndefined()
    created[0].onload!()
    await expect(first).resolves.toBe('image')
    await expect(second).resolves.toBe('image')
    expect(getProbedBlossomBlobKind(url)).toBe('image')
    await expect(probeBlossomBlobKind(url)).resolves.toBe('image')
    expect(created).toHaveLength(1)
    expect(created[0].src).toBe('')
  })

  it('says other when it does not load as an image, and probes again next time', async () => {
    vi.stubGlobal('Image', FakeImage)
    const url = `https://b.example/${HASH}`
    const result = probeBlossomBlobKind(url)
    await vi.waitFor(() => expect(created).toHaveLength(1))
    created[0].onerror!()
    await expect(result).resolves.toBe('other')
    // Not kept: an outage or an offline start must not pin the link.
    expect(getProbedBlossomBlobKind(url)).toBeUndefined()
    const again = probeBlossomBlobKind(url)
    await vi.waitFor(() => expect(created).toHaveLength(2))
    created[1].onload!()
    await expect(again).resolves.toBe('image')
  })

  it('loads the URL that resolveUrl gives (the Blossom cache)', async () => {
    vi.stubGlobal('Image', FakeImage)
    const url = `https://c.example/${HASH}`
    const cached = `https://cache.example/${HASH}`
    const result = probeBlossomBlobKind(url, { resolveUrl: async () => cached })
    await vi.waitFor(() => expect(created).toHaveLength(1))
    expect(created[0].src).toBe(cached)
    created[0].onload!()
    await expect(result).resolves.toBe('image')
  })

  it('tries the next server after a failed load, and reports the one that loaded', async () => {
    vi.stubGlobal('Image', FakeImage)
    const url = `https://d.example/${HASH}`
    const mirror = `https://mirror.example/${HASH}`
    const mirrors = [mirror, null]
    const onImage = vi.fn()
    const result = probeBlossomBlobKind(url, { nextUrl: async () => mirrors.shift()!, onImage })
    await vi.waitFor(() => expect(created).toHaveLength(1))
    created[0].onerror!()
    await vi.waitFor(() => expect(created).toHaveLength(2))
    expect(created[1].src).toBe(mirror)
    created[1].onload!()
    await expect(result).resolves.toBe('image')
    expect(onImage).toHaveBeenCalledWith(url, mirror)
  })

  it('says other when no server has it as an image', async () => {
    vi.stubGlobal('Image', FakeImage)
    const url = `https://e.example/${HASH}`
    const mirrors = [`https://m1.example/${HASH}`, null]
    const result = probeBlossomBlobKind(url, { nextUrl: async () => mirrors.shift()! })
    await vi.waitFor(() => expect(created).toHaveLength(1))
    created[0].onerror!()
    await vi.waitFor(() => expect(created).toHaveLength(2))
    created[1].onerror!()
    await expect(result).resolves.toBe('other')
    expect(created).toHaveLength(2)
  })
})
