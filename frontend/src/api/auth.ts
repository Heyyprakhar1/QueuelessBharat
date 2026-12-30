import type {
  AdminCreateUserData,
  GoogleAuthConfig,
  LoginCredentials,
  RegisterData,
  StaffRegisterData,
  TokenResponse,
  User,
} from '../types/auth'
import {
  API_BASE_URL,
  ApiError,
  type RequestOptions,
  fetchWithTimeout,
  parseRetryAfterSeconds,
} from './client'

export type AuthSessionStatus =
  | 'restoring'
  | 'authenticated'
  | 'unauthenticated'
  | 'expired'

export interface AuthStateSnapshot {
  status: AuthSessionStatus
  user: User | null
  accessToken: string | null
}

export interface AuthenticatedFetchOptions extends RequestOptions {
  /**
   * Controls whether a 401 response may trigger a single refresh + retry.
   * Safe methods (GET/HEAD/OPTIONS) default to one retry; un-keyed mutations
   * default to 'none' to prevent silent duplicate side effects.
   */
  retryOn401?: 'safe' | 'idempotent' | 'none'
  idempotencyKey?: string
}

const LEGACY_TOKEN_KEY = 'queless_access_token'
const LEGACY_USER_KEY = 'queless_auth_user'
const CSRF_COOKIE_NAME = 'qb_csrf_token'
const AUTH_SYNC_CHANNEL_NAME = 'queless_auth_sync'
const AUTH_REFRESH_LOCK_NAME = 'queless_auth_refresh_lock'

type SyncMessage =
  | {
      type: 'SESSION_UPDATED'
      token: string
      expiresIn: number
      user: User
      updatedAt: number
      source?: 'login' | 'refresh'
    }
  | { type: 'LOGOUT'; updatedAt: number }
  | { type: 'SESSION_EXPIRED'; updatedAt: number }

let memoryAccessToken: string | null = null
let memoryUser: User | null = null
let memoryExpiresAtMs: number | null = null
let sessionStatus: AuthSessionStatus = 'restoring'
let hasEverAuthenticated = false

/**
 * Monotonic lifecycle epoch incremented whenever the user signs in, signs out,
 * switches accounts, or loses session validity. Prevents stale in-flight refresh
 * responses or cross-tab retries from resurrecting signed-out state or replaying
 * one user's request under another user's credentials.
 */
let authLifecycleEpoch = 0
let lastEventTs = 0
let lastInvalidationTs = 0
let lastCrossTabSyncAt = 0
let transientRenewalRetryUsed = false

let inFlightCsrfPromise: Promise<string> | null = null
let inFlightRefreshPromise: Promise<TokenResponse> | null = null
let renewalTimerId: ReturnType<typeof setTimeout> | null = null

const stateListeners = new Set<(snapshot: AuthStateSnapshot) => void>()

function nextEventTs(): number {
  const now = Date.now()
  lastEventTs = Math.max(now, lastEventTs + 1)
  return lastEventTs
}

function handleSyncMessage(msg: SyncMessage): void {
  if (!msg || typeof msg !== 'object') return

  if (msg.type === 'SESSION_UPDATED') {
    // Reject delayed SESSION_UPDATED broadcasts created before our most recent logout/expiry.
    if (msg.updatedAt <= lastInvalidationTs) {
      return
    }
    // Reject delayed sibling-tab refresh broadcasts after local logout/expiry;
    // only an explicit new login may transition an invalidated tab back to authenticated.
    if (lastInvalidationTs > 0 && sessionStatus !== 'authenticated' && msg.source !== 'login') {
      return
    }
    lastEventTs = Math.max(lastEventTs, msg.updatedAt)
    lastCrossTabSyncAt = Math.max(lastCrossTabSyncAt, msg.updatedAt)
    const userChanged = !memoryUser || memoryUser.id !== msg.user.id
    if (userChanged) {
      authLifecycleEpoch += 1
    }
    applyAuthenticatedMemorySession(msg.token, msg.expiresIn, msg.user, false, undefined, msg.source)
  } else if (msg.type === 'LOGOUT') {
    lastEventTs = Math.max(lastEventTs, msg.updatedAt)
    lastInvalidationTs = Math.max(lastInvalidationTs, msg.updatedAt)
    authLifecycleEpoch += 1
    clearInMemorySession('unauthenticated', { broadcast: false, resetHistory: true })
  } else if (msg.type === 'SESSION_EXPIRED') {
    lastEventTs = Math.max(lastEventTs, msg.updatedAt)
    lastInvalidationTs = Math.max(lastInvalidationTs, msg.updatedAt)
    authLifecycleEpoch += 1
    clearInMemorySession('expired', { broadcast: false })
  }
}

