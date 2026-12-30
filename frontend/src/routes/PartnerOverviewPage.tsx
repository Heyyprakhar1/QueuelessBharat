import type React from 'react'
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { LiveQueueWorkspace } from '../components/partner/LiveQueueWorkspace'
import {
  formatRoleLabel,
  PartnerBadge,
  PartnerIcon,
  PartnerPanel,
  partnerBtn,
  PartnershipStateBadge,
} from '../components/partner/PartnerPrimitives'
import { usePartner } from '../context/PartnerContext'
import { usePortalText } from '../i18n'

export const PartnerOverviewPage: React.FC = () => {
  const { pt, isHi } = usePortalText()
  const {
    scopeLoading,
    scopeError,
    isUnassigned,
    summary,
    summaryLoading,
    summaryError,
    callerRole,
    canManageFacility,
    refreshScope,
    refreshSummary,
  } = usePartner()

  useEffect(() => {
    document.title = isHi
      ? 'सारांश — पार्टनर पोर्टल — QueuelessBharat'
      : 'Overview — Partner Portal — QueuelessBharat'
  }, [isHi])

  if (scopeLoading) {
    return (
      <PartnerPanel className="p-8 text-center">
        <div className="w-5 h-5 mx-auto rounded-full border-2 border-[var(--qb-border-strong)] border-t-[var(--qb-accent)] animate-spin" />
        <p className="text-[13px] text-[var(--qb-text-muted)] mt-2.5">
          {pt('Loading authorized facility scope…')}
        </p>
      </PartnerPanel>
    )
  }

  if (scopeError) {
    return (
      <div
        role="alert"
        className="p-4 rounded-[10px] border border-[var(--qb-err-line)] bg-[var(--qb-err-bg)] text-[var(--qb-err-ink)] text-[13px] flex flex-wrap items-center justify-between gap-3"
      >
        <span>{scopeError}</span>
        <button type="button" onClick={() => void refreshScope()} className={partnerBtn}>
          {pt('Retry')}
        </button>
      </div>
    )
  }

  if (isUnassigned) {
    return (
      <div
        id="operator-unassigned-notice"
        role="status"
        className="p-5 rounded-[10px] border border-[var(--qb-warn-line)] bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)] space-y-1.5"
      >
        <h1 className="text-[15px] font-semibold">{pt('No Service Desk Assigned')}</h1>
        <p className="text-[13px] leading-relaxed">
          {pt('Your operator account is active, but no active facility membership or service desk counter has been assigned yet. Contact a System Administrator to grant access before managing queues.')}
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-[22px] sm:text-[24px] font-semibold tracking-[-0.025em] text-[var(--qb-text)] leading-tight">
              {summary?.facility.name || pt('Facility Operations')}
            </h1>
            {summary && <PartnershipStateBadge status={summary.facility.partnership_status} />}
            <PartnerBadge tone="neutral">{pt(formatRoleLabel(callerRole))}</PartnerBadge>
          </div>
          <p className="text-[13px] text-[var(--qb-text-muted)]">
            {summary
              ? `${summary.facility.city}, ${summary.facility.state} · ${pt('Timezone')}: ${summary.facility.timezone}`
              : pt('Loading verified facility status…')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link to="/partner/walk-in" className={partnerBtn}>
            {PartnerIcon.walkIn('w-3.5 h-3.5')}
            <span>{pt('Walk-in')}</span>
          </Link>
          {canManageFacility && (
            <Link to="/partner/settings" className={partnerBtn}>
              {PartnerIcon.settings('w-3.5 h-3.5')}
              <span>{pt('Settings')}</span>
            </Link>
          )}
        </div>
      </div>

      {/* Attention Notices */}
      {summary && summary.attention_notices.length > 0 && (
        <div className="space-y-2">
          {summary.attention_notices.map((notice) => (
            <div
              key={notice.code}
              role={notice.severity === 'error' ? 'alert' : 'status'}
              className={`px-3.5 py-2.5 rounded-lg border text-[12.5px] flex items-start gap-2.5 ${
                notice.severity === 'error'
                  ? 'bg-[var(--qb-err-bg)] border-[var(--qb-err-line)] text-[var(--qb-err-ink)]'
                  : notice.severity === 'warning'
                    ? 'bg-[var(--qb-warn-bg)] border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)]'
                    : 'bg-[var(--ctrl-info-bg)] border-[var(--ctrl-info-line)] text-[var(--ctrl-info-ink)]'
              }`}
            >
              <span className="mt-0.5 shrink-0">{PartnerIcon.alert('w-4 h-4')}</span>
              <span>{notice.message}</span>
            </div>
          ))}
        </div>
      )}

      {/* Summary KPI Strip (verified DB-derived facts only) */}
      {summaryLoading && !summary ? (
        <PartnerPanel className="p-5 text-[13px] text-[var(--qb-text-muted)]">
          {pt('Loading facility summary…')}
        </PartnerPanel>
      ) : summaryError && !summary ? (
        <PartnerPanel className="p-4 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[var(--qb-err-ink)]">
          <span>{pt('Summary unavailable')}: {summaryError}</span>
          <button type="button" onClick={() => void refreshSummary()} className={partnerBtn}>
            {pt('Retry')}
          </button>
        </PartnerPanel>
      ) : summary ? (
        <section
          aria-label={pt('Facility operational summary')}
          className={`grid grid-cols-2 ${
            canManageFacility ? 'md:grid-cols-5' : 'md:grid-cols-4'
          } bg-[var(--qb-surface)] border border-[var(--qb-border)] rounded-[10px] overflow-hidden shadow-[0_1px_2px_rgba(16,20,23,0.04)]`}
        >
          <div className="p-4 border-b md:border-b-0 border-r border-[var(--qb-border)]">
            <div className="text-[11.5px] font-medium text-[var(--qb-text-muted)]">
              {pt('Waiting now')}
            </div>
            <div className="font-mono-num text-[26px] font-semibold tracking-[-0.03em] text-[var(--qb-text)] mt-1">
              {summary.waiting_count}
            </div>
            <div className="text-[11px] text-[var(--qb-text-muted)] mt-0.5">
              {isHi
                ? `${summary.called_count} बुलाए गए · ${summary.in_service_count} सेवा में`
                : `${summary.called_count} called · ${summary.in_service_count} serving`}
            </div>
          </div>

          <div className="p-4 border-b md:border-b-0 md:border-r border-[var(--qb-border)]">
            <div className="text-[11.5px] font-medium text-[var(--qb-text-muted)]">
              {pt('Active counters')}
            </div>
            <div className="font-mono-num text-[26px] font-semibold tracking-[-0.03em] text-[var(--qb-text)] mt-1">
              {summary.counters_active}
              <span className="text-[14px] font-normal text-[var(--qb-text-muted)]">
                {' '}
                / {summary.counters_total}
              </span>
            </div>
            <div className="text-[11px] text-[var(--qb-text-muted)] mt-0.5">
              {isHi
                ? `${summary.counters_staffed ?? 0} स्टाफ़युक्त · ${summary.counters_paused} रुके · ${summary.counters_maintenance} रखरखाव`
                : `${summary.counters_staffed ?? 0} staffed · ${summary.counters_paused} paused · ${summary.counters_maintenance} maint.`}
            </div>
          </div>

          <div className="p-4 border-b md:border-b-0 border-r border-[var(--qb-border)]">
            <div className="text-[11.5px] font-medium text-[var(--qb-text-muted)]">
              {pt('Services available')}
            </div>
            <div className="font-mono-num text-[26px] font-semibold tracking-[-0.03em] text-[var(--qb-text)] mt-1">
              {summary.services_available}
              <span className="text-[14px] font-normal text-[var(--qb-text-muted)]">
                {' '}
                / {summary.services_total}
              </span>
            </div>
            <div className="text-[11px] text-[var(--qb-text-muted)] mt-0.5">
              {isHi
                ? `${summary.services_paused} रुकी / अनुपलब्ध`
                : `${summary.services_paused} paused / unavailable`}
            </div>
          </div>

          <div
            className={`p-4 ${
              canManageFacility ? 'border-b md:border-b-0 md:border-r border-[var(--qb-border)]' : ''
            }`}
          >
            <div className="text-[11.5px] font-medium text-[var(--qb-text-muted)]">
              {pt('Queue eligibility')}
            </div>
            <div className="text-[15px] font-semibold text-[var(--qb-text)] mt-2">
              {summary.facility.is_live_queue_eligible ? pt('Live eligible') : pt('Not live eligible')}
            </div>
            <div className="text-[11px] text-[var(--qb-text-muted)] mt-1">
              {summary.facility.data_provenance === 'simulated'
                ? pt('Simulated fixture')
                : pt('Directory state independent')}
            </div>
          </div>

          {canManageFacility && (
            <div className="p-4 col-span-2 md:col-span-1">
              <div className="text-[11.5px] font-medium text-[var(--qb-text-muted)]">
                {pt('Active staff')}
              </div>
              <div className="font-mono-num text-[26px] font-semibold tracking-[-0.03em] text-[var(--qb-text)] mt-1">
                {summary.active_staff_count ?? pt('Unavailable')}
              </div>
              <div className="text-[11px] text-[var(--qb-text-muted)] mt-0.5">
                {summary.readiness_summary ? (
                  <Link
                    to="/partner/settings"
                    className="text-[var(--qb-accent)] hover:underline underline-offset-2"
                  >
                    {summary.readiness_summary.ready_for_activation
                      ? pt('Readiness checks pass')
                      : isHi
                        ? `${summary.readiness_summary.failed_checks.length} तैयारी जाँच लंबित`
                        : `${summary.readiness_summary.failed_checks.length} readiness check(s) pending`}
                  </Link>
                ) : (
                  pt('Readiness unavailable')
                )}
              </div>
            </div>
          )}
        </section>
      ) : null}

      {/* Embedded Live Queue Desk for immediate operator productivity */}
      <LiveQueueWorkspace compactHeader />
    </div>
  )
}

export default PartnerOverviewPage
