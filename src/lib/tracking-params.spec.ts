import { describe, expect, it } from 'vitest'
import { removeTrackingParams } from './tracking-params'

const clean = removeTrackingParams

describe('removeTrackingParams: YouTube', () => {
  it('drops si from a youtu.be link and keeps the timestamp', () => {
    expect(clean('https://youtu.be/70yU9bb9Mok?si=AbC-12_xY&t=42')).toBe(
      'https://youtu.be/70yU9bb9Mok?t=42'
    )
  })

  it('drops si when it is the only parameter', () => {
    expect(clean('https://youtu.be/70yU9bb9Mok?si=AbC-12_xY')).toBe('https://youtu.be/70yU9bb9Mok')
  })

  it('keeps v, t, list and index on youtube.com and drops si, feature and pp', () => {
    expect(
      clean(
        'https://www.youtube.com/watch?v=70yU9bb9Mok&si=AbC&list=PL123&index=4&t=95s&feature=shared&pp=ygUFaGVsbG8%3D'
      )
    ).toBe('https://www.youtube.com/watch?v=70yU9bb9Mok&list=PL123&index=4&t=95s')
  })

  it('cleans m.youtube.com and music.youtube.com', () => {
    expect(clean('https://m.youtube.com/watch?v=abc&feature=youtu.be')).toBe(
      'https://m.youtube.com/watch?v=abc'
    )
    expect(clean('https://music.youtube.com/watch?v=abc&si=xyz')).toBe(
      'https://music.youtube.com/watch?v=abc'
    )
  })
})

describe('removeTrackingParams: other hosts', () => {
  it('drops si from Spotify', () => {
    expect(clean('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=8f2a1b')).toBe(
      'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC'
    )
  })

  it('drops s and t on x.com and twitter.com', () => {
    expect(clean('https://x.com/jack/status/20?s=20&t=Ab12Cd')).toBe('https://x.com/jack/status/20')
    expect(clean('https://twitter.com/jack/status/20?t=Ab12Cd&s=46')).toBe(
      'https://twitter.com/jack/status/20'
    )
    expect(clean('https://mobile.twitter.com/jack/status/20?ref_src=twsrc%5Etfw')).toBe(
      'https://mobile.twitter.com/jack/status/20'
    )
  })

  it('leaves the X redirect page alone', () => {
    const url = 'https://x.com/i/redirect?url=https%3A%2F%2Fexample.com&t=1&s=2'
    expect(clean(url)).toBe(url)
  })

  it('drops TikTok _r and _t', () => {
    expect(clean('https://www.tiktok.com/@user/video/123?_r=1&_t=ZT-8abc&lang=en')).toBe(
      'https://www.tiktok.com/@user/video/123?lang=en'
    )
  })

  it('drops LinkedIn trk and trackingId', () => {
    expect(
      clean('https://www.linkedin.com/posts/someone_activity-1?trk=public_post&trackingId=a%3D%3D')
    ).toBe('https://www.linkedin.com/posts/someone_activity-1')
  })

  it('drops Reddit share_id, Facebook mibextid and Instagram igsh', () => {
    expect(
      clean('https://www.reddit.com/r/nostr/comments/abc/x/?share_id=Q1w2E3&utm_medium=android_app')
    ).toBe('https://www.reddit.com/r/nostr/comments/abc/x/')
    expect(clean('https://www.facebook.com/share/p/abc/?mibextid=WC7FNe')).toBe(
      'https://www.facebook.com/share/p/abc/'
    )
    expect(clean('https://www.instagram.com/p/Cabc123/?igsh=MWQ1ZGUxMzBkMA==')).toBe(
      'https://www.instagram.com/p/Cabc123/'
    )
  })
})

describe('removeTrackingParams: parameters for every host', () => {
  it('drops utm_* and click ids and keeps the rest in order', () => {
    expect(
      clean(
        'https://example.com/article?id=7&utm_source=newsletter&utm_medium=email&fbclid=IwAR0x&page=2&gclid=Cj0K&utm_campaign=fall'
      )
    ).toBe('https://example.com/article?id=7&page=2')
  })

  it('drops a link that has only tracking parameters down to the bare link', () => {
    expect(clean('https://example.com/post/1?utm_source=a&utm_medium=b&msclkid=c&mc_eid=d')).toBe(
      'https://example.com/post/1'
    )
  })

  it('drops a tracking parameter that has no value', () => {
    expect(clean('https://example.com/?utm_source&x=1')).toBe('https://example.com/?x=1')
  })

  it('drops every copy of a repeated tracking parameter', () => {
    expect(clean('https://example.com/?utm_source=a&x=1&utm_source=b')).toBe(
      'https://example.com/?x=1'
    )
  })

  it('matches a percent-encoded name', () => {
    expect(clean('https://example.com/?utm%5Fsource=a&x=1')).toBe('https://example.com/?x=1')
  })
})

