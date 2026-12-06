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

const probes = new BoundedMap<string, Promise<TBlossomBlobKind>>({ maxSize: 500 })
const results = new BoundedMap<string, TBlossomBlobKind>({ maxSize: 500 })

export function getProbedBlossomBlobKind(url: string): TBlossomBlobKind | undefined {
  return results.get(url)
}

/**
 * Loads the blob as an image once per URL. 'image' when it decodes, else
 * 'other' (video, audio, a page, or a server that failed). An <img> load needs
 * no CORS, and the browser keeps the picture for the real <img> after it.
 */
export function probeBlossomBlobKind(
  url: string,
  resolveUrl: (url: string) => Promise<string> = async (u) => u
): Promise<TBlossomBlobKind> {
  const pending = probes.get(url)
  if (pending) return pending

  const probe = resolveUrl(url)
    .catch(() => url)
    .then(
      (src) =>
        new Promise<TBlossomBlobKind>((resolve) => {
          const img = new Image()
          const done = (kind: TBlossomBlobKind) => {
            img.onload = null
            img.onerror = null
            img.src = ''
            results.set(url, kind)
            resolve(kind)
          }
          img.onload = () => done('image')
          img.onerror = () => done('other')
          img.src = src
        })
    )
  probes.set(url, probe)
  return probe
}
