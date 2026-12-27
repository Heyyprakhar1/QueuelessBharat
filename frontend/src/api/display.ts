/**
 * Display credential management (authenticated) & public read-only board API client.
 */

import type {
  DisplayBoardResponse,
  DisplayMode,
  DisplayTokenInventoryResponse,
  DisplayTokenItem,
  DisplayTokenSecretResponse,
} from '../types/display'
import { authenticatedFetch } from './auth'
import { API_BASE_URL, ApiError, fetchWithTimeout, parseRetryAfterSeconds } from './client'

async function parseJsonOrThrow<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) {
    let detail: string | undefined
    try {
      const body = await response.json()
      if (typeof body?.detail === 'string') {
        detail = body.detail
      } else if (Array.isArray(body?.detail) && body.detail.length > 0) {
        const first = body.detail[0]
        detail = String(first?.msg || fallback)
      }
    } catch {
      // Ignore non-JSON error responses
    }
    const retryAfter = parseRetryAfterSeconds(response.headers.get('Retry-After'))
    throw new ApiError(
      response.status,
      detail || `${fallback} (HTTP ${response.status})`,
      detail,
      retryAfter
    )
  }
  return response.json() as Promise<T>
}

export async function fetchDisplayTokens(
  facilityId: string,
  includeInactive = false,
  signal?: AbortSignal
): Promise<DisplayTokenInventoryResponse> {
  const params = new URLSearchParams({
    include_inactive: String(includeInactive),
    limit: '50',
    offset: '0',
  })
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/display-tokens?${params.toString()}`,
    { headers: { Accept: 'application/json' }, cache: 'no-store', signal }
  )
  return parseJsonOrThrow<DisplayTokenInventoryResponse>(
    res,
    'Unable to load display screen credentials'
  )
}

export async function createDisplayToken(
  facilityId: string,
  payload: {
    label: string
    mode: DisplayMode
    allowed_service_ids: string[]
    expires_in_days: number
  }
): Promise<DisplayTokenSecretResponse> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/display-tokens`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      cache: 'no-store',
      body: JSON.stringify(payload),
    }
  )
  return parseJsonOrThrow<DisplayTokenSecretResponse>(res, 'Unable to create display credential')
}

export async function rotateDisplayToken(
  facilityId: string,
  tokenId: string,
  payload?: { label?: string; expires_in_days?: number }
): Promise<DisplayTokenSecretResponse> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/display-tokens/${encodeURIComponent(tokenId)}/rotate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      cache: 'no-store',
      body: JSON.stringify(payload ?? {}),
    }
  )
  return parseJsonOrThrow<DisplayTokenSecretResponse>(res, 'Unable to rotate display credential')
}

export async function revokeDisplayToken(
  facilityId: string,
  tokenId: string,
  reason?: string
): Promise<DisplayTokenItem> {
  const res = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/operations/facilities/${encodeURIComponent(facilityId)}/display-tokens/${encodeURIComponent(tokenId)}/revoke`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ reason: reason || null }),
    }
  )
  return parseJsonOrThrow<DisplayTokenItem>(res, 'Unable to revoke display credential')
}

/**
 * Fetches the public read-only queue display board using ONLY the X-Display-Token header.
 * Never sends cookies, staff JWTs, or query parameters; never logs the credential.
 */
export async function fetchDisplayBoard(
  token: string,
  signal?: AbortSignal
): Promise<DisplayBoardResponse> {
  const res = await fetchWithTimeout(`${API_BASE_URL}/api/v1/display/board`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'X-Display-Token': token,
    },
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    timeoutMs: 10000,
    signal,
  })
  return parseJsonOrThrow<DisplayBoardResponse>(res, 'Display board unavailable')
}

/**
 * Builds the one-time display URL carrying the credential strictly in the URL fragment (#...).
 * Prefers the server-validated DISPLAY_BASE_URL; falls back to window.location.origin for local dev.
 * Fragments are never sent in HTTP requests or Referer headers.
 */
export function buildDisplayShareUrl(rawToken: string, serverBaseUrl?: string | null): string {
  const base = (
    serverBaseUrl && serverBaseUrl.trim() !== ''
      ? serverBaseUrl.trim()
      : typeof window !== 'undefined'
        ? window.location.origin
        : ''
  ).replace(/\/+$/, '')
  return `${base}/display#${encodeURIComponent(rawToken)}`
}

/**
 * Masks the credential portion of a display URL for safe default display and screenshots.
 */
export function maskDisplayShareUrl(fullUrl: string): string {
  const idx = fullUrl.indexOf('#')
  if (idx === -1) return fullUrl
  return `${fullUrl.slice(0, idx)}#qbd_••••••••••••••••••••`
}

/**
 * Classifies whether a generated display URL is local-only or reachable from another device.
 */
export function isLocalOnlyDisplayUrl(fullUrl: string): boolean {
  try {
    const parsed = new URL(fullUrl)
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
