import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import { fetchDisplayBoard } from '../api/display'
import { MoonIcon, SunIcon, WayfinderMark } from '../components/citizen/CitizenIcons'
import { useTheme } from '../context/ThemeContext'
import { DISPLAY_COPY, useLanguage } from '../i18n'
import type { Language } from '../i18n'
import type { DisplayBoardResponse } from '../types/display'

const POLL_INTERVAL_MS = 5000
const STALE_CLEAR_MS = 20000
const MAX_BACKOFF_MS = 16000
const TOKEN_FORMAT = /^qbd_[A-Za-z0-9_-]{43}$/

type DisplayScreenState =
  | 'missing_credential'
  | 'connecting'
  | 'live'
  | 'auth_error'
  | 'ineligible'
  | 'rate_limited'
  | 'disconnected'

function extractCredentialFromFragment(): string | null {
  if (typeof window === 'undefined') return null
  const rawHash = window.location.hash
  if (!rawHash || rawHash.length <= 1) return null
  const stripped = rawHash.slice(1)
  try {
    const decoded = decodeURIComponent(stripped).trim()
    if (decoded.startsWith('token=')) {
      return decoded.slice(6).trim() || null
    }
    return decoded || null
  } catch {
    return stripped.trim() || null
  }
}

function formatFacilityClock(date: Date, language: Language, timeZone?: string): string {
  const locale = language === 'hi' ? 'hi-IN' : 'en-IN'
  try {
    return date.toLocaleTimeString(locale, {
      timeZone: timeZone || 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    })
  } catch {
    return date.toLocaleTimeString(locale, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    })
  }
}

function formatFacilityDate(date: Date, language: Language, timeZone?: string): string {
  const locale = language === 'hi' ? 'hi-IN' : 'en-IN'
  try {
    return date.toLocaleDateString(locale, {
      timeZone: timeZone || 'Asia/Kolkata',
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })
  } catch {
    return date.toLocaleDateString(locale, {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })
  }
}