let broadcastChannel: BroadcastChannel | null = null
if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
  try {
    broadcastChannel = new BroadcastChannel(AUTH_SYNC_CHANNEL_NAME)
    broadcastChannel.onmessage = (event: MessageEvent<SyncMessage>) => {
      handleSyncMessage(event.data)
    }
  } catch {
    broadcastChannel = null
  }
}

export function purgeLegacyAuthStorage(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage?.removeItem(LEGACY_TOKEN_KEY)
    window.localStorage?.removeItem(LEGACY_USER_KEY)
    window.sessionStorage?.removeItem(LEGACY_TOKEN_KEY)
    window.sessionStorage?.removeItem(LEGACY_USER_KEY)
  } catch {
    // Ignore storage access errors in locked-down contexts
  }
}

purgeLegacyAuthStorage()

function emitStateSnapshot(): void {
  const snapshot = getAuthStateSnapshot()
  for (const listener of stateListeners) {
    try {
      listener(snapshot)
    } catch {
      // Ignore subscriber render errors
    }
  }
}

export function getAuthStateSnapshot(): AuthStateSnapshot {
  return {
    status: sessionStatus,
    user: memoryUser,
    accessToken: memoryAccessToken,
  }
}

export function subscribeAuthState(
  listener: (snapshot: AuthStateSnapshot) => void
): () => void {
  stateListeners.add(listener)
  return () => {
    stateListeners.delete(listener)
  }
}

export function getAuthToken(): string | null {
  return memoryAccessToken
}

export function getStoredUser(): User | null {
  return memoryUser
}

function clearRenewalTimer(): void {
  if (renewalTimerId !== null) {
    clearTimeout(renewalTimerId)
    renewalTimerId = null
  }
}

function scheduleProactiveRenewal(expiresInSeconds: number): void {
  clearRenewalTimer()
  if (typeof window === 'undefined' || !expiresInSeconds || expiresInSeconds <= 0) {
    return
  }
  const lifetimeMs = expiresInSeconds * 1000
  const leadMs = Math.min(60_000, Math.floor(lifetimeMs / 3))
  const delayMs = Math.max(2_000, lifetimeMs - leadMs)

  renewalTimerId = setTimeout(() => {
    if (sessionStatus !== 'authenticated') return
    void refreshAccessToken().catch(() => {
      // Retry at most once on transient network disruption if token still has remaining lifetime.
      if (
        (sessionStatus as AuthSessionStatus) === 'authenticated' &&
        !transientRenewalRetryUsed &&
        memoryExpiresAtMs !== null
      ) {
        const remainingMs = memoryExpiresAtMs - Date.now()
        if (remainingMs > 3_000) {
          transientRenewalRetryUsed = true
          renewalTimerId = setTimeout(() => {
            if (sessionStatus === 'authenticated') {
              void refreshAccessToken().catch(() => {})
            }
          }, Math.min(5_000, Math.floor(remainingMs / 2)))
        }
      }
    })
  }, delayMs)
}

function postSyncMessage(message: SyncMessage): void {
  if (!broadcastChannel) return
  try {
    broadcastChannel.postMessage(message)
  } catch {
    // Ignore closed-channel errors
  }
}

function applyAuthenticatedMemorySession(
  accessToken: string,
  expiresInSeconds: number,
  user: User,
  shouldBroadcast = true,
  eventTimestamp?: number,
  source: 'login' | 'refresh' = 'login'
): void {
  purgeLegacyAuthStorage()
  const ttlSeconds = Number.isFinite(expiresInSeconds) && expiresInSeconds > 0 ? expiresInSeconds : 900
  memoryAccessToken = accessToken
  memoryUser = user
  memoryExpiresAtMs = Date.now() + ttlSeconds * 1000
  sessionStatus = 'authenticated'
  hasEverAuthenticated = true
  transientRenewalRetryUsed = false

  scheduleProactiveRenewal(ttlSeconds)
  if (shouldBroadcast) {
    const updatedAt = eventTimestamp ?? nextEventTs()
    lastCrossTabSyncAt = Math.max(lastCrossTabSyncAt, updatedAt)
    postSyncMessage({
      type: 'SESSION_UPDATED',
      token: accessToken,
      expiresIn: ttlSeconds,
      user,
      updatedAt,
      source,
    })
  }
  emitStateSnapshot()
}

