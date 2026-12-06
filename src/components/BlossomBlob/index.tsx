import {
  getProbedBlossomBlobKind,
  probeBlossomBlobKind,
  TBlossomBlobKind
} from '@/lib/blossom-blob'
import blossomService from '@/services/blossom.service'
import { useEffect, useMemo, useState } from 'react'
import ExternalLink from '../ExternalLink'
import ImageGallery from '../ImageGallery'
import MediaPlayer from '../MediaPlayer'

// Fork-only (ChadFarrow/jumble). A link to a Blossom blob with no file
// extension (https://<server>/<sha256>). It shows as a link until the probe
// answers, then as a picture, or as MediaPlayer, which plays video or audio
// and falls back to the link for anything else.
export default function BlossomBlob({
  url,
  pubkey,
  mustLoad,
  enableLightbox
}: {
  url: string
  pubkey?: string
  mustLoad?: boolean
  enableLightbox?: boolean
}) {
  const [probed, setProbed] = useState<{ url: string; kind: TBlossomBlobKind } | null>(null)
  const kind = probed?.url === url ? probed.kind : getProbedBlossomBlobKind(url)
  // Its own one-image list, so the note's other images keep their lightbox order.
  const images = useMemo(() => [{ url, pubkey }], [url, pubkey])

  useEffect(() => {
    if (getProbedBlossomBlobKind(url)) return
    let cancelled = false
    probeBlossomBlobKind(url, {
      resolveUrl: async (u) => (pubkey ? blossomService.getValidUrl(u, pubkey) : u),
      nextUrl: async (u) => (pubkey ? blossomService.tryNextUrl(u) : null),
      onImage: (u, src) => blossomService.markAsSuccess(u, src)
    }).then((kind) => {
      if (!cancelled) setProbed({ url, kind })
    })
    return () => {
      cancelled = true
    }
  }, [url, pubkey])

  if (kind === 'image') {
    return (
      <ImageGallery
        images={images}
        start={0}
        end={1}
        mustLoad={mustLoad}
        enableLightbox={enableLightbox}
      />
    )
  }
  if (kind === 'other') {
    return <MediaPlayer src={url} pubkey={pubkey} mustLoad={mustLoad} />
  }
  return <ExternalLink url={url} />
}
