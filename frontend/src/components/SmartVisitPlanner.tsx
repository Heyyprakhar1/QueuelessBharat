import React, { useEffect, useState } from 'react'
import { fetchVisitPlan } from '../api/planner'
import {
  formatLocaleDateTime,
  localizeEnum,
  localizeError,
  localizeEstimateReason,
  localizePlannerAssumption,
  localizeSuggestedArrivalText,
  useLanguage,
} from '../i18n'
import type { VisitPlanResponse } from '../types/planner'
import {
  ESTIMATE_FRESHNESS_MAX_SECONDS,
  formatFreshnessAge,
} from '../utils/estimatePresentation'
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, LoadingState } from './ui'

interface SmartVisitPlannerProps {
  serviceId?: string | null
  serviceName?: string | null
  facilityName?: string | null
  cityName?: string | null
}

export const SmartVisitPlanner: React.FC<SmartVisitPlannerProps> = ({
  serviceId,
  serviceName,
  facilityName,
  cityName,
}) => {
  const { language, t } = useLanguage()
  const isHi = language === 'hi'
  const [plan, setPlan] = useState<VisitPlanResponse | null>(null)
  const [loading, setLoading] = useState<boolean>(false)
  const [errorObj, setErrorObj] = useState<unknown>(null)
  const [receivedAtMs, setReceivedAtMs] = useState<number>(() => Date.now())
  const [nowMs, setNowMs] = useState<number>(() => Date.now())

  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>(() => {
    if (!serviceId) return {}
    try {
      const saved = localStorage.getItem(`queless_checklist_${serviceId}`)
      return saved ? JSON.parse(saved) : {}
    } catch {
      return {}
    }
  })

  useEffect(() => {
    if (!serviceId) {
      setPlan(null)
      setErrorObj(null)
      return
    }
    let isMounted = true
    setLoading(true)
    setErrorObj(null)

    try {
      const saved = localStorage.getItem(`queless_checklist_${serviceId}`)
      setCheckedItems(saved ? JSON.parse(saved) : {})
    } catch {
      setCheckedItems({})
    }

    fetchVisitPlan(serviceId)
      .then((data) => {
        if (isMounted) {
          const ts = Date.now()
          setPlan(data)
          setReceivedAtMs(ts)
          setNowMs(ts)
          setLoading(false)
        }
      })
      .catch((err) => {
        if (isMounted) {
          // Never reset receivedAtMs or revive an expired plan on failed refresh.
          setErrorObj(err)
          setLoading(false)
        }
      })

    return () => {
      isMounted = false
    }
  }, [serviceId])

  const toggleItem = (itemId: string) => {
    setCheckedItems((prev) => {
      const next = { ...prev, [itemId]: !prev[itemId] }
      if (serviceId) {
        try {
          localStorage.setItem(`queless_checklist_${serviceId}`, JSON.stringify(next))
        } catch {
          // ignore localStorage error
        }
      }
      return next
    })
  }

  const checklistItems = plan?.document_checklist?.items || []
  const completedCount = checklistItems.filter((item) => !!checkedItems[item.id]).length
  const totalCount = checklistItems.length

  const renderRequirementBadge = (type: string) => {
    switch (type) {
      case 'ORIGINAL_ONLY':
        return (
          <Badge variant="warning" size="xs">
            {t('planner.originalOnly')}
          </Badge>
        )
      case 'PHOTOCOPY_ONLY':
        return (
          <Badge variant="neutral" size="xs">
            {t('planner.photocopyOnly')}
          </Badge>
        )
      case 'BOTH_ORIGINAL_AND_PHOTOCOPY':
        return (
          <Badge variant="primary" size="xs">
            {t('planner.bothOriginalAndPhotocopy')}
          </Badge>
        )
      default:
        return (
          <Badge variant="neutral" size="xs">
            {type}
          </Badge>
        )
    }
  }

  // Expire arrival recommendations automatically once effective freshness passes 1800s,
  // including after background tab restoration or device sleep/wake.
  useEffect(() => {
    if (!plan?.arrival_window.is_recommended) return
    const tick = () => setNowMs(Date.now())
    const intervalId = window.setInterval(tick, 15_000)
    const onVisible = () => {
      if (!document.hidden) tick()
    }
    window.addEventListener('focus', tick)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(intervalId)
      window.removeEventListener('focus', tick)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [plan])

  const rawFreshness = plan?.arrival_window.data_freshness_seconds
  const hasValidFreshness =
    typeof rawFreshness === 'number' && Number.isFinite(rawFreshness) && rawFreshness >= 0
  const elapsedSeconds = Math.max(0, Math.floor((nowMs - receivedAtMs) / 1000))
  const effectiveFreshnessSeconds = hasValidFreshness
    ? Math.floor(rawFreshness) + elapsedSeconds
    : null
  const isTelemetryStale = Boolean(
    (effectiveFreshnessSeconds !== null &&
      effectiveFreshnessSeconds > ESTIMATE_FRESHNESS_MAX_SECONDS) ||
      (!hasValidFreshness && (plan?.arrival_window.reason?.toLowerCase().includes('stale') ?? false))
  )
  const isArrivalWindowRecommended = Boolean(
    plan?.arrival_window.is_recommended && hasValidFreshness && !isTelemetryStale
  )
  const freshnessAgeText = formatFreshnessAge(effectiveFreshnessSeconds, language)

  return (
    <Card id="smart-visit-planner-section" padding="none" className="relative overflow-hidden">
      <svg
        aria-hidden="true"
        viewBox="0 0 96 96"
        className="absolute top-3 right-3 w-20 h-20 text-[#0B2035]/[0.05] dark:text-[#EDF2F6]/[0.04] pointer-events-none select-none z-0"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
      >
        <rect x="12" y="18" width="44" height="6" rx="3" />
        <rect x="12" y="34" width="60" height="6" rx="3" />
        <rect x="12" y="50" width="32" height="6" rx="3" />
        <path d="M56 53l12 0M62 47l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <CardHeader className="p-5 sm:p-6 pb-4 relative z-10">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="primary" size="xs">
                {t('planner.badge')}
              </Badge>
              {plan?.is_simulated && (
                <Badge variant="warning" size="xs" dot>
                  {t('hero.simulatedBadge')}
                </Badge>
              )}
            </div>
            <CardTitle className="text-lg sm:text-xl flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span>{t('planner.title')}</span>
              {serviceName && (
                <span className="text-sm font-normal text-[var(--qb-text-muted)]">
                  — {serviceName}
                </span>
              )}
            </CardTitle>
            <p className="text-xs sm:text-sm text-[var(--qb-text-muted)]">
              {t('planner.subtitle')}
            </p>
          </div>

          {(facilityName || cityName) && (
            <div className="text-left sm:text-right text-xs text-[var(--qb-text-muted)] shrink-0">
              <div className="font-semibold text-[var(--qb-text)]">
                {facilityName}
              </div>
              <div>{cityName}</div>
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-5 sm:p-6 pt-0 space-y-5">
        {!serviceId && (
          <EmptyState
            compact
            title={t('planner.selectServicePrompt')}
            description={
              isHi
                ? 'सेवा चुनने पर सुझाया गया आगमन समय और दस्तावेज़ सूची दिखेगी।'
                : 'Arrival windows and document checklists load when a service counter is selected.'
            }
          />
        )}

        {loading && (
          <LoadingState
            title={t('common.loading')}
            description={
              isHi
                ? 'कतार की स्थिति और दस्तावेज़ सूची लोड हो रही है...'
                : 'Evaluating queue wait range and document catalog...'
            }
          />
        )}

        {errorObj !== null && !loading && (
          <Alert variant="error" title={t('common.error')}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span>{localizeError(errorObj, language)}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (serviceId) {
                    setLoading(true)
                    setErrorObj(null)
                    fetchVisitPlan(serviceId)
                      .then((d) => {
                        const ts = Date.now()
                        setPlan(d)
                        setReceivedAtMs(ts)
                        setNowMs(ts)
                        setLoading(false)
                      })
                      .catch((e) => {
                        setErrorObj(e)
                        setLoading(false)
                      })
                  }
                }}
              >
                {t('common.refresh')}
              </Button>
            </div>
          </Alert>
        )}

        {plan && !loading && (
          <div className="space-y-5">
            {/* Arrival Window */}
            <div className="rounded-xl border border-[var(--qb-border)] bg-[var(--qb-surface-subtle)] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--qb-border)] pb-3">
                <h4 className="text-sm sm:text-base font-semibold text-[var(--qb-text)]">
                  {t('planner.arrivalWindowHeading')}
                </h4>
                {isArrivalWindowRecommended && plan.arrival_window.confidence && (
                  <Badge
                    variant={
                      plan.arrival_window.confidence === 'HIGH'
                        ? 'success'
                        : plan.arrival_window.confidence === 'MEDIUM'
                          ? 'primary'
                          : 'warning'
                    }
                    size="xs"
                  >
                    {t('planner.confidenceLabel')}:{' '}
                    {localizeEnum('confidence', plan.arrival_window.confidence, language)}
                  </Badge>
                )}
              </div>

              {isArrivalWindowRecommended ? (
                <div className="space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-[var(--qb-surface)] border border-[var(--qb-ok-line)]">
                    <div>
                      <div className="text-xs font-medium text-[var(--qb-accent)]">
                        {t('planner.suggestedArrival')}
                      </div>
                      <div className="text-xl sm:text-2xl font-semibold text-[var(--qb-text)] mt-0.5 tabular-nums">
                        {localizeSuggestedArrivalText(
                          plan.arrival_window.window_start_minutes,
                          plan.arrival_window.window_end_minutes,
                          plan.arrival_window.suggested_arrival_text,
                          language
                        )}
                      </div>
                      <div className="text-xs text-[var(--qb-text-muted)] mt-1">
                        {isHi
                          ? 'हाल की काउंटर गति पर आधारित अनुमानित आगमन समय'
                          : 'Bounded target window derived from recent counter throughput'}
                      </div>
                    </div>
                    {effectiveFreshnessSeconds !== null && (
                        <div className="text-left sm:text-right text-xs text-[var(--qb-text-muted)] tabular-nums shrink-0">
                          {t('planner.telemetryFreshness', {
                            seconds: effectiveFreshnessSeconds,
                          })}
                        </div>
                      )}
                  </div>

                  {plan.arrival_window.assumptions.length > 0 && (
                    <details className="group rounded-lg border border-[var(--qb-border)] bg-[var(--qb-surface)] p-3 text-xs">
                      <summary className="font-medium text-[var(--qb-text-secondary)] cursor-pointer select-none flex items-center justify-between gap-2">
                        <span className="tabular-nums">
                          {t('planner.assumptionsHeading')} ({plan.arrival_window.assumptions.length})
                        </span>
                        <span className="text-[11px] text-[var(--qb-accent)] group-open:hidden">
                          {isHi ? 'विवरण देखें' : 'View details'} &darr;
                        </span>
                        <span className="text-[11px] text-[var(--qb-text-muted)] hidden group-open:inline">
                          {isHi ? 'विवरण छिपाएँ' : 'Hide details'} &uarr;
                        </span>
                      </summary>
                      <ul className="pt-2.5 mt-2 border-t border-[var(--qb-border)] text-xs text-[var(--qb-text-muted)] space-y-1 list-disc list-inside">
                        {plan.arrival_window.assumptions.map((asm, idx) => (
                          <li key={idx}>{localizePlannerAssumption(asm, language)}</li>
                        ))}
                      </ul>
                    </details>
                  )}

                  <Alert variant="warning">
                    <span className="font-semibold">{t('planner.disclaimerHeading')}: </span>
                    {isHi
                      ? 'यह अनुमान हाल की काउंटर गति पर आधारित है — यह अपॉइंटमेंट या सेवा की गारंटी नहीं है और वास्तविक प्रतीक्षा समय बदल सकता है।'
                      : plan.arrival_window.disclaimer}
                  </Alert>
                </div>
              ) : (
                <Alert variant="warning" title={t('planner.arrivalWindowHeading')}>
                  <div className="space-y-1">
                    <p className="font-medium">
                      {!hasValidFreshness && !isTelemetryStale
                        ? isHi
                          ? 'डेटा अपडेट होने का समय उपलब्ध नहीं है; आगमन सुझाव अभी उपलब्ध नहीं है।'
                          : 'Data freshness timestamp is missing; arrival window recommendation is unavailable.'
                        : plan.arrival_window.is_recommended &&
                            isTelemetryStale &&
                            effectiveFreshnessSeconds !== null
                          ? isHi
                            ? `नवीनतम डेटा ${freshnessAgeText} का होने के कारण आगमन सुझाव हटा दिया गया है।`
                            : `Arrival recommendation expired because the latest queue data is from ${freshnessAgeText}.`
                          : plan.arrival_window.reason
                            ? localizeEstimateReason(plan.arrival_window.reason, language)
                            : t('planner.staleDataNotice')}
                    </p>
                    <p className="text-xs opacity-90">
                      {isHi
                        ? 'ताज़ा लाइव डेटा न होने पर QueuelessBharat अंदाज़े से समय नहीं बताता, बल्कि सीधे अनुपलब्ध दिखाता है।'
                        : 'QueuelessBharat strictly reports unavailable states rather than fabricating arrival estimates without validated live telemetry.'}
                    </p>
                  </div>
                </Alert>
              )}
            </div>

            {/* Document Readiness Checklist */}
            <div className="rounded-xl border border-[var(--qb-border)] bg-[var(--qb-surface-subtle)] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--qb-border)] pb-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm sm:text-base font-semibold text-[var(--qb-text)]">
                      {t('planner.checklistHeading')}
                    </h4>
                    {(() => {
                      const verifStatus =
                        plan.document_checklist.verification_status ||
                        (plan.document_checklist.has_verified_checklist ? 'VERIFIED' : 'UNVERIFIED')
                      if (verifStatus === 'VERIFIED') {
                        return (
                          <Badge variant="success" size="xs" dot>
                            {t('planner.verifiedStatus')}
                          </Badge>
                        )
                      }
                      if (verifStatus === 'PARTIALLY_VERIFIED') {
                        return (
                          <Badge variant="warning" size="xs" dot>
                            {t('planner.partiallyVerifiedStatus')}
                          </Badge>
                        )
                      }
                      return (
                        <Badge variant="neutral" size="xs">
                          {t('planner.unverifiedStatus')}
                        </Badge>
                      )
                    })()}
                    {totalCount > 0 && (
                      <Badge
                        variant={completedCount === totalCount ? 'success' : 'neutral'}
                        size="xs"
                        className="tabular-nums"
                      >
                        {t('planner.checklistProgress', {
                          ready: completedCount,
                          total: totalCount,
                        })}
                      </Badge>
                    )}
                  </div>
                  {plan.document_checklist.has_verified_checklist && (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--qb-text-muted)]">
                      <span>
                        {t('planner.verifiedSourceLabel')}:{' '}
                        <strong className="text-[var(--qb-text-secondary)] font-medium">
                          {plan.document_checklist.source_title}
                        </strong>
                      </span>
                      {plan.document_checklist.verification_date && (
                        <span>
                          &bull;{' '}
                          {t('planner.verificationDateLabel', {
                            date: formatLocaleDateTime(
                              plan.document_checklist.verification_date,
                              language,
                              { dateStyle: 'medium' }
                            ),
                          })}
                        </span>
                      )}
                      {plan.document_checklist.source_url && (
                        <span>
                          &bull;{' '}
                          <a
                            href={plan.document_checklist.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[var(--qb-accent)] hover:underline font-medium"
                          >
                            {t('planner.viewOfficialPortal')} &rarr;
                          </a>
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {completedCount === totalCount && totalCount > 0 && (
                  <Badge variant="success" size="sm" dot>
                    {t('planner.allReady')}
                  </Badge>
                )}
              </div>

              {plan.document_checklist.has_verified_checklist ? (
                <div className="space-y-3">
                  <div className="p-3 rounded-lg bg-[var(--qb-surface)] border border-[var(--qb-border)] text-xs text-[var(--qb-text-muted)]">
                    <strong className="text-[var(--qb-text-secondary)]">
                      {t('common.notice')}:{' '}
                    </strong>
                    {isHi
                      ? 'यह सूची केवल आपकी तैयारी के लिए है — इससे सेवा या मंजूरी की गारंटी नहीं मिलती।'
                      : plan.document_checklist.disclaimer}
                  </div>

                  {plan.document_checklist.verification_status === 'PARTIALLY_VERIFIED' && (
                    <Alert variant="warning">
                      <strong>{t('tokenDesk.advisoryHeading')} </strong>
                      {t('planner.partiallyVerifiedNotice')}
                    </Alert>
                  )}

                  {/* Accessible single-target checklist rows (label wraps input — no double toggle) */}
                  <div className="space-y-2.5">
                    {checklistItems.map((item) => {
                      const isChecked = !!checkedItems[item.id]
                      return (
                        <label
                          key={item.id}
                          htmlFor={`doc-check-${item.id}`}
                          className={`p-3.5 rounded-xl border transition-colors cursor-pointer flex items-start gap-3 select-none ${
                            isChecked
                              ? 'bg-[var(--qb-ok-bg)] border-[var(--qb-ok-line)]'
                              : 'bg-[var(--qb-surface)] border-[var(--qb-border)] hover:border-[var(--qb-accent)]/50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            id={`doc-check-${item.id}`}
                            checked={isChecked}
                            onChange={() => toggleItem(item.id)}
                            className="mt-0.5 w-4 h-4 rounded accent-[#087F78] border-[#C9D3CE] focus:ring-[var(--qb-ring)] cursor-pointer shrink-0"
                            aria-label={
                              isHi ? `${item.name} को तैयार चिह्नित करें` : `Mark ${item.name} as ready`
                            }
                          />
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span
                                className={`text-xs sm:text-sm font-semibold ${
                                  isChecked
                                    ? 'line-through text-[var(--qb-text-muted)]'
                                    : 'text-[var(--qb-text)]'
                                }`}
                              >
                                {item.name}
                              </span>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {renderRequirementBadge(item.requirement_type)}
                                <Badge
                                  variant={item.is_mandatory ? 'danger' : 'neutral'}
                                  size="xs"
                                >
                                  {item.is_mandatory
                                    ? t('planner.mandatoryBadge')
                                    : t('planner.optionalBadge')}
                                </Badge>
                                {item.is_conditional && (
                                  <Badge variant="warning" size="xs">
                                    {t('planner.conditionalBadge')}
                                  </Badge>
                                )}
                              </div>
                            </div>
                            <p className="text-xs text-[var(--qb-text-muted)] leading-relaxed">
                              {item.description}
                            </p>
                            {item.condition_description && (
                              <p className="text-[11px] text-[var(--qb-warn-ink)] font-medium bg-[var(--qb-warn-bg)] px-2.5 py-1 rounded-md border border-[var(--qb-warn-line)]">
                                {isHi ? 'शर्त:' : 'Condition:'} {item.condition_description}
                              </p>
                            )}
                            {item.notes && (
                              <p className="text-[11px] text-[var(--qb-text-muted)]">
                                {isHi ? 'टिप्पणी:' : 'Note:'} {item.notes}
                              </p>
                            )}
                          </div>
                        </label>
                      )
                    })}
                  </div>
                </div>
              ) : (
                <Alert
                  variant="info"
                  title={
                    isHi ? 'आधिकारिक दस्तावेज़ सूची की स्थिति' : 'Official checklist status'
                  }
                >
                  <p className="text-xs leading-relaxed">
                    {t('planner.unverifiedChecklistNotice')}
                  </p>
                </Alert>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
