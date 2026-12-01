import { URL_REGEX } from '@/constants'

// Removes tracking parameters from the links in a piece of text, for example
// when a link is pasted into the post editor. Fork-only (ChadFarrow/jumble).
//
// Only parameters that never change the page are removed. Each one is in the
// ClearURLs rule list (github.com/ClearURLs/Rules, data.min.json); a name that
// some sites use for content (t, s, si, feature, ref ...) is removed only on
// the hosts listed for it. Every other part of the text stays byte for byte:
// the query is edited as a string, never rebuilt with URL.toString().

/** Removed from a link on any host. */
const ANY_HOST_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'yclid',
  'twclid',
  'srsltid',
  'mc_cid',
  'mc_eid',
  '_ga',
  '_gl',
  '_hsenc',
  'mkt_tok',
  'oly_anon_id',
  'oly_enc_id',
  'vero_id',
  'rb_clickid',
  'igsh',
  'igshid'
])
const ANY_HOST_PREFIXES = ['utm_']

type THostRule = {
  /** The host itself or any subdomain of it. */
  hosts: string[]
  params: string[]
  /** Paths where the rule does not apply. */
  skipPathPrefixes?: string[]
}

const HOST_RULES: THostRule[] = [
  // t (the start time), v, list and index stay.
  { hosts: ['youtube.com', 'youtu.be'], params: ['si', 'feature', 'pp'] },
  { hosts: ['spotify.com'], params: ['si'] },
  {
    hosts: ['x.com', 'twitter.com'],
    params: ['s', 't', 'ref_src', 'ref_url'],
    skipPathPrefixes: ['/i/redirect']
  },
  { hosts: ['tiktok.com'], params: ['_r', '_t'] },
  { hosts: ['linkedin.com'], params: ['trk', 'trackingId', 'refId', 'lipi'] },
  { hosts: ['reddit.com'], params: ['share_id', 'rdt'] },
  { hosts: ['facebook.com'], params: ['mibextid'] }
]

// A value is removed only when it is made of these characters. Tracking values
// are short tokens of letters, digits, - . _ ~, percent escapes, + and = (base64
// padding). Any other character is more likely text that was typed right after
// the link with no space, so such a parameter stays as it is.
const SAFE_VALUE = /^[A-Za-z0-9\-._~%+=]*$/

function hostMatches(hostname: string, host: string) {
  return hostname === host || hostname.endsWith('.' + host)
}

function hostParamsFor(url: URL): Set<string> {
  const params = new Set<string>()
  for (const rule of HOST_RULES) {
    if (!rule.hosts.some((host) => hostMatches(url.hostname, host))) continue
    if (rule.skipPathPrefixes?.some((prefix) => url.pathname.startsWith(prefix))) continue
    rule.params.forEach((param) => params.add(param))
  }
  return params
}

function decodeName(name: string) {
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

function isTracking(part: string, hostParams: Set<string>) {
  const eq = part.indexOf('=')
  const name = decodeName(eq === -1 ? part : part.slice(0, eq))
  const value = eq === -1 ? '' : part.slice(eq + 1)
  if (!SAFE_VALUE.test(value)) return false
  return (
    ANY_HOST_PARAMS.has(name) ||
    ANY_HOST_PREFIXES.some((prefix) => name.startsWith(prefix)) ||
    hostParams.has(name)
  )
}

function cleanUrl(link: string): string {
  const hashAt = link.indexOf('#')
  const beforeHash = hashAt === -1 ? link : link.slice(0, hashAt)
  const fragment = hashAt === -1 ? '' : link.slice(hashAt)
  const queryAt = beforeHash.indexOf('?')
  if (queryAt === -1) return link

  let url: URL
  try {
    url = new URL(link)
  } catch {
    return link
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return link

  const hostParams = hostParamsFor(url)
  const parts = beforeHash.slice(queryAt + 1).split('&')
  const kept = parts.filter((part) => !isTracking(part, hostParams))
  if (kept.length === parts.length) return link

  const query = kept.some((part) => part !== '') ? '?' + kept.join('&') : ''
  return beforeHash.slice(0, queryAt) + query + fragment
}

// URL_REGEX lets a link end with ")". When the link has more ")" than "(",
// the last one closes the text around it, as in "(see https://...)".
// The brackets are counted once, so the time stays linear in the length.
function splitClosingBrackets(match: string): [string, string] {
  let open = 0
  let close = 0
  for (const ch of match) {
    if (ch === '(') open++
    else if (ch === ')') close++
  }
  let end = match.length
  while (end > 0 && match[end - 1] === ')' && open < close) {
    end--
    close--
  }
  return [match.slice(0, end), match.slice(end)]
}

/**
 * Removes known tracking parameters from each http(s) link in the text.
 * Returns the same string when nothing is removed.
 */
export function removeTrackingParams(text: string): string {
  if (!text.includes('?')) return text
  // URL_REGEX is shared and global: replace() resets its lastIndex; never call
  // test() or exec() on it here.
  const cleaned = text.replace(URL_REGEX, (match) => {
    const [link, tail] = splitClosingBrackets(match)
    return cleanUrl(link) + tail
  })
  return cleaned === text ? text : cleaned
}
