import { useEffect, useState } from 'react'
import type React from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import {
  fetchDirectoryFacility,
  fetchDirectoryFacilityServices,
  isDevSimulationAllowed,
} from '../api/directory'
import {
  ErrorState,
  FacilityInformation,
  HonestEmptyState,
  LoadingSkeleton,
} from '../components/citizen'
import { AlertTriangleIcon, CheckCircleIcon } from '../components/citizen/CitizenIcons'
import { CITIZEN_COPY, useLanguage } from '../i18n'
import type { DirectoryFacilityPublic, DirectoryServicePublic } from '../types/directory'

export const FacilityDetailPage: React.FC = () => {
  const { slug = '' } = useParams()
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const { language } = useLanguage()
  const copy = CITIZEN_COPY[language].facility
  const searchCopy = CITIZEN_COPY[language].search
  const includeSimulated = isDevSimulationAllowed() && searchParams.get('sim') === '1'
  const fromSearch = (location.state as { fromSearch?: string } | null)?.fromSearch ?? ''

  const [facility, setFacility] = useState<DirectoryFacilityPublic | null>(null)
  const [services, setServices] = useState<DirectoryServicePublic[]>([])
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [reloadNonce, setReloadNonce] = useState(0)

  useEffect(() => {
    if (!slug) {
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
      fetchDirectoryFacilityServices(slug, { includeSimulated, signal: controller.signal }),
    ])
      .then(([fac, svcs]) => {
        setFacility(fac)
        setServices(svcs.items)
        document.title = `${fac.name} — QueuelessBharat`
        setLoading(false)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        if (err && typeof err === 'object' && 'status' in err && (err as { status: number }).status === 404) {
          setNotFound(true)
        } else {
          setError(searchCopy.errorDesc)
        }
        setFacility(null)
        setServices([])
        setLoading(false)
      })

    return () => controller.abort()
  }, [slug, includeSimulated, reloadNonce, searchCopy.errorDesc])

  const backTo = `/discover${fromSearch || (includeSimulated ? '?sim=1' : '')}`

  if (loading) {
    return <LoadingSkeleton label={searchCopy.loadingTitle} rows={4} />
  }

  if (notFound) {
    return (
      <HonestEmptyState
        title={copy.notFoundTitle}
        description={copy.notFoundDesc}
        actions={
          <Link
            to={backTo}
            className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-[10px] bg-[var(--qb-accent)] text-[var(--qb-accent-ink)] text-sm font-semibold"
          >
            {copy.backToSearch}
          </Link>
        }
      />
    )
  }

  if (error || !facility) {
    return (
      <ErrorState
        title={searchCopy.errorTitle}
        description={error || searchCopy.errorDesc}
        retryLabel={searchCopy.retryBtn}
        onRetry={() => setReloadNonce((n) => n + 1)}
      />
    )
  }

  const catLabel = CITIZEN_COPY[language].categories[facility.category] || facility.category

  const copyShareUrl = () => {
    const shareUrl = `${window.location.origin}/facilities/${encodeURIComponent(facility.slug)}`
    void navigator.clipboard?.writeText(shareUrl).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  return (
    <div className="space-y-6">
      <Link
        to={backTo}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--qb-accent)] hover:underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] rounded"
      >
        &larr; {copy.backToSearch}
      </Link>

      {facility.is_simulated && (
        <div
          role="status"
          className="px-4 py-3 rounded-xl bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-sm font-medium flex items-center gap-2"
        >
          <AlertTriangleIcon className="w-4 h-4 shrink-0" />
          <span>{copy.simulatedBanner}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[1.65fr_1fr] gap-8 items-start">
        <div className="space-y-6 min-w-0">
          <div>
            <p className="text-xs sm:text-[13px] font-medium text-[var(--qb-text-secondary)]">
              {catLabel} · {facility.city}, {facility.state}
            </p>
            <h1 className="font-display text-3xl sm:text-[36px] font-medium text-[var(--qb-text)] mt-1 leading-tight">
              {facility.name}
            </h1>
            <p className="text-[15px] text-[var(--qb-text-secondary)] mt-2 leading-relaxed">
              {facility.address}
            </p>
          </div>

          <FacilityInformation facility={facility} />

          <section aria-labelledby="services-heading">
            <h2
              id="services-heading"
              className="font-display text-xl font-medium text-[var(--qb-text)] mb-3"
            >
              {copy.availableServices}
            </h2>

            {services.length === 0 ? (
              <div className="py-6 border-t border-[var(--qb-border)] text-sm text-[var(--qb-text-muted)]">
                <p className="font-medium text-[var(--qb-text)]">{copy.noServicesTitle}</p>
                <p className="mt-1">{copy.noServicesDesc}</p>
              </div>
            ) : (
              <div className="border-t border-[var(--qb-border)]">
                {services.map((svc) => (
                  <Link
                    key={svc.id}
                    to={`/facilities/${encodeURIComponent(facility.slug)}/services/${encodeURIComponent(svc.id)}${includeSimulated ? '?sim=1' : ''}`}
                    state={{ fromSearch }}
                    className="group flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-4 px-2 border-b border-[var(--qb-border)] hover:bg-[var(--qb-surface)]/80 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                  >
                    <div className="min-w-0">
                      <div className="text-base font-medium text-[var(--qb-text)]">{svc.name}</div>
                      {svc.description && (
                        <p className="text-xs sm:text-[13px] text-[var(--qb-text-muted)] mt-0.5 line-clamp-2">
                          {svc.description}
                        </p>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--qb-accent)] whitespace-nowrap shrink-0">
                      <span>{copy.checkDetails}</span>
                      <span aria-hidden="true" className="group-hover:translate-x-0.5 transition-transform">
                        &rarr;
                      </span>
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Sticky Queue Availability Panel */}
        <aside className="rounded-2xl bg-[var(--qb-surface)] border border-[var(--qb-border)] p-5 sm:p-6 space-y-4 qb-float-shadow">
          <h2 className="text-[15px] font-semibold text-[var(--qb-text)]">
            {copy.queuePanelTitle}
          </h2>

          {facility.live_queue_enabled ? (
            <>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[var(--qb-ok-bg)] border border-[var(--qb-ok-line)] text-[var(--qb-ok-ink)] text-xs font-semibold">
                <CheckCircleIcon />
                <span>{copy.queueAvailableTitle}</span>
              </div>
              <p className="text-sm text-[var(--qb-text-secondary)] leading-relaxed">
                {copy.queueAvailableDesc}
              </p>
              {services[0] && (
                <Link
                  to={`/facilities/${encodeURIComponent(facility.slug)}/services/${encodeURIComponent(services[0].id)}${includeSimulated ? '?sim=1' : ''}`}
                  className="inline-flex items-center justify-center w-full min-h-[44px] rounded-[10px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[var(--qb-accent-ink)] text-sm font-semibold"
                >
                  {copy.openTokensBtn}
                </Link>
              )}
            </>
          ) : (
            <>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-xs font-semibold">
                <AlertTriangleIcon />
                <span>{copy.queueUnavailableTitle}</span>
              </div>
              <p className="text-sm text-[var(--qb-text-secondary)] leading-relaxed">
                {copy.queueUnavailableDesc}
              </p>
              <button
                type="button"
                disabled
                className="w-full min-h-[44px] rounded-[10px] bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] text-sm font-medium text-[var(--qb-text-muted)] cursor-not-allowed"
              >
                {copy.tokensUnavailableBtn}
              </button>
            </>
          )}

          <div className="pt-3 border-t border-[var(--qb-border)] flex items-center justify-between gap-2 text-xs text-[var(--qb-text-muted)]">
            <span className="truncate">{copy.shareLink}</span>
            <button
              type="button"
              onClick={copyShareUrl}
              className="px-2.5 py-1.5 rounded-lg border border-[var(--qb-border-strong)] bg-[var(--qb-bg)] text-[var(--qb-text)] font-medium hover:bg-[var(--qb-surface-subtle)] active:scale-[0.98] transition-[background-color,transform] cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
            >
              {copied ? copy.copied : copy.copyLink}
            </button>
          </div>
        </aside>
      </div>
    </div>
  )
}
