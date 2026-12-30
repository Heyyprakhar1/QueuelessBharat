import type { WaitEstimate } from '../types/queue'

/**
 * Single frontend constant matching backend `ESTIMATE_FRESHNESS_MAX_SECONDS`
 * (`backend/app/services/estimation_service.py` and `planner_service.py`).
 */
export const ESTIMATE_FRESHNESS_MAX_SECONDS = 1800

export type EstimatePresentationState =
  | 'fresh'
  | 'stale_historical'
  | 'simulated'
  | 'simulated_stale'
  | 'unverified_freshness'
  | 'unavailable'

export interface EstimatePresentation {
  state: EstimatePresentationState
  isCurrentLiveEstimate: boolean
  isHistoricalOrStale: boolean
  isSimulated: boolean
  isFreshnessUnverified: boolean
  effectiveFreshnessSeconds: number | null
}

/**
 * Classifies a queue wait estimate into an honest, unambiguous presentation state.
 * Never treats missing/invalid freshness timestamps as fresh.
 * Adds `elapsedSeconds` so an initially fresh estimate transitions to stale while
 * a page stays open past the freshness window.
 */
export function classifyEstimateState(
  estimate: WaitEstimate | null | undefined,
  options?: {
    isSimulated?: boolean
    elapsedSeconds?: number
    maxFreshnessSeconds?: number
  }
): EstimatePresentation {
  const isSimulated = Boolean(options?.isSimulated)
  const maxFresh = options?.maxFreshnessSeconds ?? ESTIMATE_FRESHNESS_MAX_SECONDS
  const elapsed =
    typeof options?.elapsedSeconds === 'number' &&
    Number.isFinite(options.elapsedSeconds) &&
    options.elapsedSeconds > 0
      ? Math.floor(options.elapsedSeconds)
      : 0

  if (!estimate || !estimate.is_available) {
    return {
      state: 'unavailable',
      isCurrentLiveEstimate: false,
      isHistoricalOrStale: false,
      isSimulated,
      isFreshnessUnverified: false,
      effectiveFreshnessSeconds: null,
    }
  }

  const rawFresh = estimate.freshness_seconds
  const hasValidFreshness =
    typeof rawFresh === 'number' && Number.isFinite(rawFresh) && rawFresh >= 0

  if (!hasValidFreshness) {
    return {
      state: isSimulated ? 'simulated' : 'unverified_freshness',
      isCurrentLiveEstimate: false,
      isHistoricalOrStale: false,
      isSimulated,
      isFreshnessUnverified: true,
      effectiveFreshnessSeconds: null,
    }
  }

  const effectiveFreshness = Math.floor(rawFresh) + elapsed
  const isStale = effectiveFreshness > maxFresh

  if (isSimulated) {
    return {
      state: isStale ? 'simulated_stale' : 'simulated',
      isCurrentLiveEstimate: false,
      isHistoricalOrStale: isStale,
      isSimulated: true,
      isFreshnessUnverified: false,
      effectiveFreshnessSeconds: effectiveFreshness,
    }
  }

  if (isStale) {
    return {
      state: 'stale_historical',
      isCurrentLiveEstimate: false,
      isHistoricalOrStale: true,
      isSimulated: false,
      isFreshnessUnverified: false,
      effectiveFreshnessSeconds: effectiveFreshness,
    }
  }

  return {
    state: 'fresh',
    isCurrentLiveEstimate: true,
    isHistoricalOrStale: false,
    isSimulated: false,
    isFreshnessUnverified: false,
    effectiveFreshnessSeconds: effectiveFreshness,
  }
}

export function formatFreshnessAge(seconds: number | null | undefined, lang: 'en' | 'hi'): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    return lang === 'hi' ? 'समय उपलब्ध नहीं' : 'age unavailable'
  }
  const rounded = Math.floor(seconds)
  if (rounded < 60) {
    return lang === 'hi' ? `${rounded} सेकंड पहले` : `${rounded}s ago`
  }
  const mins = Math.floor(rounded / 60)
  if (mins < 60) {
    return lang === 'hi' ? `${mins} मिनट पहले` : `${mins} min ago`
  }
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  if (remMins === 0) {
    return lang === 'hi' ? `${hours} घंटे पहले` : `${hours}h ago`
  }
  return lang === 'hi' ? `${hours} घंटे ${remMins} मिनट पहले` : `${hours}h ${remMins}m ago`
}