describe('removeTrackingParams: names that mean something on other sites', () => {
  it.each([
    'https://example.com/video?t=30',
    'https://example.com/search?s=nostr',
    'https://example.com/page?si=1',
    'https://example.com/page?feature=dark-mode',
    'https://example.com/page?pp=2',
    'https://example.com/page?trk=1&_r=2&_t=3',
    'https://example.com/page?share_id=5&mibextid=6',
    'https://github.com/CodyTseng/jumble/blob/master/README.md?ref=main',
    'https://example.com/page?utm=1'
  ])('keeps %s', (url) => {
    expect(clean(url)).toBe(url)
  })

  it('keeps the YouTube timestamp t (only X drops t)', () => {
    expect(clean('https://youtu.be/abc?t=42')).toBe('https://youtu.be/abc?t=42')
  })

  it('applies host rules to the exact host or a subdomain only', () => {
    const lookAlike = 'https://youtube.com.evil.example/watch?v=1&si=2'
    const notYouTube = 'https://notyoutube.com/watch?v=1&si=2'
    const notX = 'https://notx.com/a?s=1&t=2'
    expect(clean(lookAlike)).toBe(lookAlike)
    expect(clean(notYouTube)).toBe(notYouTube)
    expect(clean(notX)).toBe(notX)
  })
})

describe('removeTrackingParams: the rest of the link stays byte for byte', () => {
  it('keeps percent-encoding, plus signs and case in the kept parameters', () => {
    expect(clean('https://Example.com/Path?Q=a+b%20C&utm_source=x&Z=%E2%9C%93')).toBe(
      'https://Example.com/Path?Q=a+b%20C&Z=%E2%9C%93'
    )
  })

  it('keeps an encoded link inside a value untouched', () => {
    const url = 'https://example.com/r?url=https%3A%2F%2Fa.com%2F%3Futm_source%3Dx'
    expect(clean(url)).toBe(url)
  })

  it('keeps the fragment', () => {
    expect(clean('https://example.com/a?utm_source=x#section-2')).toBe(
      'https://example.com/a#section-2'
    )
    expect(clean('https://youtu.be/abc?si=x#t=30')).toBe('https://youtu.be/abc#t=30')
  })

  it('does not treat a query-like part of the fragment as the query', () => {
    const url = 'https://example.com/#/route?utm_source=x'
    expect(clean(url)).toBe(url)
  })

  it('returns the same string when nothing is removed', () => {
    const text = 'https://example.com/a?b=1&c=2#d'
    expect(clean(text)).toBe(text)
  })

  it('is idempotent', () => {
    const text = 'see https://youtu.be/abc?si=x&t=4 and https://example.com/?utm_source=y&id=2'
    expect(clean(clean(text))).toBe(clean(text))
  })
})

describe('removeTrackingParams: text around the links', () => {
  it('cleans each link in text with prose and newlines', () => {
    expect(
      clean(
        'Watch this https://youtu.be/abc?si=x&t=4\nand read https://example.com/a?utm_source=y&id=2 today.'
      )
    ).toBe('Watch this https://youtu.be/abc?t=4\nand read https://example.com/a?id=2 today.')
  })

  it('keeps the brackets and punctuation around a link', () => {
    expect(clean('(https://example.com/c?utm_source=x).')).toBe('(https://example.com/c).')
    expect(clean('See https://youtu.be/abc?si=x, then https://youtu.be/def?si=y!')).toBe(
      'See https://youtu.be/abc, then https://youtu.be/def!'
    )
  })

  it('keeps a closing bracket that belongs to the link path', () => {
    expect(clean('https://en.wikipedia.org/wiki/Nostr_(protocol)?utm_source=x')).toBe(
      'https://en.wikipedia.org/wiki/Nostr_(protocol)'
    )
  })

  it.each([';', '|', ':', '@', '/', '?', '!', '$', '*', ','])(
    'keeps a tracking value that has %j in it (likely text joined to the link)',
    (ch) => {
      const text = `https://youtu.be/abc?si=x${ch}then`
      expect(clean(text)).toBe(text)
    }
  )

  it('keeps base64 padding in a value it removes', () => {
    expect(clean('https://www.instagram.com/reel/C1/?igsh=MWQ1ZA==&x=1')).toBe(
      'https://www.instagram.com/reel/C1/?x=1'
    )
  })

  it('stays fast with a very long run of closing brackets', () => {
    const tail = ')'.repeat(200000)
    expect(clean('https://youtu.be/abc?si=x' + tail)).toBe('https://youtu.be/abc' + tail)
  })

  it('never removes text that is joined to a tracking value', () => {
    const text = 'https://youtu.be/abc?si=x看这个'
    expect(clean(text)).toBe(text)
    const apostrophe = "https://youtu.be/abc?si=x's video"
    expect(clean(apostrophe)).toBe(apostrophe)
  })

  it.each([
    'just some words',
    'utm_source=x&fbclid=y',
    'nostr:npub177fz5zkm87jdmf0we2nz7mm7uc2e7l64uzqrv6rvdrsg8qkrg7yqx0aaq7',
    'wss://relay.example.com/?utm_source=x',
    'ftp://example.com/?utm_source=x',
    '',
    'https://example.com/no-query',
    'https://example.com'
  ])('leaves %j unchanged', (text) => {
    expect(clean(text)).toBe(text)
  })
})