function clearInMemorySession(
  nextStatus: 'unauthenticated' | 'expired' = 'unauthenticated',
  options: { broadcast?: boolean; resetHistory?: boolean; eventTs?: number } = {}
): void {
  const { broadcast = true, resetHistory = false, eventTs } = options
  purgeLegacyAuthStorage()
  clearRenewalTimer()
  transientRenewalRetryUsed = false
  memoryAccessToken = null
  memoryUser = null
  memoryExpiresAtMs = null
  sessionStatus = nextStatus
  if (resetHistory) {
    hasEverAuthenticated = false
  }
  if (broadcast) {
    const ts = eventTs ?? nextEventTs()
    lastInvalidationTs = Math.max(lastInvalidationTs, ts)
    postSyncMessage({
      type: nextStatus === 'expired' ? 'SESSION_EXPIRED' : 'LOGOUT',
      updatedAt: ts,
    })
  }
  emitStateSnapshot()
}

export function setAuthSession(token: string, user: User, expiresIn = 900): void {
  authLifecycleEpoch += 1
  applyAuthenticatedMemorySession(token, expiresIn, user, true)
}

export function clearAuthSession(): void {
  authLifecycleEpoch += 1
  inFlightRefreshPromise = null
  clearInMemorySession('unauthenticated', { broadcast: true, resetHistory: true })
}

export function getAuthHeaders(): Record<string, string> {
  return memoryAccessToken ? { Authorization: `Bearer ${memoryAccessToken}` } : {}
}

export function readCsrfCookie(): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null
  const prefix = `${CSRF_COOKIE_NAME}=`
  const parts = document.cookie.split(';')
  for (const rawPart of parts) {
    const trimmed = rawPart.trim()
    if (trimmed.startsWith(prefix)) {
      const value = trimmed.slice(prefix.length)
      try {
        return decodeURIComponent(value)
      } catch {
        return value
      }
    }
  }
  return null
}

