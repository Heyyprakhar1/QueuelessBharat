import { useEffect, useState } from 'react'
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

/**
 * Citizen My Tokens page displaying the signature Wayfinder digital queue pass
 * backed strictly by real authenticated API state (never fabricated tokens).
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
    userStatus,
    citizenLoading,
    citizenError,
    sessionNotice,
    handleCancelTicket,
    handleDismissTicket,
    loadUserStatus,
  } = useAppState()

  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false)

  useEffect(() => {
    document.title = `${copy.heading} — QueuelessBharat`
  }, [copy.heading])

  const formatUpdated = (iso?: string | null) => {
    if (!iso) return null
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return null
    return `${passCopy.lastUpdated}: ${d.toLocaleTimeString(
      language === 'hi' ? 'hi-IN' : language === 'mr' ? 'mr-IN' : 'en-IN',
      { hour: '2-digit', minute: '2-digit' }
    )}`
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
          onRetry={() => void loadUserStatus(activeSessionId)}
        />
      ) : !userStatus ? (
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

          {citizenError && (
            <div
              role="alert"
              className="px-4 py-2.5 rounded-xl bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-xs sm:text-sm"
            >
              {citizenError}
            </div>
          )}

          <QueuePassCard
            tokenNumber={
              userStatus.session.token_code ||
              `#${userStatus.session.id.slice(0, 6).toUpperCase()}`
            }
            facilityName={userStatus.service.name}
            serviceName={`Ref ${userStatus.session.id.slice(0, 8).toUpperCase()}${
              userStatus.position ? ` · Pos #${userStatus.position}` : ''
            }`}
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
            lastUpdatedText={formatUpdated(userStatus.session.updated_at)}
          />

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
                onClick={() => void loadUserStatus(activeSessionId)}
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
                void handleCancelTicket()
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
