import React, { useEffect, useState } from 'react'
import { fetchVisitPlan } from '../api/planner'
import { useLanguage } from '../i18n'
import type { VisitPlanResponse } from '../types/planner'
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
  const { t } = useLanguage()
  const [plan, setPlan] = useState<VisitPlanResponse | null>(null)
  const [loading, setLoading] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)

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
      setError(null)
      return
    }
    let isMounted = true
    setLoading(true)
    setError(null)

    try {
      const saved = localStorage.getItem(`queless_checklist_${serviceId}`)
      setCheckedItems(saved ? JSON.parse(saved) : {})
    } catch {
      setCheckedItems({})
    }

    fetchVisitPlan(serviceId)
      .then((data) => {
        if (isMounted) {
          setPlan(data)
          setLoading(false)
        }
      })
      .catch((err) => {
        if (isMounted) {
          setError(err instanceof Error ? err.message : 'Failed to load visit plan')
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

  const isTelemetryStale = Boolean(
    (plan?.arrival_window.data_freshness_seconds !== null &&
      plan?.arrival_window.data_freshness_seconds !== undefined &&
      plan?.arrival_window.data_freshness_seconds > 1800) ||
      (plan?.arrival_window.reason?.toLowerCase().includes('stale') ?? false)
  )
  const isArrivalWindowRecommended = Boolean(
    plan?.arrival_window.is_recommended && !isTelemetryStale
  )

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
                <span className="text-sm font-normal text-[#5A6778] dark:text-[#8EA3B8]">
                  — {serviceName}
                </span>
              )}
            </CardTitle>
            <p className="text-xs sm:text-sm text-[#5A6778] dark:text-[#8EA3B8]">
              {t('planner.subtitle')}
            </p>
          </div>

          {(facilityName || cityName) && (
            <div className="text-left sm:text-right text-xs text-[#5A6778] dark:text-[#8EA3B8] shrink-0">
              <div className="font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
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
            description="Deterministic arrival windows and document checklists load when a service counter is selected."
          />
        )}

        {loading && (
          <LoadingState
            title={t('common.loading')}
            description="Evaluating deterministic queue bounds and document catalog..."
          />
        )}

        {error && !loading && (
          <Alert variant="error" title={t('common.error')}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span>{error}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (serviceId) {
                    setLoading(true)
                    setError(null)
                    fetchVisitPlan(serviceId)
                      .then((d) => {
                        setPlan(d)
                        setLoading(false)
                      })
                      .catch((e) => {
                        setError(e.message)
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
            <div className="rounded-xl border border-[#D8E0DC] dark:border-[#1E354D] bg-[#F8FAF7] dark:bg-[#12273D]/50 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D8E0DC] dark:border-[#1E354D] pb-3">
                <h4 className="text-sm sm:text-base font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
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
                    {t('planner.confidenceLabel')}: {plan.arrival_window.confidence}
                  </Badge>
                )}
              </div>

              {isArrivalWindowRecommended ? (
                <div className="space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-white dark:bg-[#0D1E30] border border-[#B7DFDB] dark:border-[#1C5552]">
                    <div>
                      <div className="text-xs font-medium text-[#087F78] dark:text-[#2BB5AC]">
                        {t('planner.suggestedArrival')}
                      </div>
                      <div className="text-xl sm:text-2xl font-semibold text-[#0B2035] dark:text-[#EDF2F6] mt-0.5 tabular-nums">
                        {plan.arrival_window.suggested_arrival_text}
                      </div>
                      <div className="text-xs text-[#5A6778] dark:text-[#8EA3B8] mt-1">
                        Bounded target window derived from recent counter throughput
                      </div>
                    </div>
                    {plan.arrival_window.data_freshness_seconds !== null &&
                      plan.arrival_window.data_freshness_seconds !== undefined && (
                        <div className="text-left sm:text-right text-xs text-[#5A6778] dark:text-[#8EA3B8] tabular-nums shrink-0">
                          {t('planner.telemetryFreshness', {
                            seconds: plan.arrival_window.data_freshness_seconds,
                          })}
                        </div>
                      )}
                  </div>

                  {plan.arrival_window.assumptions.length > 0 && (
                    <details className="group rounded-lg border border-[#D8E0DC] dark:border-[#1E354D] bg-white dark:bg-[#0D1E30] p-3 text-xs">
                      <summary className="font-medium text-[#344054] dark:text-[#C4D1DE] cursor-pointer select-none flex items-center justify-between gap-2">
                        <span className="tabular-nums">
                          {t('planner.assumptionsHeading')} ({plan.arrival_window.assumptions.length})
                        </span>
                        <span className="text-[11px] text-[#087F78] dark:text-[#2BB5AC] group-open:hidden">
                          View details &darr;
                        </span>
                        <span className="text-[11px] text-[#5A6778] hidden group-open:inline">
                          Hide details &uarr;
                        </span>
                      </summary>
                      <ul className="pt-2.5 mt-2 border-t border-[#D8E0DC] dark:border-[#1E354D] text-xs text-[#5A6778] dark:text-[#8EA3B8] space-y-1 list-disc list-inside">
                        {plan.arrival_window.assumptions.map((asm, idx) => (
                          <li key={idx}>{asm}</li>
                        ))}
                      </ul>
                    </details>
                  )}

                  <Alert variant="warning">
                    <span className="font-semibold">{t('planner.disclaimerHeading')}: </span>
                    {plan.arrival_window.disclaimer}
                  </Alert>
                </div>
              ) : (
                <Alert variant="warning" title={t('planner.arrivalWindowHeading')}>
                  <div className="space-y-1">
                    <p className="font-medium">
                      {plan.arrival_window.reason || t('planner.staleDataNotice')}
                    </p>
                    <p className="text-xs opacity-90">
                      QueuelessBharat strictly reports unavailable states rather than fabricating arrival
                      precision without validated live telemetry.
                    </p>
                  </div>
                </Alert>
              )}
            </div>

            {/* Document Readiness Checklist */}
            <div className="rounded-xl border border-[#D8E0DC] dark:border-[#1E354D] bg-[#F8FAF7] dark:bg-[#12273D]/50 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D8E0DC] dark:border-[#1E354D] pb-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm sm:text-base font-semibold text-[#0B2035] dark:text-[#EDF2F6]">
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
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5A6778] dark:text-[#8EA3B8]">
                      <span>
                        {t('planner.verifiedSourceLabel')}:{' '}
                        <strong className="text-[#344054] dark:text-[#C4D1DE] font-medium">
                          {plan.document_checklist.source_title}
                        </strong>
                      </span>
                      {plan.document_checklist.verification_date && (
                        <span>
                          &bull;{' '}
                          {t('planner.verificationDateLabel', {
                            date: plan.document_checklist.verification_date,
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
                            className="text-[#087F78] dark:text-[#2BB5AC] hover:underline font-medium"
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
                  <div className="p-3 rounded-lg bg-white dark:bg-[#0D1E30] border border-[#D8E0DC] dark:border-[#1E354D] text-xs text-[#5A6778] dark:text-[#8EA3B8]">
                    <strong className="text-[#344054] dark:text-[#C4D1DE]">Notice: </strong>
                    {plan.document_checklist.disclaimer}
                  </div>

                  {plan.document_checklist.verification_status === 'PARTIALLY_VERIFIED' && (
                    <Alert variant="warning">
                      <strong>Advisory: </strong>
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
                              ? 'bg-[#ECFDF3] dark:bg-[#0B2E20]/50 border-[#ABEFC6] dark:border-[#165438]'
                              : 'bg-white dark:bg-[#0D1E30] border-[#D8E0DC] dark:border-[#1E354D] hover:border-[#087F78]/50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            id={`doc-check-${item.id}`}
                            checked={isChecked}
                            onChange={() => toggleItem(item.id)}
                            className="mt-0.5 w-4 h-4 rounded accent-[#087F78] border-[#C9D3CE] focus:ring-[#087F78] cursor-pointer shrink-0"
                            aria-label={`Mark ${item.name} as ready`}
                          />
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span
                                className={`text-xs sm:text-sm font-semibold ${
                                  isChecked
                                    ? 'line-through text-[#5A6778] dark:text-[#8EA3B8]'
                                    : 'text-[#0B2035] dark:text-[#EDF2F6]'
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
                            <p className="text-xs text-[#5A6778] dark:text-[#8EA3B8] leading-relaxed">
                              {item.description}
                            </p>
                            {item.condition_description && (
                              <p className="text-[11px] text-[#8A5A12] dark:text-[#F0C878] font-medium bg-[#FBF4E6] dark:bg-[#2F230E]/60 px-2.5 py-1 rounded-md border border-[#EAD09B] dark:border-[#5C441A]">
                                Condition: {item.condition_description}
                              </p>
                            )}
                            {item.notes && (
                              <p className="text-[11px] text-[#5A6778] dark:text-[#8EA3B8]">
                                Note: {item.notes}
                              </p>
                            )}
                          </div>
                        </label>
                      )
                    })}
                  </div>
                </div>
              ) : (
                <Alert variant="info" title="Official checklist status">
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