export async function ensureCsrfToken(): Promise<string> {
  const existing = readCsrfCookie()
  if (existing) {
    return existing
  }
  if (inFlightCsrfPromise) {
    return inFlightCsrfPromise
  }

  const csrfPromise = (async () => {
    const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/csrf`, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) {
      throw new Error(`Failed to initialize CSRF protection: HTTP ${response.status}`)
    }
    const payload = (await response.json()) as { csrf_token?: string }
    const token = readCsrfCookie() || payload.csrf_token
    if (!token) {
      throw new Error('CSRF token missing from server response')
    }
    return token
  })().finally(() => {
    if (inFlightCsrfPromise === csrfPromise) {
      inFlightCsrfPromise = null
    }
  })

  inFlightCsrfPromise = csrfPromise
  return csrfPromise
}

async function performRefreshNetworkRequest(expectedLifecycleEpoch: number): Promise<TokenResponse> {
  const csrfToken = await ensureCsrfToken()
  if (authLifecycleEpoch !== expectedLifecycleEpoch) {
    throw new Error('Authentication lifecycle changed prior to refresh.')
  }

  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'X-CSRF-Token': csrfToken,
    },
  })

  // Guard against resurrection if user logged out or switched accounts while request was in flight.
  if (authLifecycleEpoch !== expectedLifecycleEpoch) {
    throw new Error('Authentication state changed during refresh; ignoring stale refresh result.')
  }

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null)
    const detail = errorBody?.detail || `Refresh failed: HTTP ${response.status}`
    if (response.status === 401 || response.status === 403) {
      const nextState: 'expired' | 'unauthenticated' = hasEverAuthenticated
        ? 'expired'
        : 'unauthenticated'
      authLifecycleEpoch += 1
      clearInMemorySession(nextState, { broadcast: hasEverAuthenticated })
    }
    throw new Error(detail)
  }

  const data: TokenResponse = await response.json()
  if (authLifecycleEpoch !== expectedLifecycleEpoch) {
    throw new Error('Authentication state changed during refresh; ignoring stale refresh payload.')
  }

  applyAuthenticatedMemorySession(
    data.access_token,
    data.expires_in ?? 900,
    data.user,
    true,
    undefined,
    'refresh'
  )
  return data
}

async function executeCoordinatedRefresh(
  expectedLifecycleEpoch: number,
  failedToken?: string | null
): Promise<TokenResponse> {
  const syncBeforeLock = lastCrossTabSyncAt

  const runInsideLock = async (): Promise<TokenResponse> => {
    if (authLifecycleEpoch !== expectedLifecycleEpoch) {
      throw new Error('Authentication state changed while waiting for refresh lock.')
    }

    // If another request or sibling tab already rotated to a newer active token, reuse it.
    const rotatedInMemory =
      failedToken !== undefined &&
      failedToken !== null &&
      memoryAccessToken !== null &&
      memoryAccessToken !== failedToken &&
      memoryUser !== null &&
      memoryExpiresAtMs !== null &&
      memoryExpiresAtMs - Date.now() > 5_000

    const syncedBySiblingTab =
      lastCrossTabSyncAt > syncBeforeLock &&
      memoryAccessToken !== null &&
      memoryUser !== null &&
      memoryExpiresAtMs !== null &&
      memoryExpiresAtMs - Date.now() > 15_000

    if ((rotatedInMemory || syncedBySiblingTab) && memoryAccessToken && memoryUser) {
      const remainingSec = Math.max(
        1,
        Math.floor(((memoryExpiresAtMs ?? Date.now()) - Date.now()) / 1000)
      )
      return {
        access_token: memoryAccessToken,
        token_type: 'bearer',
        expires_in: remainingSec,
        user: memoryUser,
      }
    }

    return performRefreshNetworkRequest(expectedLifecycleEpoch)
  }

  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request(AUTH_REFRESH_LOCK_NAME, runInsideLock)
  }

  return runInsideLock()
}

export async function refreshAccessToken(
  options: { failedToken?: string | null } = {}
): Promise<TokenResponse> {
  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise
  }

  const refreshEpoch = authLifecycleEpoch
  const refreshPromise = executeCoordinatedRefresh(refreshEpoch, options.failedToken).finally(
    () => {
      if (inFlightRefreshPromise === refreshPromise) {
        inFlightRefreshPromise = null
      }
    }
  )
  inFlightRefreshPromise = refreshPromise

  return refreshPromise
}

export async function restoreSession(): Promise<User | null> {
  purgeLegacyAuthStorage()
  if (sessionStatus === 'expired') {
    return null
  }
  if (
    memoryAccessToken &&
    memoryUser &&
    memoryExpiresAtMs &&
    memoryExpiresAtMs - Date.now() > 15_000
  ) {
    sessionStatus = 'authenticated'
    emitStateSnapshot()
    return memoryUser
  }

  const restoreEpoch = authLifecycleEpoch
  // Avoid triggering an expected 403/401 POST /auth/refresh when no session-bound
  // CSRF cookie (`s.<session_id>....`) exists in the browser.
  const existingCsrf = readCsrfCookie()
  if (!existingCsrf || !existingCsrf.startsWith('s.')) {
    sessionStatus = 'unauthenticated'
    emitStateSnapshot()
    return null
  }

  sessionStatus = 'restoring'
  emitStateSnapshot()

  try {
    const refreshed = await refreshAccessToken()
    return refreshed.user
  } catch {
    if (
      authLifecycleEpoch === restoreEpoch &&
      (sessionStatus as AuthSessionStatus) === 'restoring'
    ) {
      sessionStatus = 'unauthenticated'
      emitStateSnapshot()
    }
    return null
  }
}

function isTokenExpiringSoon(): boolean {
  if (!memoryAccessToken || memoryExpiresAtMs === null) return false
  return memoryExpiresAtMs - Date.now() < 15_000
}

function resolveRetryEligibility(method: string, options: AuthenticatedFetchOptions): boolean {
  if (options.retryOn401 === 'none') return false
  if (options.retryOn401 === 'idempotent' && options.idempotencyKey) return true
  return method === 'GET' || method === 'HEAD' || method === 'OPTIONS'
}

export async function authenticatedFetch(
  url: string,
  options: AuthenticatedFetchOptions = {}
): Promise<Response> {
  const method = (options.method || 'GET').toUpperCase()
  const { retryOn401: _retryMode, idempotencyKey: _idemKey, ...requestOptions } = options

  const startLifecycleEpoch = authLifecycleEpoch
  const startUserId = memoryUser?.id ?? null

  if (sessionStatus === 'authenticated' && isTokenExpiringSoon()) {
    await refreshAccessToken().catch(() => {
      // Fall through cleanly to explicit HTTP handling
    })
  }

  if (authLifecycleEpoch !== startLifecycleEpoch) {
    throw new Error('Authentication session changed before request dispatch.')
  }

  const tokenForAttempt = memoryAccessToken

  const sendWithCurrentToken = (bearerToken: string | null) => {
    const mergedHeaders = new Headers(requestOptions.headers || {})
    if (bearerToken) {
      mergedHeaders.set('Authorization', `Bearer ${bearerToken}`)
    }
    return fetchWithTimeout(url, {
      ...requestOptions,
      credentials: requestOptions.credentials ?? 'include',
      headers: mergedHeaders,
    })
  }

  const firstResponse = await sendWithCurrentToken(tokenForAttempt)
  if (firstResponse.status !== 401) {
    return firstResponse
  }

  // Prevent replaying in-flight requests under a different user or after logout/switch.
  if (
    authLifecycleEpoch !== startLifecycleEpoch ||
    (startUserId !== null && memoryUser?.id !== startUserId)
  ) {
    return firstResponse
  }

  if (!hasEverAuthenticated && !tokenForAttempt) {
    return firstResponse
  }

  const canRetryOriginal = resolveRetryEligibility(method, options)
  if (!canRetryOriginal) {
    authLifecycleEpoch += 1
    clearInMemorySession('expired')
    return firstResponse
  }

  try {
    await refreshAccessToken({ failedToken: tokenForAttempt })
  } catch {
    return firstResponse
  }

  if (
    authLifecycleEpoch !== startLifecycleEpoch ||
    (sessionStatus as AuthSessionStatus) !== 'authenticated' ||
    (startUserId !== null && memoryUser?.id !== startUserId) ||
    !memoryAccessToken
  ) {
    return firstResponse
  }

  // At most one retry for the exact same user session.
  return sendWithCurrentToken(memoryAccessToken)
}

export async function login(credentials: LoginCredentials): Promise<TokenResponse> {
  purgeLegacyAuthStorage()
  const csrfToken = await ensureCsrfToken()
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/login`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-CSRF-Token': csrfToken,
    },
    body: JSON.stringify(credentials),
  })

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null)
    const detail = typeof errorBody?.detail === 'string' ? errorBody.detail : undefined
    throw new ApiError(
      response.status,
      detail || `Login failed: HTTP ${response.status}`,
      detail,
      parseRetryAfterSeconds(response.headers.get('Retry-After'))
    )
  }

  const data: TokenResponse = await response.json()
  authLifecycleEpoch += 1
  applyAuthenticatedMemorySession(
    data.access_token,
    data.expires_in ?? 900,
    data.user,
    true,
    undefined,
    'refresh'
  )
  return data
}

