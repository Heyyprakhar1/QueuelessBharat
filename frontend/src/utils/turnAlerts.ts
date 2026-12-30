/**
 * Turn-alert evaluation, deduplication, optional chime, and foreground Browser Notification helpers.
 *
 * Privacy & reliability guarantees:
 * - Zero Service Workers, zero VAPID/Web Push, zero SMS/WhatsApp.
 * - Browser Notification permission is requested ONLY on an explicit user gesture.
 * - OS notification payloads are strictly generic (never expose PII, tokens, or credentials).
 * - Never emits alerts from stale, offline, or unauthenticated state.
 */

export type TurnAlertKind = 'upcoming' | 'called' | 'recall'

export interface TurnAlertEvent {
  kind: TurnAlertKind
  sessionId: string
  tokenCode: string
  dedupeKey: string
}

export type BrowserNotifyState = 'unsupported' | 'default' | 'granted' | 'denied'

export interface TurnAlertTracker {
  lastStatusBySession: Record<string, string>
  emittedKeys: Set<string>
  recallCountBySession: Record<string, number>
}

export function createTurnAlertTracker(): TurnAlertTracker {
  return {
    lastStatusBySession: {},
    emittedKeys: new Set<string>(),
    recallCountBySession: {},
  }
}

export function resetTurnAlertTracker(tracker: TurnAlertTracker): void {
  tracker.lastStatusBySession = {}
  tracker.emittedKeys.clear()
  tracker.recallCountBySession = {}
}

/**
 * Evaluates a fresh, authoritative queue status snapshot and returns at most one
 * meaningful alert event if a new threshold or transition occurred.
 */
export function evaluateTurnAlert(
  tracker: TurnAlertTracker,
  input: {
    sessionId: string
    tokenCode: string
    status: string
    peopleAhead: number
    calledAt?: string | null
    updatedAt?: string | null
    isStale: boolean
    isOnline: boolean
    isAuthenticated: boolean
  }
): TurnAlertEvent | null {
  if (!input.isAuthenticated || !input.isOnline || input.isStale) {
    return null
  }
  const { sessionId, tokenCode, status, peopleAhead } = input
  const prevStatus = tracker.lastStatusBySession[sessionId]
  tracker.lastStatusBySession[sessionId] = status

  // Explicit recall transition: CALLED -> WAITING
  if (prevStatus === 'CALLED' && status === 'WAITING') {
    tracker.recallCountBySession[sessionId] = (tracker.recallCountBySession[sessionId] ?? 0) + 1
    const key = `recall:${sessionId}:${tracker.recallCountBySession[sessionId]}:${input.updatedAt ?? ''}`
    if (!tracker.emittedKeys.has(key)) {
      tracker.emittedKeys.add(key)
      return { kind: 'recall', sessionId, tokenCode, dedupeKey: key }
    }
    return null
  }

  // CALLED transition (re-call safe via called_at + recall count)
  if (status === 'CALLED') {
    const recallEpoch = tracker.recallCountBySession[sessionId] ?? 0
    const key = `called:${sessionId}:${input.calledAt ?? recallEpoch}`
    if (!tracker.emittedKeys.has(key)) {
      tracker.emittedKeys.add(key)
      return { kind: 'called', sessionId, tokenCode, dedupeKey: key }
    }
    return null
  }

  // Upcoming turn threshold: WAITING with 2 or fewer people ahead
  if (status === 'WAITING' && peopleAhead >= 0 && peopleAhead <= 2) {
    const recallEpoch = tracker.recallCountBySession[sessionId] ?? 0
    const key = `upcoming:${sessionId}:${recallEpoch}`
    if (!tracker.emittedKeys.has(key)) {
      tracker.emittedKeys.add(key)
      return { kind: 'upcoming', sessionId, tokenCode, dedupeKey: key }
    }
  }

  return null
}

export function getBrowserNotificationState(): BrowserNotifyState {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported'
  }
  const p = Notification.permission
  if (p === 'granted' || p === 'denied' || p === 'default') return p
  return 'default'
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotifyState> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported'
  }
  try {
    const result = await Notification.requestPermission()
    if (result === 'granted' || result === 'denied' || result === 'default') {
      return result
    }
    return 'default'
  } catch {
    return getBrowserNotificationState()
  }
}

export function sendGenericBrowserNotification(title: string, body: string, tag: string): void {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return
  if (Notification.permission !== 'granted') return
  try {
    const n = new Notification(title, {
      body,
      tag,
      requireInteraction: false,
      silent: false,
    })
    window.setTimeout(() => {
      try {
        n.close()
      } catch {
        // Ignore browser close errors
      }
    }, 10000)
  } catch {
    // Gracefully ignore OS notification errors; in-app alerts remain visible.
  }
}

export function playGentleChime(): void {
  if (typeof window === 'undefined') return
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) return
  try {
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(587.33, ctx.currentTime) // D5
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.14) // A5
    gain.gain.setValueAtTime(0.06, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.36)
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined)
    }, 500)
  } catch {
    // Audio playback blocked by browser policy; visual & screen-reader alerts remain active.
  }
}
