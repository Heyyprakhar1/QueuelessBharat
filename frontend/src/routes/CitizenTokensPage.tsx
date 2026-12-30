import { useEffect, useRef, useState } from 'react'
import type React from 'react'
import { Link } from 'react-router-dom'
import { isDevSimulationAllowed } from '../api/directory'
import {
  ErrorState,
  HonestEmptyState,
  LoadingSkeleton,
  QueuePassCard,
} from '../components/citizen'
import { AlertTriangleIcon } from '../components/citizen/CitizenIcons'
import { Dialog } from '../components/ui'
import { useAppState } from '../context/AppStateContext'
import { CITIZEN_COPY, useLanguage } from '../i18n'
import {
  type BrowserNotifyState,
  type TurnAlertEvent,
  createTurnAlertTracker,
  evaluateTurnAlert,
  getBrowserNotificationState,
  playGentleChime,
  requestBrowserNotificationPermission,
  resetTurnAlertTracker,
  sendGenericBrowserNotification,
} from '../utils/turnAlerts'

/**
 * Citizen My Tokens page displaying server-backed active queue sessions,
 * the Wayfinder digital queue pass, upcoming-turn / CALLED alerts, opt-in
 * foreground browser notifications, and honest offline/stale connectivity status.
 */
export const CitizenTokensPage: React.FC = () => {
  const { language } = useLanguage()
  const copy = CITIZEN_COPY[language].tokens
  const passCopy = CITIZEN_COPY[language].pass
  const {
    currentUser,
    authStatus,
    openAuthModal,
    activeSessionId,
    mySessions,
    mySessionsTotal,
    mySessionsHasMore,
    mySessionsLoading,
    mySessionsLoadingMore,
    mySessionsError,
    selectActiveSession,
    loadMySessions,
    loadMoreMySessions,
    userStatus,
    userStatusLastSyncedAt,
    userStatusIsStale,
    isBrowserOnline,
    citizenLoading,
    citizenError,
    sessionNotice,
    handleCancelTicket,
    handleDismissTicket,
    loadUserStatus,
  } = useAppState()

  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(false)
  const [browserAlertsEnabled, setBrowserAlertsEnabled] = useState(false)
  const [notifyPermission, setNotifyPermission] = useState<BrowserNotifyState>(() =>
    getBrowserNotificationState()
  )
  const [activeAlert, setActiveAlert] = useState<TurnAlertEvent | null>(null)
  const trackerRef = useRef(createTurnAlertTracker())
  const lastOwnerIdRef = useRef<string | null>(null)

  useEffect(() => {
    document.title = `${copy.heading} — QueuelessBharat`
  }, [copy.heading])

  // Clear alerts and stop account-specific notifications on logout, expiry, or account switch
  useEffect(() => {
    const nextOwner = authStatus === 'authenticated' ? currentUser?.id ?? null : null
    if (lastOwnerIdRef.current !== nextOwner) {
      resetTurnAlertTracker(trackerRef.current)
      setActiveAlert(null)
      setBrowserAlertsEnabled(false)
      lastOwnerIdRef.current = nextOwner
    }
  }, [authStatus, currentUser?.id])

  // Never show an alert banner belonging to a previously selected token.
  useEffect(() => {
    setActiveAlert((prev) => (prev && prev.sessionId === activeSessionId ? prev : null))
  }, [activeSessionId])

  // Evaluate fresh, authoritative status snapshots for upcoming-turn / CALLED / recall alerts
  useEffect(() => {
    if (!userStatus || authStatus !== 'authenticated' || !currentUser) return
    if (userStatus.session.id !== activeSessionId) return
    const status = userStatus.session.status
    const tokenCode =
      userStatus.session.token_code || `#${userStatus.session.id.slice(0, 6).toUpperCase()}`

    const event = evaluateTurnAlert(trackerRef.current, {
      sessionId: userStatus.session.id,
      tokenCode,
      status,
      peopleAhead: userStatus.people_ahead,
      calledAt: userStatus.session.called_at,
      updatedAt: userStatus.session.updated_at,
      isStale: userStatusIsStale,
      isOnline: isBrowserOnline,
      isAuthenticated: authStatus === 'authenticated',
    })

    if (event) {
      setActiveAlert(event)
      if (soundEnabled) {
        playGentleChime()
      }
      if (browserAlertsEnabled && getBrowserNotificationState() === 'granted') {
        const body =
          event.kind === 'called'
            ? copy.notifyGenericCalled
            : event.kind === 'recall'
              ? copy.notifyGenericRecall
              : copy.notifyGenericUpcoming
        sendGenericBrowserNotification('QueuelessBharat', body, event.dedupeKey)
      }
    } else if (status === 'COMPLETED' || status === 'CANCELLED' || status === 'NO_SHOW') {
      setActiveAlert(null)
    }
  }, [
    activeSessionId,
    userStatus,
    userStatusIsStale,
    isBrowserOnline,
    authStatus,
    currentUser,
    soundEnabled,
    browserAlertsEnabled,
    copy.notifyGenericCalled,
    copy.notifyGenericRecall,
    copy.notifyGenericUpcoming,
  ])

  const handleToggleBrowserAlerts = async () => {
    if (browserAlertsEnabled) {
      setBrowserAlertsEnabled(false)
      return
    }
    const perm = await requestBrowserNotificationPermission()
    setNotifyPermission(perm)
    setBrowserAlertsEnabled(perm === 'granted')
  }

  const formatUpdated = (isoOrDate?: string | Date | null) => {
    if (!isoOrDate) return null
    const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate)
    if (Number.isNaN(d.getTime())) return null
    return `${passCopy.lastUpdated}: ${d.toLocaleTimeString(
      language === 'hi' ? 'hi-IN' : 'en-IN',
      { hour: '2-digit', minute: '2-digit' }
    )}`
  }

  const formatTimeOnly = (d: Date | null) => {
    if (!d) return '—'
    return d.toLocaleTimeString(language === 'hi' ? 'hi-IN' : 'en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  }

  const statusBadgeText = (status: string) => {
    switch (status) {
      case 'CALLED':
        return passCopy.called
      case 'IN_SERVICE':
        return passCopy.inService
      case 'COMPLETED':
        return passCopy.completed
      case 'CANCELLED':
        return passCopy.cancelled
      case 'NO_SHOW':
        return passCopy.noShow
      default:
        return passCopy.waiting
    }
  }

  const isActive =
    userStatus?.session.status === 'WAITING' ||
    userStatus?.session.status === 'CALLED' ||
    userStatus?.session.status === 'IN_SERVICE'
  const isFinished =
    userStatus?.session.status === 'COMPLETED' ||
    userStatus?.session.status === 'CANCELLED' ||
    userStatus?.session.status === 'NO_SHOW'

  const devSimAllowed = isDevSimulationAllowed()
  const selectedItem = mySessions.find((item) => item.session.id === activeSessionId) || null
  const activeTokenDisplay =
    userStatus?.session.token_code ||
    selectedItem?.session.token_code ||
    (activeSessionId ? `#${activeSessionId.slice(0, 6).toUpperCase()}` : '')

  const hasMultipleActive = mySessionsTotal > 1

  const renderTurnAlert = () => {
    if (
      !activeAlert ||
      activeAlert.sessionId !== activeSessionId ||
      !isActive ||
      userStatusIsStale ||
      !isBrowserOnline
    ) {
      return null
    }
    const isCalled = activeAlert.kind === 'called'
    const isRecall = activeAlert.kind === 'recall'
    const title = isCalled
      ? copy.alertCalledTitle
      : isRecall
        ? copy.alertRecallTitle
        : copy.alertUpcomingTitle
    const desc = (
      isCalled
        ? copy.alertCalledDesc
        : isRecall
          ? copy.alertRecallDesc
          : copy.alertUpcomingDesc
    ).replace('{token}', activeAlert.tokenCode)

    return (
      <div
        id="turn-alert-banner"
        role={isCalled ? 'alert' : 'status'}
        aria-live={isCalled ? 'assertive' : 'polite'}
        className={`p-4 rounded-xl border text-sm space-y-1 ${
          isCalled
            ? 'bg-[var(--qb-warn-bg)] border-2 border-[var(--qb-accent)] text-[var(--qb-text)]'
            : 'bg-[var(--qb-accent-soft)] border-[var(--qb-accent)]/40 text-[var(--qb-text)]'
        }`}
      >
        <div className="font-semibold flex items-center gap-2">
          <AlertTriangleIcon className="w-4 h-4 shrink-0 text-[var(--qb-accent)]" />
          <span>{title}</span>
        </div>
        <p className="text-xs sm:text-[13px] text-[var(--qb-text-secondary)]">{desc}</p>
      </div>
    )
  }

  return (
    <section id="citizen-token-desk-section" className="max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="font-display text-3xl sm:text-[34px] font-medium text-[var(--qb-text)]">
          {copy.heading}
        </h1>
        <p className="text-sm sm:text-[15px] text-[var(--qb-text-secondary)] mt-1">
          {copy.subtitle}
        </p>
      </div>

      {/* Honest offline / stale connectivity banners (no auto-mutation replay) */}
      {!isBrowserOnline && (
        <div
          id="citizen-offline-banner"
          role="alert"
          className="p-4 rounded-xl bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-xs sm:text-sm space-y-1"
        >
          <div className="font-semibold">{copy.offlineTitle}</div>
          <p>{copy.offlineDesc}</p>
          {userStatusLastSyncedAt && (
            <div className="text-[11.5px] opacity-90">
              {copy.lastSyncedLabel}: {formatTimeOnly(userStatusLastSyncedAt)}
            </div>
          )}
        </div>
      )}

      {isBrowserOnline && userStatusIsStale && userStatus && (
        <div
          id="citizen-stale-banner"
          role="status"
          className="p-3.5 rounded-xl bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2"
        >
          <div>
            <span className="font-semibold">{copy.reconnectingNotice}</span>
            {userStatusLastSyncedAt && (
              <span className="block text-[11.5px] opacity-90">
                {copy.lastSyncedLabel}: {formatTimeOnly(userStatusLastSyncedAt)}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              if (activeSessionId) void loadUserStatus(activeSessionId)
              void loadMySessions()
            }}
            className="min-h-[36px] px-3 rounded-lg border border-[var(--qb-warn-line)] text-xs font-semibold cursor-pointer"
          >
            {copy.refreshBtn}
          </button>
        </div>
      )}

      {authStatus === 'expired' && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <span>{copy.expiredNotice}</span>
          <button
            type="button"
            onClick={() => openAuthModal('citizen')}
            className="min-h-[40px] px-4 rounded-lg bg-[var(--qb-accent)] text-[var(--qb-accent-ink)] text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            {copy.signInBtn}
          </button>
        </div>
      )}

      {sessionNotice && (
        <div
          role="status"
          className="p-4 rounded-xl bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] text-sm text-[var(--qb-text-secondary)]"
        >
          {sessionNotice}
        </div>
      )}

      {currentUser && mySessionsError && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2"
        >
          <span>{mySessionsError}</span>
          <button
            type="button"
            onClick={() => void loadMySessions()}
            className="min-h-[36px] px-3 rounded-lg border border-[var(--qb-err-line)] font-semibold text-xs cursor-pointer"
          >
            {copy.refreshBtn}
          </button>
        </div>
      )}

      {authStatus === 'restoring' ? (
        <LoadingSkeleton label={copy.loadingTicket} rows={2} />
      ) : !currentUser ? (
        <HonestEmptyState
          title={copy.signInTitle}
          description={copy.signInDesc}
          actions={
            <>
              <button
                type="button"
                onClick={() => openAuthModal('citizen')}
                className="min-h-[44px] px-5 rounded-[10px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[var(--qb-accent-ink)] text-sm font-semibold cursor-pointer"
              >
                {copy.signInBtn}
              </button>
              <Link
                to="/discover"
                className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-[10px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-sm font-medium text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)]"
              >
                {copy.backToDiscover}
              </Link>
            </>
          }
        />
      ) : (
        <>
          {mySessions.length > 1 && (
            <div className="space-y-2.5" aria-labelledby="active-tokens-list-heading">
              <div className="flex items-baseline justify-between gap-2">
                <h2
                  id="active-tokens-list-heading"
                  className="text-sm font-semibold text-[var(--qb-text)]"
                >
                  {copy.activeListHeading}
                </h2>
                <span className="text-xs font-mono-num text-[var(--qb-text-muted)]">
                  {copy.activeListCount.replace('{count}', String(mySessionsTotal))}
                </span>
              </div>

              {hasMultipleActive && (
                <p className="text-xs text-[var(--qb-text-secondary)] bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] rounded-lg px-3 py-2">
                  {copy.multiTokenGuidance}
                </p>
              )}

              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {mySessions.map((item) => {
                  const isSelected = item.session.id === activeSessionId
                  const tokenLabel =
                    item.session.token_code || `#${item.session.id.slice(0, 6).toUpperCase()}`
                  return (
                    <li key={item.session.id}>
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        aria-label={copy.viewTokenAria
                          .replace('{token}', tokenLabel)
                          .replace('{service}', item.service_name)}
                        onClick={() => selectActiveSession(item.session.id)}
                        className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] ${
                          isSelected
                            ? 'bg-[var(--qb-accent-soft)] border-[var(--qb-accent)] text-[var(--qb-text)]'
                            : 'bg-[var(--qb-surface)] border-[var(--qb-border)] hover:border-[var(--qb-border-strong)] text-[var(--qb-text)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-num text-sm font-semibold">{tokenLabel}</span>
                          <span className="text-[11px] font-medium text-[var(--qb-text-secondary)] truncate">
                            {statusBadgeText(item.session.status)}
                          </span>
                        </div>
                        <div className="text-xs font-medium mt-1 truncate">{item.service_name}</div>
                        <div className="text-[11px] text-[var(--qb-text-muted)] truncate">
                          {item.facility_name} · {item.facility_city}
                          {item.is_simulated ? ` · ${copy.simulatedTag}` : ''}
                        </div>
                        {item.session.status === 'WAITING' && item.position != null && (
                          <div className="text-[11px] font-mono-num text-[var(--qb-accent)] mt-1">
                            {copy.posShort.replace('{pos}', String(item.position))} ·{' '}
                            {copy.aheadShort.replace('{count}', String(item.people_ahead))}
                          </div>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>

              {mySessionsHasMore && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p className="text-xs text-[var(--qb-text-muted)]">
                    {copy.moreTokensNote
                      .replace('{shown}', String(mySessions.length))
                      .replace('{total}', String(mySessionsTotal))}
                  </p>
                  <button
                    id="btn-load-more-tokens"
                    type="button"
                    disabled={mySessionsLoadingMore}
                    aria-busy={mySessionsLoadingMore}
                    onClick={() => void loadMoreMySessions()}
                    className="min-h-[36px] px-3.5 rounded-lg border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-xs font-semibold text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                  >
                    {mySessionsLoadingMore ? copy.loadingMoreTokens : copy.loadMoreTokens}
                  </button>
                </div>
              )}
            </div>
          )}

          {mySessionsLoading && !activeSessionId ? (
            <LoadingSkeleton label={copy.loadingTicket} rows={2} />
          ) : !activeSessionId ? (
            <HonestEmptyState
              title={copy.emptyTitle}
              description={copy.emptyDesc}
              actions={
                <>
                  <Link
                    to="/discover"
                    className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-[10px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[var(--qb-accent-ink)] text-sm font-semibold"
                  >
                    {copy.findServiceBtn}
                  </Link>
                  {devSimAllowed && (
                    <Link
                      to="/simulation"
                      className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-[10px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-sm font-medium text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)]"
                    >
                      {CITIZEN_COPY[language].home.simLink}
                    </Link>
                  )}
                </>
              }
            />
          ) : citizenError && !userStatus ? (
            <ErrorState
              title={copy.unavailableTitle}
              description={citizenError || copy.unavailableDesc}
              retryLabel={copy.refreshBtn}
              onRetry={() => {
                void loadUserStatus(activeSessionId)
                void loadMySessions()
              }}
            />
          ) : !userStatus || userStatus.session.id !== activeSessionId ? (
            <LoadingSkeleton label={copy.loadingTicket} rows={2} />
          ) : (
            <div className="space-y-4">
              {userStatus.is_simulated && (
                <div
                  role="status"
                  className="px-4 py-2.5 rounded-xl bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-xs sm:text-sm font-medium flex items-center gap-2"
                >
                  <AlertTriangleIcon className="w-4 h-4 shrink-0" />
                  <span>{CITIZEN_COPY[language].service.simulatedBanner}</span>
                </div>
              )}

              {renderTurnAlert()}

              {citizenError && (
                <div
                  role="alert"
                  className="px-4 py-2.5 rounded-xl bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-xs sm:text-sm"
                >
                  {citizenError}
                </div>
              )}

              <QueuePassCard
                tokenNumber={activeTokenDisplay}
                facilityName={selectedItem?.facility_name || userStatus.service.name}
                serviceName={`${selectedItem ? `${userStatus.service.name} · ` : ''}Ref ${userStatus.session.id
                  .slice(0, 8)
                  .toUpperCase()}${userStatus.position ? ` · Pos #${userStatus.position}` : ''}`}
                status={userStatus.session.status}
                peopleAhead={isActive ? userStatus.people_ahead : null}
                countersOpen={userStatus.queue_state.active_counters}
                estimatedWaitText={
                  userStatus.estimated_wait.is_available &&
                  userStatus.estimated_wait.lower_minutes != null &&
                  userStatus.estimated_wait.upper_minutes != null
                    ? `${userStatus.estimated_wait.lower_minutes}–${userStatus.estimated_wait.upper_minutes} min`
                    : null
                }
                lastUpdatedText={formatUpdated(userStatusLastSyncedAt || userStatus.session.updated_at)}
              />

              {/* Optional foreground alert controls (disabled by default; explicit gesture required) */}
              {isActive && (
                <div className="rounded-xl bg-[var(--qb-surface)] border border-[var(--qb-border)] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="inline-flex items-center gap-2 text-xs sm:text-[13px] text-[var(--qb-text)] cursor-pointer min-h-[36px]">
                      <input
                        id="toggle-alert-sound"
                        type="checkbox"
                        checked={soundEnabled}
                        onChange={(e) => setSoundEnabled(e.target.checked)}
                        className="w-4 h-4 accent-[var(--qb-accent)] cursor-pointer"
                      />
                      <span>{copy.soundLabel}</span>
                    </label>

                    {notifyPermission === 'unsupported' ? (
                      <span className="text-xs text-[var(--qb-text-muted)]">
                        {copy.browserNotifyUnsupported}
                      </span>
                    ) : notifyPermission === 'denied' ? (
                      <span className="text-xs text-[var(--qb-warn-ink)]">
                        {copy.browserNotifyDenied}
                      </span>
                    ) : (
                      <button
                        id="btn-browser-notify-toggle"
                        type="button"
                        onClick={() => void handleToggleBrowserAlerts()}
                        className="min-h-[40px] px-3.5 rounded-lg border border-[var(--qb-border-strong)] bg-[var(--qb-surface-subtle)] text-xs font-semibold text-[var(--qb-text)] hover:bg-[var(--qb-border)]/40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                      >
                        {browserAlertsEnabled
                          ? copy.browserNotifyDisable
                          : copy.browserNotifyEnable}
                      </button>
                    )}
                  </div>
                  {browserAlertsEnabled && notifyPermission === 'granted' && (
                    <div className="text-xs font-medium text-[var(--qb-ok-ink)]">
                      {copy.browserNotifyEnabled}
                    </div>
                  )}
                  <p className="text-[11.5px] text-[var(--qb-text-muted)] leading-relaxed">
                    {copy.browserNotifyLimitNote}
                  </p>
                </div>
              )}

              <p className="text-xs sm:text-[13px] text-[var(--qb-text-muted)] text-center leading-relaxed">
                {passCopy.approxNote}
                {isActive ? ` ${copy.statusLiveNote}` : ''}
              </p>

              {isActive && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={citizenLoading}
                    aria-busy={citizenLoading}
                    onClick={() => {
                      void loadUserStatus(activeSessionId)
                      void loadMySessions()
                    }}
                    className="min-h-[44px] px-4 rounded-[10px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-sm font-medium text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] active:scale-[0.985] cursor-pointer transition-[background-color,transform] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                  >
                    {copy.refreshBtn}
                  </button>
                  <button
                    type="button"
                    disabled={citizenLoading}
                    aria-busy={citizenLoading}
                    onClick={() => setConfirmLeaveOpen(true)}
                    className="min-h-[44px] px-4 rounded-[10px] border border-[var(--qb-err-line)] bg-[var(--qb-err-bg)] text-sm font-semibold text-[var(--qb-err-ink)] hover:opacity-90 active:scale-[0.985] cursor-pointer transition-[opacity,transform] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                  >
                    {copy.leaveBtn}
                  </button>
                </div>
              )}

              {isFinished && (
                <div className="flex flex-col sm:flex-row gap-2.5 justify-center">
                  <button
                    type="button"
                    onClick={handleDismissTicket}
                    className="min-h-[44px] px-5 rounded-[10px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-sm font-medium text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] active:scale-[0.985] cursor-pointer transition-[background-color,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                  >
                    {copy.dismissBtn}
                  </button>
                  <Link
                    to="/discover"
                    className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-[10px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[var(--qb-accent-ink)] text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                  >
                    {copy.findServiceBtn}
                  </Link>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Accessible cancellation confirmation dialog */}
      <Dialog
        isOpen={confirmLeaveOpen}
        onClose={() => setConfirmLeaveOpen(false)}
        titleId="leave-queue-dialog-title"
        maxWidthClass="max-w-sm"
      >
        <div className="p-6 space-y-4">
          <h2
            id="leave-queue-dialog-title"
            className="font-display text-lg font-semibold text-[var(--qb-text)]"
          >
            {copy.leaveConfirmTitle}
          </h2>
          <p className="text-sm text-[var(--qb-text-secondary)] leading-relaxed">
            {copy.leaveConfirmDesc}
            {hasMultipleActive && activeTokenDisplay
              ? ` ${copy.cancelSelectedHint.replace('{token}', activeTokenDisplay)}`
              : ''}
          </p>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setConfirmLeaveOpen(false)}
              className="min-h-[44px] px-4 rounded-[10px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-sm font-medium text-[var(--qb-text)] cursor-pointer"
            >
              {copy.keepWaitingBtn}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmLeaveOpen(false)
                void handleCancelTicket(activeSessionId)
              }}
              className="min-h-[44px] px-4 rounded-[10px] bg-[#B42318] text-white text-sm font-semibold cursor-pointer hover:opacity-90"
            >
              {copy.leaveConfirmBtn}
            </button>
          </div>
        </div>
      </Dialog>
    </section>
  )
}