export async function register(data: RegisterData): Promise<TokenResponse> {
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/register`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      email: data.email,
      password: data.password,
      full_name: data.full_name,
    }),
  })

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null)
    const detail = typeof errorBody?.detail === 'string' ? errorBody.detail : undefined
    throw new ApiError(
      response.status,
      detail || `Registration failed: HTTP ${response.status}`,
      detail,
      parseRetryAfterSeconds(response.headers.get('Retry-After'))
    )
  }

  return login({ email: data.email, password: data.password })
}

export async function fetchGoogleAuthConfig(): Promise<GoogleAuthConfig> {
  try {
    const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/google/config`, {
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) {
      return { enabled: false, client_id: null }
    }
    return await response.json()
  } catch {
    return { enabled: false, client_id: null }
  }
}

export async function googleLogin(idToken: string): Promise<TokenResponse> {
  purgeLegacyAuthStorage()
  const csrfToken = await ensureCsrfToken()
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/google`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-CSRF-Token': csrfToken,
    },
    body: JSON.stringify({ id_token: idToken }),
  })

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null)
    const detail = typeof errorBody?.detail === 'string' ? errorBody.detail : undefined
    throw new ApiError(
      response.status,
      detail || `Google sign-in failed: HTTP ${response.status}`,
      detail,
      parseRetryAfterSeconds(response.headers.get('Retry-After'))
    )
  }

  const data: TokenResponse = await response.json()
  authLifecycleEpoch += 1
  applyAuthenticatedMemorySession(
    data.access_token,
    data.expires_in ?? 900,
    data.user,
    true,
    undefined,
    'refresh'
  )
  return data
}

export async function citizenAccess(_fullName: string, _email: string): Promise<TokenResponse> {
  throw new Error(
    'The unauthenticated citizen-access endpoint has been retired. Please use Sign in with Google.'
  )
}

export async function getMe(): Promise<User> {
  const startEpoch = authLifecycleEpoch
  if (!memoryAccessToken) {
    await refreshAccessToken()
  }
  if (authLifecycleEpoch !== startEpoch) {
    throw new Error('Authentication state changed during profile fetch.')
  }

  const response = await authenticatedFetch(`${API_BASE_URL}/api/v1/auth/me`, {
    headers: { Accept: 'application/json' },
    retryOn401: 'safe',
  })

  if (authLifecycleEpoch !== startEpoch) {
    throw new Error('Authentication state changed during profile fetch.')
  }

  if (!response.ok) {
    if (response.status === 401) {
      authLifecycleEpoch += 1
      clearInMemorySession('expired')
    }
    const errorBody = await response.json().catch(() => null)
    const detail = typeof errorBody?.detail === 'string' ? errorBody.detail : undefined
    throw new ApiError(
      response.status,
      detail || `Failed to fetch user: HTTP ${response.status}`,
      detail,
      parseRetryAfterSeconds(response.headers.get('Retry-After'))
    )
  }

  const user: User = await response.json()
  if (authLifecycleEpoch !== startEpoch) {
    throw new Error('Authentication state changed during profile fetch.')
  }
  memoryUser = user
  sessionStatus = 'authenticated'
  emitStateSnapshot()
  return user
}

export async function logout(): Promise<void> {
  const tokenToRevoke = memoryAccessToken
  const logoutTs = nextEventTs()
  lastInvalidationTs = Math.max(lastInvalidationTs, logoutTs)
  authLifecycleEpoch += 1
  inFlightRefreshPromise = null

  // Immediately clear memory and notify tabs so in-flight refreshes cannot resurrect state.
  clearInMemorySession('unauthenticated', {
    broadcast: true,
    resetHistory: true,
    eventTs: logoutTs,
  })

  try {
    const csrfToken = readCsrfCookie() || (await ensureCsrfToken())
    await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'X-CSRF-Token': csrfToken,
        ...(tokenToRevoke ? { Authorization: `Bearer ${tokenToRevoke}` } : {}),
      },
    })
  } catch {
    // Best-effort server revocation; memory & sibling tabs are already cleared.
  }
}

export async function requestStaffAccount(data: StaffRegisterData): Promise<User> {
  const response = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/staff-register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(data),
  })

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null)
    const detail = typeof errorBody?.detail === 'string' ? errorBody.detail : undefined
    throw new ApiError(
      response.status,
      detail || `Staff registration request failed: HTTP ${response.status}`,
      detail,
      parseRetryAfterSeconds(response.headers.get('Retry-After'))
    )
  }

  return response.json()
}

export async function listUsers(isActive?: boolean): Promise<User[]> {
  const query = isActive !== undefined ? `?is_active=${isActive}` : ''
  const response = await authenticatedFetch(`${API_BASE_URL}/api/v1/auth/admin/users${query}`, {
    headers: { Accept: 'application/json' },
    retryOn401: 'safe',
  })

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null)
    const detail = typeof errorBody?.detail === 'string' ? errorBody.detail : undefined
    throw new ApiError(
      response.status,
      detail || `Failed to fetch users: HTTP ${response.status}`,
      detail,
      parseRetryAfterSeconds(response.headers.get('Retry-After'))
    )
  }

  return response.json()
}

export async function activateUser(
  userId: string,
  assignedServiceId?: string | null
): Promise<User> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/api/v1/auth/admin/users/${userId}/activate`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      retryOn401: 'none',
      body: JSON.stringify(
        assignedServiceId ? { assigned_service_id: assignedServiceId } : {}
      ),
    }
  )

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null)
    const detail = typeof errorBody?.detail === 'string' ? errorBody.detail : undefined
    throw new ApiError(
      response.status,
      detail || `Failed to activate user: HTTP ${response.status}`,
      detail,
      parseRetryAfterSeconds(response.headers.get('Retry-After'))
    )
  }

  return response.json()
}

export async function createPrivilegedUser(data: AdminCreateUserData): Promise<User> {
  const response = await authenticatedFetch(`${API_BASE_URL}/api/v1/auth/admin/users`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    retryOn401: 'none',
    body: JSON.stringify(data),
  })

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null)
    const detail = typeof errorBody?.detail === 'string' ? errorBody.detail : undefined
    throw new ApiError(
      response.status,
      detail || `Failed to provision user: HTTP ${response.status}`,
      detail,
      parseRetryAfterSeconds(response.headers.get('Retry-After'))
    )
  }

  return response.json()
}
