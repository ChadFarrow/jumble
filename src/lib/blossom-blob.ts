import { BoundedMap } from './bounded-map'
import type { TEmbeddedNode } from './content-parser'

// Fork-only (ChadFarrow/jumble). A Blossom server serves a blob at
// https://<server>/<sha256> (BUD-01), often with no file extension, so
// isImage() cannot tell that such a link is a picture. Content marks these
// links, and the BlossomBlob component asks the browser whether the blob
// loads as an image.

const BLOSSOM_BLOB_PATH = /^\/[0-9a-f]{64}$/i

/** An https URL whose whole path is one sha256, with no extension. */
export function isBlossomBlobUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && BLOSSOM_BLOB_PATH.test(u.pathname)
  } catch {
    return false
  }
}

/** Turns each plain `url` node that is a Blossom blob URL into a `blossom-blob` node. */
export function markBlossomBlobNodes(nodes: TEmbeddedNode[]): TEmbeddedNode[] {
  return nodes.map((node) =>
    node.type === 'url' && isBlossomBlobUrl(node.data)
      ? { type: 'blossom-blob', data: node.data }
      : node
  )
}

export type TBlossomBlobKind = 'image' | 'other'

export type TBlossomBlobProbeOptions = {
  /** The first URL to load: the Blossom cache, or the URL itself. */
  resolveUrl?: (url: string) => Promise<string>
  /** The next server for the blob after a failed load, or null when none is left. */
  nextUrl?: (url: string) => Promise<string | null>
  /** Called with the URL that loaded as an image. */
  onImage?: (url: string, src: string) => void
}

// At most this many loads per probe (the first URL and its mirrors).
const MAX_LOADS = 5

const probes = new BoundedMap<string, Promise<TBlossomBlobKind>>({ maxSize: 500 })
const images = new BoundedMap<string, true>({ maxSize: 500 })

/** 'image' when an earlier probe loaded the URL as an image; else undefined. */
export function getProbedBlossomBlobKind(url: string): TBlossomBlobKind | undefined {
  return images.get(url) ? 'image' : undefined
}

function loadsAsImage(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image()
    const done = (ok: boolean) => {
      img.onload = null
      img.onerror = null
      img.src = ''
      resolve(ok)
    }
    img.onload = () => done(true)
    img.onerror = () => done(false)
    img.src = src
  })
}

/**
 * Loads the blob as an image, then from each mirror that nextUrl gives.
 * 'image' when one decodes, else 'other' (video, audio, a page, or no server
 * answered). An <img> load needs no CORS, and the browser keeps the picture
 * for the real <img> after it. Only 'image' is kept: after 'other' the next
 * caller probes again, so an outage or an offline start does not pin the link.
 */
export function probeBlossomBlobKind(
  url: string,
  {
    resolveUrl = async (u) => u,
    nextUrl = async () => null,
    onImage
  }: TBlossomBlobProbeOptions = {}
): Promise<TBlossomBlobKind> {
  const pending = probes.get(url)
  if (pending) return pending

  const probe = (async (): Promise<TBlossomBlobKind> => {
    let src: string | null = await resolveUrl(url).catch(() => url)
    for (let i = 0; src && i < MAX_LOADS; i++) {
      if (await loadsAsImage(src)) {
        images.set(url, true)
        onImage?.(url, src)
        return 'image'
      }
      src = await nextUrl(url).catch(() => null)
    }
    probes.delete(url)
    return 'other'
  })()
  probes.set(url, probe)
  return probe
}
