import { useEffect, useState } from 'react'
import type React from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  fetchDirectoryFacility,
  fetchDirectoryFacilityServices,
  isDevSimulationAllowed,
} from '../api/directory'
import { fetchVisitPlan } from '../api/planner'
import { fetchQueueStatus } from '../api/queue'
import {
  DocumentChecklist,
  ErrorState,
  HonestEmptyState,
  LoadingSkeleton,
} from '../components/citizen'
import { AlertTriangleIcon } from '../components/citizen/CitizenIcons'
import { useAppState } from '../context/AppStateContext'
import { CITIZEN_COPY, useLanguage } from '../i18n'
import type { DirectoryFacilityPublic, DirectoryServicePublic } from '../types/directory'
import type { VisitPlanResponse } from '../types/planner'
import type { QueueStatusResponse } from '../types/queue'

export const ServiceDetailPage: React.FC = () => {
  const { slug = '', serviceId = '' } = useParams()
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const { language } = useLanguage()
  const copy = CITIZEN_COPY[language].service
  const searchCopy = CITIZEN_COPY[language].search
  const includeSimulated = isDevSimulationAllowed() && searchParams.get('sim') === '1'
  // Presentation-only hint from printed QR signage; never affects auth, eligibility, or fairness.
  const openedFromQr = searchParams.get('entry') === 'qr'
  const fromSearch = (location.state as { fromSearch?: string } | null)?.fromSearch ?? ''
  const { currentUser, openAuthModal, handleSelectService, handleJoinQueue, citizenLoading } =
    useAppState()

  const [facility, setFacility] = useState<DirectoryFacilityPublic | null>(null)
  const [service, setService] = useState<DirectoryServicePublic | null>(null)
  const [visitPlan, setVisitPlan] = useState<VisitPlanResponse | null>(null)
  const [queueStatus, setQueueStatus] = useState<QueueStatusResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  useEffect(() => {
    if (!slug || !serviceId) {
      setNotFound(true)
      setLoading(false)
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setNotFound(false)
    setError(null)

    Promise.all([
      fetchDirectoryFacility(slug, { includeSimulated, signal: controller.signal }),
      fetchDirectoryFacilityServices(slug, {
        includeSimulated,
        limit: 100,
        signal: controller.signal,
      }),
    ])
      .then(async ([fac, svcsResp]) => {
        const matched = svcsResp.items.find((s) => s.id === serviceId && s.location_id === fac.id)
        if (!matched) {
          setNotFound(true)
          setLoading(false)
          return
        }
        setFacility(fac)
        setService(matched)
        document.title = `${matched.name} — ${fac.name} — QueuelessBharat`

        // Fetch visit plan & queue status best-effort (never fail page if unavailable)
        const [planRes, qRes] = await Promise.allSettled([
          fetchVisitPlan(matched.id),
          matched.live_queue_enabled ? fetchQueueStatus(matched.id) : Promise.resolve(null),
        ])
        if (controller.signal.aborted) return
        setVisitPlan(planRes.status === 'fulfilled' ? planRes.value : null)
        setQueueStatus(qRes.status === 'fulfilled' ? qRes.value : null)
        setLoading(false)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        if (err && typeof err === 'object' && 'status' in err && (err as { status: number }).status === 404) {
          setNotFound(true)
        } else {
          setError(searchCopy.errorDesc)
        }
        setLoading(false)
      })

    return () => controller.abort()
  }, [slug, serviceId, includeSimulated, reloadNonce, searchCopy.errorDesc])

  const backToFacilityUrl = `/facilities/${encodeURIComponent(slug)}${includeSimulated ? '?sim=1' : ''}`

  if (loading) {
    return <LoadingSkeleton label={searchCopy.loadingTitle} rows={4} />
  }

  if (notFound || !facility || !service) {
    return (
      <HonestEmptyState
        title={copy.notFoundTitle}
        description={copy.notFoundDesc}
        actions={
          <Link
            to="/discover"
            className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-[10px] bg-[var(--qb-accent)] text-[var(--qb-accent-ink)] text-sm font-semibold"
          >
            {CITIZEN_COPY[language].facility.backToSearch}
          </Link>
        }
      />
    )
  }

  const canCheckIn = service.live_queue_enabled && facility.live_queue_enabled

  const onCheckInClick = async () => {
    if (!currentUser) {
      openAuthModal('citizen')
      return
    }
    handleSelectService(service.id)
    const joined = await handleJoinQueue(service.id)
    if (joined) {
      navigate('/tokens')
    }
  }

  const checklist = visitPlan?.document_checklist
  const hasWaitEstimate = Boolean(
    queueStatus?.estimated_wait.is_available &&
      queueStatus.estimated_wait.lower_minutes != null &&
      queueStatus.estimated_wait.upper_minutes != null
  )

  return (
    <div className="space-y-6">
      <Link
        to={backToFacilityUrl}
        state={{ fromSearch }}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--qb-accent)] hover:underline underline-offset-2 rounded"
      >
        &larr; {copy.backToFacility.replace('{facility}', facility.name)}
      </Link>

      {(facility.is_simulated || service.is_simulated) && (
        <div
          role="status"
          className="px-4 py-3 rounded-xl bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-sm font-medium flex items-center gap-2"
        >
          <AlertTriangleIcon className="w-4 h-4 shrink-0" />
          <span>{copy.simulatedBanner}</span>
        </div>
      )}

      {openedFromQr && (
        <div
          role="status"
          className="px-4 py-3 rounded-xl bg-[var(--qb-accent-soft)] border border-[var(--qb-accent)]/35 text-[var(--qb-text)] text-xs sm:text-sm leading-relaxed"
        >
          <strong className="font-semibold text-[var(--qb-accent-soft-ink)]">
            {copy.qrEntryTitle}:
          </strong>{' '}
          <span>{copy.qrEntryDesc}</span>
        </div>
      )}

      {error && (
        <ErrorState
          title={searchCopy.errorTitle}
          description={error}
          retryLabel={searchCopy.retryBtn}
          onRetry={() => setReloadNonce((n) => n + 1)}
        />
      )}

      <div>
        <h1 className="font-display text-3xl sm:text-[34px] font-medium text-[var(--qb-text)] leading-tight">
          {service.name}
        </h1>
        {service.description && (
          <p className="text-[15px] text-[var(--qb-text-secondary)] mt-2 max-w-[62ch] leading-relaxed">
            {service.description}
          </p>
        )}
      </div>

      {/* Horizontal Visit Journey (Wayfinder Route Line signature) */}
      <ol
        aria-label={copy.journeyLabel}
        className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-5 border-y border-[var(--qb-border)]"
      >
        <li className="flex items-start gap-3">
          <span className="grid place-items-center w-6 h-6 rounded-full bg-[var(--qb-accent)] text-[var(--qb-accent-ink)] font-mono-num text-xs font-semibold shrink-0">
            1
          </span>
          <div>
            <div className="text-sm font-semibold text-[var(--qb-text)]">{copy.step1Title}</div>
            <div className="text-xs text-[var(--qb-text-muted)]">{copy.step1Desc}</div>
          </div>
        </li>
        <li className="flex items-start gap-3">
          <span className="grid place-items-center w-6 h-6 rounded-full border-2 border-[var(--qb-accent)] bg-[var(--qb-accent-soft)] text-[var(--qb-accent-soft-ink)] font-mono-num text-xs font-semibold shrink-0">
            2
          </span>
          <div>
            <div className="text-sm font-semibold text-[var(--qb-text)]">{copy.step2Title}</div>
            <div className="text-xs text-[var(--qb-text-muted)]">{copy.step2Desc}</div>
          </div>
        </li>
        <li className="flex items-start gap-3">
          <span
            className={`grid place-items-center w-6 h-6 rounded-full font-mono-num text-xs font-semibold shrink-0 ${
              canCheckIn
                ? 'border-2 border-[var(--qb-accent)] text-[var(--qb-accent)]'
                : 'border border-[var(--qb-border-strong)] text-[var(--qb-text-muted)]'
            }`}
          >
            3
          </span>
          <div>
            <div className="text-sm font-semibold text-[var(--qb-text)]">{copy.step3Title}</div>
            <div className="text-xs text-[var(--qb-text-muted)]">
              {canCheckIn ? copy.step3DescReady : copy.step3DescUnavailable}
            </div>
          </div>
        </li>
      </ol>

      <div className="grid grid-cols-1 lg:grid-cols-[1.6fr_1fr] gap-8 items-start">
        <DocumentChecklist
          serviceId={service.id}
          items={checklist?.items || []}
          sourceTitle={checklist?.source_title || service.source_title}
          sourceUrl={checklist?.source_url || service.source_url}
          verificationDate={checklist?.verification_date || service.last_verified_at}
          disclaimer={checklist?.disclaimer}
        />

        <aside className="rounded-2xl bg-[var(--qb-surface)] border border-[var(--qb-border)] p-5 sm:p-6 space-y-4">
          <h2 className="text-[15px] font-semibold text-[var(--qb-text)]">{copy.waitHeading}</h2>

          {canCheckIn && hasWaitEstimate ? (
            <dl className="grid grid-cols-2 gap-3 p-4 rounded-xl bg-[var(--qb-surface-subtle)]">
              <div className="col-span-2">
                <dt className="text-xs text-[var(--qb-text-muted)]">{copy.estimatedWait}</dt>
                <dd className="font-mono-num text-2xl font-medium text-[var(--qb-accent)]">
                  {queueStatus?.estimated_wait.lower_minutes}–
                  {queueStatus?.estimated_wait.upper_minutes} {copy.minutes}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--qb-text-muted)]">{copy.peopleAhead}</dt>
                <dd className="font-mono-num text-base font-medium text-[var(--qb-text)]">
                  {queueStatus?.people_ahead ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[var(--qb-text-muted)]">{copy.countersOpen}</dt>
                <dd className="font-mono-num text-base font-medium text-[var(--qb-text)]">
                  {queueStatus?.active_counters ?? '—'}
                </dd>
              </div>
            </dl>
          ) : (
            <div className="p-4 rounded-xl bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-sm leading-relaxed">
              <strong className="font-semibold">{copy.waitUnavailableTitle}.</strong>{' '}
              {copy.waitUnavailableDesc}
            </div>
          )}

          <p className="text-xs sm:text-[13px] text-[var(--qb-text-muted)] leading-relaxed">
            {copy.noBookingNote}
          </p>

          {canCheckIn ? (
            <button
              type="button"
              disabled={citizenLoading}
              aria-busy={citizenLoading}
              onClick={() => void onCheckInClick()}
              className="w-full min-h-[44px] rounded-[10px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] active:scale-[0.985] text-[var(--qb-accent-ink)] text-sm font-semibold cursor-pointer transition-[background-color,transform] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--qb-surface)]"
            >
              {currentUser ? copy.checkInBtn : copy.signInToCheckIn}
            </button>
          ) : (
            <button
              type="button"
              disabled
              className="w-full min-h-[44px] rounded-[10px] bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] text-sm font-medium text-[var(--qb-text-muted)] cursor-not-allowed"
            >
              {copy.checkInUnavailable}
            </button>
          )}
        </aside>
      </div>
    </div>
  )
}
