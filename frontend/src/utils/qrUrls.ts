/**
 * Secure canonical public QR URL builder & validator (Phase 3A.6B Batch 3).
 *
 * Security invariants:
 * - Uses only server-validated PUBLIC_APP_BASE_URL (or window.location.origin in local dev).
 * - Never trusts arbitrary Host or X-Forwarded-Host headers.
 * - Restricts paths strictly to /facilities/:slug and /facilities/:slug/services/:uuid.
 * - Forbids fragments, embedded credentials, management paths, tokens, and PII query params.
 */

const ALLOWED_QUERY_KEYS = new Set(['entry', 'sim'])
const FORBIDDEN_SUBSTRINGS = ['qbd_', 'token=', 'access_token', 'authorization', 'secret', 'password']
const PUBLIC_PATH_RE =
  /^\/facilities\/[A-Za-z0-9][A-Za-z0-9_-]{0,120}(?:\/services\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})?$/

export function resolveQrOrigin(serverBaseUrl?: string | null): string {
  const raw =
    serverBaseUrl && serverBaseUrl.trim() !== ''
      ? serverBaseUrl.trim()
      : typeof window !== 'undefined'
        ? window.location.origin
        : ''
  return raw.replace(/\/+$/, '')
}

export function isLocalOnlyOrigin(url: string): boolean {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local')
    )
  } catch {
    return true
  }
}

export function assertSafeQrDestination(fullUrl: string): string {
  const parsed = new URL(fullUrl)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('QR URL must use http:// or https://')
  }
  if (parsed.username || parsed.password) {
    throw new Error('QR URL must not contain embedded credentials')
  }
  if (parsed.hash) {
    throw new Error('QR URL must not contain fragments')
  }
  if (!PUBLIC_PATH_RE.test(parsed.pathname)) {
    throw new Error('QR URL path must target a public facility or service route')
  }
  for (const key of parsed.searchParams.keys()) {
    if (!ALLOWED_QUERY_KEYS.has(key)) {
      throw new Error(`Disallowed QR query parameter: ${key}`)
    }
  }
  const lower = fullUrl.toLowerCase()
  for (const forbidden of FORBIDDEN_SUBSTRINGS) {
    if (lower.includes(forbidden)) {
      throw new Error('QR URL must never contain credentials or sensitive identifiers')
    }
  }
  return parsed.toString()
}

export function buildPublicFacilityQrUrl(params: {
  slug: string
  serverBaseUrl?: string | null
  isSimulated?: boolean
  includeEntryHint?: boolean
}): string {
  const origin = resolveQrOrigin(params.serverBaseUrl)
  const slug = encodeURIComponent(params.slug.trim())
  const search = new URLSearchParams()
  if (params.includeEntryHint !== false) search.set('entry', 'qr')
  if (params.isSimulated) search.set('sim', '1')
  const qs = search.toString()
  return assertSafeQrDestination(`${origin}/facilities/${slug}${qs ? `?${qs}` : ''}`)
}

export function buildPublicServiceQrUrl(params: {
  slug: string
  serviceId: string
  serverBaseUrl?: string | null
  isSimulated?: boolean
  includeEntryHint?: boolean
}): string {
  const origin = resolveQrOrigin(params.serverBaseUrl)
  const slug = encodeURIComponent(params.slug.trim())
  const serviceId = encodeURIComponent(params.serviceId.trim())
  const search = new URLSearchParams()
  if (params.includeEntryHint !== false) search.set('entry', 'qr')
  if (params.isSimulated) search.set('sim', '1')
  const qs = search.toString()
  return assertSafeQrDestination(
    `${origin}/facilities/${slug}/services/${serviceId}${qs ? `?${qs}` : ''}`
  )
}