export const DisplayBoardPage: React.FC = () => {
  const { theme, toggleTheme } = useTheme()
  const { language, setLanguage } = useLanguage()
  const copy = DISPLAY_COPY[language]
  const copyRef = useRef(copy)
  copyRef.current = copy

  // Credential lives strictly in memory — never localStorage, sessionStorage, URL, or logs.
  const credentialRef = useRef<string | null>(null)
  const initializedRef = useRef(false)
  const lastSuccessMsRef = useRef<number | null>(null)
  const failureCountRef = useRef(0)
  const pollTimerRef = useRef<number | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const stoppedRef = useRef(false)
  const seqRef = useRef(0)

  const [screenState, setScreenState] = useState<DisplayScreenState>('connecting')
  const [board, setBoard] = useState<DisplayBoardResponse | null>(null)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null)
  const [facilityMeta, setFacilityMeta] = useState<{
    name: string
    timezone: string
    screenLabel: string
    isPreview: boolean
  } | null>(null)
  const [statusMessageKey, setStatusMessageKey] = useState<
    | ''
    | 'missing_credential'
    | 'invalid_format'
    | 'auth_error'
    | 'ineligible'
    | 'rate_limited'
    | 'service_unavailable'
    | 'disconnected_stale'
    | 'disconnected_retrying'
    | 'stale_cleared'
  >('')
  const [statusRetrySecs, setStatusRetrySecs] = useState<number>(10)
  const [retryCountdown, setRetryCountdown] = useState<number | null>(null)
  const [nowTick, setNowTick] = useState<Date>(() => new Date())

  const clearScheduledPoll = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  const clearSensitiveBoard = useCallback(() => {
    seqRef.current += 1
    setBoard(null)
  }, [])

  const scheduleNext = useCallback(
    (delayMs: number, runFn: () => void) => {
      clearScheduledPoll()
      if (stoppedRef.current) return
      pollTimerRef.current = window.setTimeout(runFn, delayMs)
    },
    [clearScheduledPoll]
  )

  const runPoll = useCallback(async () => {
    const token = credentialRef.current
    if (!token || stoppedRef.current) return

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const seq = ++seqRef.current

    try {
      const data = await fetchDisplayBoard(token, controller.signal)
      if (seq !== seqRef.current || stoppedRef.current) return

      failureCountRef.current = 0
      const receivedAt = new Date()
      lastSuccessMsRef.current = receivedAt.getTime()
      setBoard(data)
      setFacilityMeta({
        name: data.facility.name,
        timezone: data.facility.timezone,
        screenLabel: data.screen_label,
        isPreview: data.is_simulated_preview,
      })
      setLastUpdatedAt(receivedAt)
      setRetryCountdown(null)
      setStatusMessageKey('')
      setScreenState('live')

      const intervalMs = Math.max(3000, (data.refresh_interval_seconds || 5) * 1000)
      scheduleNext(intervalMs, () => void runPoll())
    } catch (err) {
      if (controller.signal.aborted || seq !== seqRef.current || stoppedRef.current) return

      if (err instanceof ApiError) {
        if (err.status === 401 || err.status === 400) {
          // Invalid, malformed, expired, or revoked credential: stop polling & clear immediately.
          stoppedRef.current = true
          credentialRef.current = null
          clearScheduledPoll()
          abortRef.current?.abort()
          clearSensitiveBoard()
          setLastUpdatedAt(null)
          lastSuccessMsRef.current = null
          setRetryCountdown(null)
          setScreenState('auth_error')
          setStatusMessageKey('auth_error')
          return
        }

        if (err.status === 403) {
          // Facility or service lost eligibility: clear board immediately & keep safe message.
          clearScheduledPoll()
          abortRef.current?.abort()
          clearSensitiveBoard()
          setRetryCountdown(null)
          setScreenState('ineligible')
          setStatusMessageKey('ineligible')
          // Retry slowly (every 15s) to recover if eligibility returns, without displaying stale data.
          scheduleNext(15000, () => void runPoll())
          return
        }

        if (err.status === 429 || err.status === 503) {
          const retrySecs = Math.min(60, Math.max(2, err.retryAfterSeconds ?? 10))
          setRetryCountdown(retrySecs)
          setStatusRetrySecs(retrySecs)
          setScreenState('rate_limited')
          setStatusMessageKey(err.status === 429 ? 'rate_limited' : 'service_unavailable')
          if (
            lastSuccessMsRef.current !== null &&
            Date.now() - lastSuccessMsRef.current >= STALE_CLEAR_MS
          ) {
            clearSensitiveBoard()
          }
          scheduleNext(retrySecs * 1000, () => void runPoll())
          return
        }
      }

      // Transient network / server failure: bounded exponential backoff.
      failureCountRef.current += 1
      const expDelay = Math.min(
        MAX_BACKOFF_MS,
        POLL_INTERVAL_MS * Math.pow(1.5, Math.min(failureCountRef.current, 4))
      )
      const isStaleNow =
        lastSuccessMsRef.current === null ||
        Date.now() - lastSuccessMsRef.current >= STALE_CLEAR_MS

      if (isStaleNow) {
        clearSensitiveBoard()
        setScreenState('disconnected')
        setStatusMessageKey('disconnected_stale')
      } else {
        setScreenState('disconnected')
        setStatusMessageKey('disconnected_retrying')
      }
      scheduleNext(Math.round(expDelay), () => void runPoll())
    }
  }, [clearSensitiveBoard, scheduleNext])

  useEffect(() => {
    document.title = copy.pageTitle
  }, [copy.pageTitle])

  // Extract credential from URL fragment, strip immediately via history.replaceState.
  // Also handles same-route hash changes (e.g. pasting a new display link into an open tab).
  useEffect(() => {
    document.title = copyRef.current.pageTitle

    const ingestFragmentCredential = (isHashEvent: boolean) => {
      const extracted = extractCredentialFromFragment()
      if (typeof window !== 'undefined' && window.location.hash) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search)
      }

      if (!extracted) {
        if (isHashEvent) return
        credentialRef.current = null
        clearSensitiveBoard()
        setScreenState('missing_credential')
        setStatusMessageKey('missing_credential')
        return
      }

      if (!TOKEN_FORMAT.test(extracted)) {
        stoppedRef.current = true
        clearScheduledPoll()
        abortRef.current?.abort()
        credentialRef.current = null
        clearSensitiveBoard()
        setScreenState('auth_error')
        setStatusMessageKey('invalid_format')
        return
      }

      // Reset prior screen state cleanly when loading a new credential
      clearScheduledPoll()
      abortRef.current?.abort()
      clearSensitiveBoard()
      setFacilityMeta(null)
      setLastUpdatedAt(null)
      lastSuccessMsRef.current = null
      failureCountRef.current = 0
      setRetryCountdown(null)
      setStatusMessageKey('')
      credentialRef.current = extracted
      stoppedRef.current = false
      setScreenState('connecting')
      void runPoll()
    }

    if (!initializedRef.current) {
      initializedRef.current = true
      ingestFragmentCredential(false)
    } else if (credentialRef.current) {
      stoppedRef.current = false
      void runPoll()
    }

    const onHashChange = () => {
      if (window.location.hash && window.location.hash.length > 1) {
        ingestFragmentCredential(true)
      }
    }
    window.addEventListener('hashchange', onHashChange)

    return () => {
      window.removeEventListener('hashchange', onHashChange)
      stoppedRef.current = true
      clearScheduledPoll()
      abortRef.current?.abort()
    }
  }, [clearScheduledPoll, clearSensitiveBoard, runPoll])

  // 1-second local clock & strict 20-second stale watchdog that clears outdated calls.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = new Date()
      setNowTick(now)
      setRetryCountdown((prev) => (prev !== null && prev > 1 ? prev - 1 : prev))

      if (
        lastSuccessMsRef.current !== null &&
        now.getTime() - lastSuccessMsRef.current >= STALE_CLEAR_MS &&
        board !== null
      ) {
        clearSensitiveBoard()
        setScreenState((prev) => (prev === 'auth_error' || prev === 'ineligible' ? prev : 'disconnected'))
        setStatusMessageKey('stale_cleared')
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [board, clearSensitiveBoard])

  const activeTimezone = board?.facility.timezone || facilityMeta?.timezone || 'Asia/Kolkata'
  const showPreviewBanner = Boolean(board?.is_simulated_preview || facilityMeta?.isPreview)
  const showNonProdLiveBanner = Boolean(
    board && !board.is_simulated_preview && !board.is_production
  )
  const callingOverflow = board ? Math.max(0, board.counts.now_calling - board.now_calling.length) : 0
  const inServiceOverflow = board ? Math.max(0, board.counts.in_service - board.in_service.length) : 0
  const waitingOverflow = board ? Math.max(0, board.counts.waiting - board.next_waiting.length) : 0

  const statusMessage = (() => {
    switch (statusMessageKey) {
      case 'missing_credential':
        return copy.msgMissingCredential
      case 'invalid_format':
        return copy.msgInvalidFormat
      case 'auth_error':
        return copy.msgAuthError
      case 'ineligible':
        return copy.msgIneligible
      case 'rate_limited':
        return copy.msgRateLimited(retryCountdown ?? statusRetrySecs)
      case 'service_unavailable':
        return copy.msgServiceUnavailable(retryCountdown ?? statusRetrySecs)
      case 'disconnected_stale':
        return copy.msgDisconnectedStale
      case 'disconnected_retrying':
        return copy.msgDisconnectedRetrying
      case 'stale_cleared':
        return copy.msgStaleCleared
      default:
        return copy.msgWaitingSnapshot
    }
  })()

  const statusBadge = (() => {
    if (screenState === 'live') {
      if (board?.is_simulated_preview) {
        return (
          <span
            role="status"
            data-testid="display-connection-status"
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-[var(--qb-warn-line)] bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)] text-[13px] lg:text-[15px] font-semibold whitespace-nowrap"
          >
            <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full bg-current" />
            {copy.statusPreview}
          </span>
        )
      }
      return (
        <span
          role="status"
          data-testid="display-connection-status"
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-[var(--qb-ok-line)] bg-[var(--qb-ok-bg)] text-[var(--qb-ok-ink)] text-[13px] lg:text-[15px] font-semibold whitespace-nowrap"
        >
          <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full bg-current" />
          {copy.statusLive}
        </span>
      )
    }
    if (screenState === 'connecting') {
      return (
        <span
          role="status"
          data-testid="display-connection-status"
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-[var(--qb-border-strong)] bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)] text-[13px] lg:text-[15px] font-semibold whitespace-nowrap"
        >
          {copy.statusConnecting}
        </span>
      )
    }
    if (screenState === 'rate_limited') {
      return (
        <span
          role="status"
          data-testid="display-connection-status"
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-[var(--qb-warn-line)] bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)] text-[13px] lg:text-[15px] font-semibold whitespace-nowrap"
        >
          {copy.statusPaused(retryCountdown)}
        </span>
      )
    }
    if (screenState === 'ineligible' || screenState === 'auth_error') {
      return (
        <span
          role="alert"
          data-testid="display-connection-status"
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-[var(--qb-err-line)] bg-[var(--qb-err-bg)] text-[var(--qb-err-ink)] text-[13px] lg:text-[15px] font-semibold whitespace-nowrap"
        >
          {copy.statusUnavailable}
        </span>
      )
    }
    return (
      <span
        role="alert"
        data-testid="display-connection-status"
        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-[var(--qb-err-line)] bg-[var(--qb-err-bg)] text-[var(--qb-err-ink)] text-[13px] lg:text-[15px] font-semibold whitespace-nowrap"
      >
        {copy.statusDisconnected}
      </span>
    )
  })()

  return (
    <div
      data-testid="standalone-display-page"
      className="min-h-screen flex flex-col bg-[var(--qb-bg)] text-[var(--qb-text)] select-none"
    >
      <div className="qb-brand-rule shrink-0" aria-hidden="true" />

      {/* Unmistakable persistent simulated preview warning */}
      {showPreviewBanner && (
        <div
          role="alert"
          data-testid="display-preview-warning"
          className="w-full px-4 sm:px-8 py-2.5 lg:py-3 bg-[var(--qb-warn-bg)] border-b-2 border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-center font-semibold text-[13px] sm:text-[15px] lg:text-[18px] tracking-wide"
        >
          {copy.previewBanner}
        </div>
      )}

      {/* Explicit non-production environment notice on development/test live boards */}
      {showNonProdLiveBanner && board && (
        <div
          role="status"
          data-testid="display-nonprod-banner"
          className="w-full px-4 sm:px-8 py-1.5 bg-[var(--ctrl-info-bg)] border-b border-[var(--ctrl-info-line)] text-[var(--ctrl-info-ink)] text-center font-medium text-[11.5px] sm:text-[12.5px] lg:text-[13.5px] tracking-wide"
        >
          {copy.nonProdBanner(board.environment)}
        </div>
      )}

      {/* Standalone TV/Kiosk Header — zero portal navigation */}
      <header className="px-3.5 sm:px-8 lg:px-10 py-3 sm:py-3.5 lg:py-5 border-b border-[var(--qb-border)] bg-[var(--qb-surface)] flex flex-wrap items-center justify-between gap-3 shrink-0 min-w-0">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="shrink-0">
            <WayfinderMark size={38} />
          </div>
          <div className="min-w-0">
            <h1
              data-testid="display-facility-name"
              className="font-display font-bold text-[18px] sm:text-[24px] lg:text-[30px] xl:text-[36px] leading-tight tracking-tight text-[var(--qb-text)] line-clamp-2 sm:truncate"
            >
              {board?.facility.name || facilityMeta?.name || copy.defaultTitle}
            </h1>
            <p className="text-[12px] sm:text-[14px] lg:text-[15px] text-[var(--qb-text-secondary)] truncate">
              {board ? (
                <>
                  {board.screen_label} · {board.facility.city}, {board.facility.state}
                </>
              ) : facilityMeta ? (
                facilityMeta.screenLabel
              ) : (
                copy.defaultSubtitle
              )}
            </p>
          </div>
        </div>

        <div className="w-full sm:w-auto flex flex-wrap items-center justify-between sm:justify-end gap-2 sm:gap-3.5 shrink-0">
          {statusBadge}

          <div className="text-right leading-tight">
            <div
              data-testid="display-local-clock"
              className="font-mono-num font-bold text-[16px] sm:text-[22px] lg:text-[28px] text-[var(--qb-text)] whitespace-nowrap"
            >
              {formatFacilityClock(nowTick, language, activeTimezone)}
            </div>
            <div className="text-[10.5px] sm:text-[12px] lg:text-[13px] text-[var(--qb-text-muted)] whitespace-nowrap">
              {formatFacilityDate(nowTick, language, activeTimezone)}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label htmlFor="display-language-select" className="sr-only">
              {copy.chooseLanguage}
            </label>
            <select
              id="display-language-select"
              data-testid="display-language-select"
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language)}
              aria-label={copy.chooseLanguage}
              className="h-9 sm:h-10 rounded-[9px] border border-[var(--qb-border-strong)] bg-[var(--qb-bg)] px-2 text-xs sm:text-[13px] font-semibold text-[var(--qb-text)] cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
            >
              <option value="en">EN</option>
              <option value="hi">हिं</option>
            </select>

            <button
              type="button"
              id="btn-display-theme-toggle"
              data-testid="btn-display-theme-toggle"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? copy.lightMode : copy.darkMode}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-[9px] border border-[var(--qb-border-strong)] bg-[var(--qb-bg)] grid place-items-center text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
            >
              {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Board Body */}
      <main className="flex-1 w-full px-4 sm:px-8 lg:px-10 py-5 lg:py-8 flex flex-col min-w-0">
        {board ? (
          <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-7 min-w-0">
            {/* NOW CALLING — largest visual priority for waiting room distance */}
            <section
              aria-labelledby="heading-now-calling"
              data-testid="display-section-calling"
              className="lg:col-span-5 flex flex-col rounded-[16px] border-2 border-[var(--qb-ok-line)] bg-[var(--qb-surface)] overflow-hidden min-h-[240px]"
            >
              <div className="px-5 py-3.5 lg:px-6 lg:py-4 bg-[var(--qb-accent-soft)] border-b border-[var(--qb-ok-line)] flex items-center justify-between gap-2">
                <h2
                  id="heading-now-calling"
                  className="font-display font-bold text-[18px] sm:text-[22px] lg:text-[26px] text-[var(--qb-accent-soft-ink)]"
                >
                  {copy.nowCalling}
                </h2>
                <span className="font-mono-num font-bold text-[16px] lg:text-[20px] text-[var(--qb-accent-soft-ink)]">
                  {board.counts.now_calling}
                </span>
              </div>

              <div className="p-4 sm:p-5 lg:p-6 flex-1 flex flex-col gap-3.5">
                {board.now_calling.length === 0 ? (
                  <div className="flex-1 grid place-items-center py-8 text-center text-[15px] lg:text-[20px] text-[var(--qb-text-muted)]">
                    {copy.noCallsNow}
                  </div>
                ) : (
                  board.now_calling.map((item) => (
                    <div
                      key={`${item.token_code}-${item.counter_label ?? 'none'}`}
                      className="rounded-[12px] border-2 border-[var(--qb-ok-line)] bg-[var(--qb-accent-soft)]/55 px-5 py-4 lg:px-6 lg:py-5 flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-mono-num font-extrabold text-[32px] sm:text-[40px] lg:text-[40px] xl:text-[46px] 2xl:text-[62px] leading-none tracking-tight text-[var(--qb-text)] whitespace-nowrap">
                          {item.token_code}
                        </div>
                        <div className="mt-1.5 text-[14px] xl:text-[16px] 2xl:text-[18px] font-medium text-[var(--qb-text-secondary)] truncate">
                          {item.service_name}
                        </div>
                      </div>
                      <div className="text-right min-w-0 max-w-[48%]">
                        <div className="text-[11px] xl:text-[12px] 2xl:text-[13px] font-semibold text-[var(--qb-text-muted)]">
                          {copy.proceedTo}
                        </div>
                        <div className="font-display font-bold text-[18px] sm:text-[22px] lg:text-[20px] xl:text-[24px] 2xl:text-[32px] text-[var(--qb-accent-soft-ink)] leading-tight break-words">
                          {item.counter_label || copy.defaultCounter}
                        </div>
                      </div>
                    </div>
                  ))
                )}
                {callingOverflow > 0 && (
                  <div
                    role="status"
                    data-testid="display-overflow-calling"
                    className="mt-auto px-3.5 py-2 rounded-[9px] border border-[var(--qb-warn-line)] bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)] text-[12.5px] lg:text-[14px] font-semibold text-center"
                  >
                    {copy.overflowCalling(board.now_calling.length, board.counts.now_calling, callingOverflow)}
                  </div>
                )}
              </div>
            </section>

            {/* IN SERVICE */}
            <section
              aria-labelledby="heading-in-service"
              data-testid="display-section-in-service"
              className="lg:col-span-4 flex flex-col rounded-[16px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] overflow-hidden min-h-[220px]"
            >
              <div className="px-5 py-3.5 lg:px-6 lg:py-4 bg-[var(--qb-surface-subtle)] border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
                <h2
                  id="heading-in-service"
                  className="font-display font-bold text-[18px] sm:text-[21px] lg:text-[24px] text-[var(--qb-text)]"
                >
                  {copy.inService}
                </h2>
                <span className="font-mono-num font-bold text-[15px] lg:text-[19px] text-[var(--qb-text-secondary)]">
                  {board.counts.in_service}
                </span>
              </div>

              <div className="p-4 sm:p-5 flex-1 flex flex-col gap-3">
                {board.in_service.length === 0 ? (
                  <div className="flex-1 grid place-items-center py-8 text-center text-[14.5px] lg:text-[18px] text-[var(--qb-text-muted)]">
                    {copy.noInServiceNow}
                  </div>
                ) : (
                  board.in_service.map((item) => (
                    <div
                      key={`${item.token_code}-${item.counter_label ?? 'none'}`}
                      className="rounded-[11px] border border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/55 px-4 py-3.5 lg:px-5 lg:py-4 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-mono-num font-bold text-[24px] sm:text-[28px] lg:text-[28px] xl:text-[32px] 2xl:text-[40px] leading-none text-[var(--qb-text)] whitespace-nowrap">
                          {item.token_code}
                        </div>
                        <div className="mt-1 text-[13px] 2xl:text-[15px] text-[var(--qb-text-secondary)] truncate">
                          {item.service_name}
                        </div>
                      </div>
                      <div className="font-display font-semibold text-[15px] lg:text-[17px] 2xl:text-[20px] text-[var(--qb-text-secondary)] min-w-0 max-w-[48%] text-right break-words leading-snug">
                        {item.counter_label || copy.defaultCounter}
                      </div>
                    </div>
                  ))
                )}
                {inServiceOverflow > 0 && (
                  <div
                    role="status"
                    data-testid="display-overflow-in-service"
                    className="mt-auto px-3.5 py-2 rounded-[9px] border border-[var(--qb-warn-line)] bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)] text-[12.5px] lg:text-[14px] font-semibold text-center"
                  >
                    {copy.overflowInService(board.in_service.length, board.counts.in_service, inServiceOverflow)}
                  </div>
                )}
              </div>
            </section>

            {/* NEXT WAITING */}
            <section
              aria-labelledby="heading-next-waiting"
              data-testid="display-section-waiting"
              className="lg:col-span-3 flex flex-col rounded-[16px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] overflow-hidden min-h-[220px]"
            >
              <div className="px-5 py-3.5 lg:px-6 lg:py-4 bg-[var(--qb-surface-subtle)] border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
                <h2
                  id="heading-next-waiting"
                  className="font-display font-bold text-[18px] sm:text-[21px] lg:text-[24px] text-[var(--qb-text)]"
                >
                  {copy.nextWaiting}
                </h2>
                <span className="font-mono-num font-bold text-[15px] lg:text-[19px] text-[var(--qb-text-secondary)]">
                  {board.counts.waiting}
                </span>
              </div>

              <div className="p-4 sm:p-5 flex-1">
                {board.next_waiting.length === 0 ? (
                  <div className="h-full grid place-items-center py-8 text-center text-[14.5px] lg:text-[18px] text-[var(--qb-text-muted)]">
                    {copy.noWaitingNow}
                  </div>
                ) : (
                  <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-2.5">
                    {board.next_waiting.map((item) => (
                      <li
                        key={`${item.token_code}-${item.service_name}`}
                        className="rounded-[10px] border border-[var(--qb-border)] bg-[var(--qb-bg)] px-3.5 py-2.5 lg:px-4 lg:py-3 flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-1"
                      >
                        <span className="font-mono-num font-bold text-[20px] sm:text-[22px] xl:text-[24px] 2xl:text-[28px] leading-none text-[var(--qb-text)] whitespace-nowrap">
                          {item.token_code}
                        </span>
                        <span className="text-[12px] 2xl:text-[14px] text-[var(--qb-text-muted)] truncate">
                          {item.service_name}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {waitingOverflow > 0 && (
                  <div
                    role="status"
                    data-testid="display-overflow-waiting"
                    className="mt-3 px-3 py-2 rounded-[9px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)] text-[12px] lg:text-[13px] font-semibold text-center"
                  >
                    {copy.overflowWaiting(board.next_waiting.length, board.counts.waiting, waitingOverflow)}
                  </div>
                )}
              </div>
            </section>
          </div>
        ) : (
          /* Non-live / Cleared / Stale / Missing Credential States */
          <div className="flex-1 grid place-items-center py-10 px-4">
            <div
              role={screenState === 'connecting' ? 'status' : 'alert'}
              data-testid={`display-state-${screenState}`}
              className="max-w-[680px] w-full rounded-[18px] border-2 border-[var(--qb-border-strong)] bg-[var(--qb-surface)] p-7 sm:p-10 text-center space-y-4"
            >
              <h2 className="font-display font-bold text-[24px] sm:text-[32px] text-[var(--qb-text)]">
                {screenState === 'connecting'
                  ? copy.stateConnectingTitle
                  : screenState === 'missing_credential'
                    ? copy.stateMissingTitle
                    : screenState === 'auth_error'
                      ? copy.stateAuthErrorTitle
                      : screenState === 'ineligible'
                        ? copy.stateIneligibleTitle
                        : screenState === 'rate_limited'
                          ? copy.stateRateLimitedTitle
                          : copy.stateDisconnectedTitle}
              </h2>
              <p className="text-[15px] sm:text-[18px] text-[var(--qb-text-secondary)] leading-relaxed">
                {statusMessage}
              </p>
              {screenState === 'missing_credential' && (
                <p className="text-[13px] sm:text-[15px] text-[var(--qb-text-muted)]">
                  {copy.msgMissingHint}
                </p>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Footer Metadata Strip */}
      <footer className="px-4 sm:px-8 lg:px-10 py-3 border-t border-[var(--qb-border)] bg-[var(--qb-surface)] flex flex-wrap items-center justify-between gap-2 text-[12px] sm:text-[13px] lg:text-[14px] text-[var(--qb-text-muted)] shrink-0">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            {copy.lastUpdate}:{' '}
            <span className="font-mono-num text-[var(--qb-text-secondary)]">
              {lastUpdatedAt ? formatFacilityClock(lastUpdatedAt, language, activeTimezone) : '—'}
            </span>
          </span>
          {board && board.services.length > 0 && (
            <span className="hidden sm:inline">
              {board.services.map((s) => `${s.name}: ${s.active_counters} ${copy.openCountersSuffix}`).join(' · ')}
            </span>
          )}
        </div>
        <span>{copy.reloadNotice}</span>
      </footer>
    </div>
  )
}

export default DisplayBoardPage
