import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  fetchAdminAuditLogs,
  fetchAdminDirectorySummary,
  fetchAdminFacilities,
} from '../api/adminDirectory'
import { isDevSimulationAllowed } from '../api/directory'
import { fetchHealth } from '../api/health'
import {
  CtrlBadge,
  CtrlIcon,
  ControlDrawer,
  ctrlBtn,
  ctrlBtnPrimary,
  ctrlBtnSm,
  formatLabel,
  formatUtcDateTime,
  Panel,
  ProvenanceBadgeCtrl,
  SectionEmpty,
  SectionError,
  SectionLoading,
  VerificationBadge,
} from '../components/control/ControlPrimitives'
import type {
  AdminDirectorySummary,
  AdminFacility,
  DirectoryAuditLog,
} from '../types/adminDirectory'
import type { HealthResponse } from '../types/health'

export const ControlOverviewPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].control.pages
  const devSimulationEnabled = isDevSimulationAllowed()

  const [summary, setSummary] = useState<AdminDirectorySummary | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(true)
  const [summaryError, setSummaryError] = useState<string | null>(null)

  const [workload, setWorkload] = useState<AdminFacility[]>([])
  const [workloadLoading, setWorkloadLoading] = useState(true)
  const [workloadError, setWorkloadError] = useState<string | null>(null)

  const [activity, setActivity] = useState<DirectoryAuditLog[]>([])
  const [activityLoading, setActivityLoading] = useState(true)
  const [activityError, setActivityError] = useState<string | null>(null)
  const [selectedAudit, setSelectedAudit] = useState<DirectoryAuditLog | null>(null)

  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [healthError, setHealthError] = useState<string | null>(null)

  const loadAll = useCallback((signal?: AbortSignal) => {
    setSummaryLoading(true)
    setSummaryError(null)
    fetchAdminDirectorySummary(signal)
      .then((res) => {
        if (!signal?.aborted) setSummary(res)
      })
      .catch((err) => {
        if (!signal?.aborted) {
          setSummary(null)
          setSummaryError(err instanceof Error ? err.message : 'Unable to load summary metrics')
        }
      })
      .finally(() => {
        if (!signal?.aborted) setSummaryLoading(false)
      })

    setWorkloadLoading(true)
    setWorkloadError(null)
    // Strictly query real, non-archived, non-simulated review workload in priority order.
    Promise.all([
      fetchAdminFacilities(
        {
          verification_status: 'in_review',
          include_archived: false,
          include_simulated: false,
          limit: 5,
          offset: 0,
        },
        signal
      ),
      fetchAdminFacilities(
        {
          verification_status: 'needs_reverification',
          include_archived: false,
          include_simulated: false,
          limit: 5,
          offset: 0,
        },
        signal
      ),
      fetchAdminFacilities(
        {
          verification_status: 'unverified',
          include_archived: false,
          include_simulated: false,
          limit: 5,
          offset: 0,
        },
        signal
      ),
    ])
      .then(([inReview, needsRereview, unverified]) => {
        if (signal?.aborted) return
        const seen = new Set<string>()
        const combined: AdminFacility[] = []
        for (const fac of [...inReview.items, ...needsRereview.items, ...unverified.items]) {
          if (fac.data_provenance === 'simulated' || seen.has(fac.id)) continue
          seen.add(fac.id)
          combined.push(fac)
          if (combined.length >= 5) break
        }
        setWorkload(combined)
      })
      .catch((err) => {
        if (!signal?.aborted) {
          setWorkload([])
          setWorkloadError(err instanceof Error ? err.message : 'Unable to load review queue')
        }
      })
      .finally(() => {
        if (!signal?.aborted) setWorkloadLoading(false)
      })

    setActivityLoading(true)
    setActivityError(null)
    fetchAdminAuditLogs({ limit: 5, offset: 0, signal })
      .then((res) => {
        if (!signal?.aborted) setActivity(res.items)
      })
      .catch((err) => {
        if (!signal?.aborted) {
          setActivity([])
          setActivityError(err instanceof Error ? err.message : 'Unable to load activity')
        }
      })
      .finally(() => {
        if (!signal?.aborted) setActivityLoading(false)
      })

    setHealthError(null)
    fetchHealth()
      .then((res) => {
        if (!signal?.aborted) setHealth(res)
      })
      .catch((err) => {
        if (!signal?.aborted) {
          setHealth(null)
          setHealthError(err instanceof Error ? err.message : 'Backend unreachable')
        }
      })
  }, [])

  useEffect(() => {
    document.title = isHi
      ? 'सारांश — कंट्रोल सेंटर — QueuelessBharat'
      : 'Overview — Startup Control Center — QueuelessBharat'
  }, [isHi])

  useEffect(() => {
    const controller = new AbortController()
    loadAll(controller.signal)
    return () => controller.abort()
  }, [loadAll])

  const healthOk = health?.status === 'ok' && health?.database === 'connected'

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)] leading-tight">
            {wc.overviewTitle}
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-1">
            {wc.overviewSubtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/control/directory/reviews" className={ctrlBtn}>
            {pt('Review queue')}
          </Link>
          <Link to="/control/directory/facilities/new" className={ctrlBtnPrimary}>
            {CtrlIcon.plus()}
            <span>{pt('Create facility')}</span>
          </Link>
        </div>
      </div>

      {/* Actionable attention strip */}
      {summary && (summary.in_review_facilities > 0 || summary.pending_staff_approvals > 0) && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-[13px] flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            <strong>{isHi ? 'कार्रवाई आवश्यक:' : 'Action needed:'}</strong>{' '}
            {isHi
              ? `${summary.in_review_facilities} केंद्र समीक्षा में हैं${summary.pending_staff_approvals > 0 ? ` और ${summary.pending_staff_approvals} स्टाफ़ अनुरोध अनुमोदन हेतु लंबित हैं।` : '।'}`
              : `${summary.in_review_facilities} ${summary.in_review_facilities === 1 ? 'facility is' : 'facilities are'} in review${summary.pending_staff_approvals > 0 ? ` and ${summary.pending_staff_approvals} staff ${summary.pending_staff_approvals === 1 ? 'request awaits' : 'requests await'} approval.` : '.'}`}
          </span>
          <span className="flex flex-wrap items-center gap-3 text-[12.5px] font-semibold">
            {summary.in_review_facilities > 0 && (
              <Link to="/control/directory/reviews" className="underline underline-offset-2">
                {isHi ? 'कतार खोलें →' : 'Open queue →'}
              </Link>
            )}
            {summary.pending_staff_approvals > 0 && (
              <Link to="/control/team" className="underline underline-offset-2">
                {isHi ? 'स्टाफ़ जाँचें →' : 'Review staff →'}
              </Link>
            )}
          </span>
        </div>
      )}

      {/* Segmented Operational KPI Strip (independent error state) */}
      {summaryLoading ? (
        <Panel>
          <SectionLoading label={isHi ? 'निर्देशिका सारांश लोड हो रहा है' : 'Loading directory summary'} rows={2} />
        </Panel>
      ) : summaryError || !summary ? (
        <Panel>
          <SectionError
            title={isHi ? 'सारांश आँकड़े अनुपलब्ध' : 'Summary metrics unavailable'}
            message={
              summaryError ||
              (isHi
                ? 'समग्र निर्देशिका आँकड़े लोड नहीं हो सके।'
                : 'Could not load aggregate directory metrics.')
            }
            onRetry={() => loadAll()}
          />
        </Panel>
      ) : (
        <section
          aria-label={isHi ? 'निर्देशिका सारांश आँकड़े' : 'Directory summary metrics'}
          className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 bg-[var(--qb-surface)] border border-[var(--qb-border)] rounded-[10px] overflow-hidden shadow-[0_1px_2px_rgba(16,20,23,0.04)]"
        >
          <div className="p-4 border-b xl:border-b-0 border-r border-[var(--qb-border)]">
            <div className="text-xs font-medium text-[var(--qb-text-muted)]">{pt('Published')}</div>
            <div className="font-mono-num text-[28px] font-semibold tracking-[-0.04em] leading-tight mt-1 text-[var(--qb-text)]">
              {summary.published_facilities}
            </div>
            <div className="text-[11px] text-[var(--qb-text-muted)] mt-1">
              {isHi
                ? `${summary.publicly_visible_facilities} सार्वजनिक रूप से दृश्य`
                : `${summary.publicly_visible_facilities} publicly visible`}
            </div>
          </div>

          <div className="p-4 border-b xl:border-b-0 md:border-r border-[var(--qb-border)]">
            <div className="text-xs font-medium text-[var(--qb-text-muted)]">{pt('In review')}</div>
            <div className="font-mono-num text-[28px] font-semibold tracking-[-0.04em] leading-tight mt-1 text-[var(--qb-warn-ink)]">
              {summary.in_review_facilities}
            </div>
            <div className="text-[11px] text-[var(--qb-text-muted)] mt-1">
              {isHi ? 'सक्रिय रूप से समीक्षाधीन' : 'Actively under review'}
            </div>
          </div>

          <div className="p-4 border-b xl:border-b-0 border-r border-[var(--qb-border)]">
            <div className="text-xs font-medium text-[var(--qb-text-muted)]">
              {isHi ? 'सत्यापन कार्यभार' : 'Verification workload'}
            </div>
            <div className="font-mono-num text-[28px] font-semibold tracking-[-0.04em] leading-tight mt-1 text-[var(--qb-text)]">
              {summary.verification_workload}
            </div>
            <div className="text-[11px] text-[var(--qb-text-muted)] mt-1">
              {isHi ? 'असत्यापित, समीक्षा व पुनः समीक्षा' : 'Unverified, review & re-review'}
            </div>
          </div>

          <div className="p-4 border-b md:border-b-0 xl:border-r border-[var(--qb-border)]">
            <div className="text-xs font-medium text-[var(--qb-text-muted)]">{isHi ? 'ड्राफ़्ट' : 'Drafts'}</div>
            <div className="font-mono-num text-[28px] font-semibold tracking-[-0.04em] leading-tight mt-1 text-[var(--qb-text)]">
              {summary.draft_facilities}
            </div>
            <div className="text-[11px] text-[var(--qb-text-muted)] mt-1">
              {isHi ? 'नागरिकों से छिपे हुए' : 'Hidden from citizens'}
            </div>
          </div>

          <div className="p-4 border-r border-[var(--qb-border)]">
            <div className="text-xs font-medium text-[var(--qb-text-muted)]">{pt('Active partners')}</div>
            <div className="font-mono-num text-[28px] font-semibold tracking-[-0.04em] leading-tight mt-1 text-[var(--qb-accent)]">
              {summary.active_partners}
            </div>
            <div className="text-[11px] text-[var(--qb-text-muted)] mt-1">
              {isHi
                ? `${summary.live_queue_eligible_facilities} लाइव-कतार पात्र`
                : `${summary.live_queue_eligible_facilities} live-queue eligible`}
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs font-medium text-[var(--qb-text-muted)]">{isHi ? 'API व डेटाबेस' : 'API & database'}</div>
            <div
              className={`font-display text-lg font-semibold tracking-tight pt-2 ${
                healthError
                  ? 'text-[var(--qb-err-ink)]'
                  : healthOk
                    ? 'text-[var(--qb-ok-ink)]'
                    : health
                      ? 'text-[var(--qb-warn-ink)]'
                      : 'text-[var(--qb-text-muted)]'
              }`}
            >
              {healthError ? (isHi ? 'अनुपलब्ध' : 'Unreachable') : healthOk ? pt('Healthy') : health ? pt('Degraded') : isHi ? 'जाँचा जा रहा है' : 'Checking'}
            </div>
            <div className="text-[11px] text-[var(--qb-text-muted)] mt-1">
              {healthOk
                ? isHi ? 'Valkey व इन्फ्रा जाँचे नहीं गए' : 'Valkey & infra not checked'
                : healthError
                  ? isHi ? 'हेल्थ एंडपॉइंट विफल' : 'Health endpoint failed'
                  : health
                    ? isHi ? 'डेटाबेस जाँच प्रभावित' : 'Database check degraded'
                    : isHi ? '/api/v1/health जाँचा जा रहा है…' : 'Checking /api/v1/health…'}
            </div>
          </div>
        </section>
      )}

      {/* Asymmetric 2-column desktop workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.65fr)_minmax(290px,0.85fr)] gap-4 items-start">
        <div className="space-y-4 min-w-0">
          <Panel>
            <div className="px-4 py-3 border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[13.5px] font-semibold text-[var(--qb-text)]">
                  {pt('Review Workload')}
                </h2>
                <p className="text-xs text-[var(--qb-text-muted)]">
                  {isHi
                    ? 'सत्यापन की प्रतीक्षा में वास्तविक निर्देशिका रिकॉर्ड (सिम्युलेटेड अलग)'
                    : 'Real directory records awaiting verification (simulated fixtures excluded)'}
                </p>
              </div>
              <Link
                to="/control/directory/reviews"
                className="text-[12.5px] font-semibold text-[var(--qb-accent)] hover:underline whitespace-nowrap"
              >
                {pt('View all →')}
              </Link>
            </div>
            {workloadLoading ? (
              <SectionLoading label={isHi ? 'समीक्षा कार्यभार लोड हो रहा है' : 'Loading review workload'} rows={3} />
            ) : workloadError ? (
              <SectionError
                title={isHi ? 'समीक्षा कार्यभार लोड नहीं हो सका' : 'Unable to load review workload'}
                message={workloadError}
                onRetry={() => loadAll()}
              />
            ) : workload.length === 0 ? (
              <SectionEmpty
                title={isHi ? 'समीक्षा कतार खाली है' : 'Review queue is clear'}
                description={
                  isHi
                    ? 'अभी सत्यापन के लिए कोई वास्तविक केंद्र प्रतीक्षारत नहीं है।'
                    : 'No real facilities currently await verification.'
                }
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Link to="/control/directory/facilities/new" className={ctrlBtnSm}>
                      {pt('Create facility')}
                    </Link>
                    {devSimulationEnabled && summary && summary.simulated_facilities > 0 && (
                      <Link
                        to="/control/directory/reviews?scope=simulated"
                        className={ctrlBtnSm}
                      >
                        {isHi
                          ? `सिमुलेटेड देखें (${summary.simulated_facilities}, डेव)`
                          : `Inspect simulated (${summary.simulated_facilities}, dev)`}
                      </Link>
                    )}
                  </div>
                }
              />
            ) : (
              <div>
                {workload.map((f) => (
                  <div
                    key={f.id}
                    className="px-4 py-3 border-b last:border-b-0 border-[var(--qb-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-[var(--qb-surface-subtle)]/40 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-[var(--qb-text)] truncate">
                        {f.name}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <span className="text-xs text-[var(--qb-text-muted)]">
                          {f.city}, {f.state} · {formatLabel(f.ownership_type)}
                        </span>
                        <VerificationBadge status={f.verification_status} />
                      </div>
                    </div>
                    <Link
                      to={`/control/directory/reviews?facility=${encodeURIComponent(f.id)}`}
                      className={`${ctrlBtnSm} self-start sm:self-center`}
                    >
                      {isHi ? 'समीक्षा करें' : 'Review'}
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel>
            <div className="px-4 py-3 border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold text-[var(--qb-text)]">
                {pt('Recent Activity')}
              </h2>
              <Link
                to="/control/audit-logs"
                className="text-[12.5px] font-semibold text-[var(--qb-accent)] hover:underline whitespace-nowrap"
              >
                {pt('Audit logs →')}
              </Link>
            </div>
            {activityLoading ? (
              <SectionLoading label={isHi ? 'ऑडिट गतिविधि लोड हो रही है' : 'Loading audit activity'} rows={3} />
            ) : activityError ? (
              <SectionError
                title={isHi ? 'हाल की गतिविधि लोड नहीं हो सकी' : 'Unable to load recent activity'}
                message={activityError}
                onRetry={() => loadAll()}
              />
            ) : activity.length === 0 ? (
              <SectionEmpty
                title={isHi ? 'अभी कोई प्रशासनिक गतिविधि नहीं' : 'No administrative activity yet'}
                description={
                  isHi
                    ? 'केंद्र जोड़ने, समीक्षा और प्रकाशन के अपडेट यहाँ अपने आप दिखाई देते हैं।'
                    : 'Directory creations, reviews, and publication updates appear here automatically.'
                }
              />
            ) : (
              <div>
                {activity.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedAudit(item)}
                    className="w-full text-left px-4 py-3 border-b last:border-b-0 border-[var(--qb-border)] grid grid-cols-[10px_minmax(0,1fr)] sm:grid-cols-[10px_minmax(0,1fr)_auto] gap-x-3 gap-y-1 items-start hover:bg-[var(--qb-surface-subtle)]/40 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--qb-ring)]"
                  >
                    <span
                      aria-hidden="true"
                      className={`w-2 h-2 rounded-full mt-1.5 ${
                        item.is_simulated ? 'bg-[var(--qb-warn-ink)]' : 'bg-[var(--qb-accent)]'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-semibold text-[var(--qb-text)]">
                          {formatLabel(item.action.replace('.', ' — '))}
                        </span>
                        {item.is_simulated && (
                          <>
                            <ProvenanceBadgeCtrl status="simulated" />
                            {item.provenance_source === 'current_record' && (
                              <span
                                className="text-[10.5px] text-[var(--qb-text-muted)]"
                                title={
                                  isHi
                                    ? 'वर्तमान रिकॉर्ड स्थिति से अनुमानित; घटना के समय दर्ज नहीं।'
                                    : 'Derived from current record state; not recorded at event time.'
                                }
                              >
                                {isHi ? '(वर्तमान रिकॉर्ड)' : '(current record)'}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                      <div className="text-xs text-[var(--qb-text-muted)] truncate">
                        {item.note ||
                          (isHi
                            ? `${formatLabel(item.entity_type)} रिकॉर्ड अपडेट किया गया`
                            : `${formatLabel(item.entity_type)} record updated`)}
                      </div>
                    </div>
                    <span className="col-start-2 sm:col-start-auto font-mono-num text-[11.5px] text-[var(--qb-text-muted)] whitespace-nowrap">
                      {formatUtcDateTime(item.created_at)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </Panel>
        </div>

        <div className="space-y-4 min-w-0">
          <Panel>
            <div className="px-4 py-3 border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold text-[var(--qb-text)]">
                {pt('Reported Health')}
              </h2>
              <Link
                to="/control/system-health"
                className="text-[12.5px] font-semibold text-[var(--qb-accent)] hover:underline whitespace-nowrap"
              >
                {pt('Details →')}
              </Link>
            </div>
            <div className="divide-y divide-[var(--qb-border)] text-[13px]">
              <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                <span className="text-[var(--qb-text-secondary)]">{pt('API service')}</span>
                {healthError ? (
                  <CtrlBadge tone="err">{pt('Unreachable')}</CtrlBadge>
                ) : health?.status === 'ok' ? (
                  <CtrlBadge tone="ok">{pt('Operational')}</CtrlBadge>
                ) : health ? (
                  <CtrlBadge tone="warn">{pt('Degraded')}</CtrlBadge>
                ) : (
                  <CtrlBadge tone="neutral">{pt('Checking')}</CtrlBadge>
                )}
              </div>
              <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                <span className="text-[var(--qb-text-secondary)]">{pt('PostgreSQL database')}</span>
                {healthError ? (
                  <CtrlBadge tone="err">{pt('Unreachable')}</CtrlBadge>
                ) : health?.database === 'connected' ? (
                  <CtrlBadge tone="ok">{pt('Connected')}</CtrlBadge>
                ) : health ? (
                  <CtrlBadge tone="err">{pt('Disconnected')}</CtrlBadge>
                ) : (
                  <CtrlBadge tone="neutral">{pt('Checking')}</CtrlBadge>
                )}
              </div>
              <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                <span className="text-[var(--qb-text-secondary)]">
                  {pt('Cache / rate limiter (Valkey)')}
                </span>
                <CtrlBadge tone="neutral">{pt('Not checked')}</CtrlBadge>
              </div>
              <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                <span className="text-[var(--qb-text-secondary)]">{pt('Environment')}</span>
                <span className="font-mono-num text-xs text-[var(--qb-text-muted)]">
                  {health?.environment || '—'}
                </span>
              </div>
              <p className="px-4 py-2.5 text-[11.5px] text-[var(--qb-text-muted)] leading-relaxed">
                {isHi ? (
                  <>
                    यहाँ केवल <code className="font-mono-num">/api/v1/health</code> से API और डेटाबेस
                    कनेक्शन की जाँच दिखाई जाती है। Valkey और संपूर्ण सिस्टम स्थिति की जाँच यहाँ नहीं
                    होती।
                  </>
                ) : (
                  <>
                    Only API liveness and database connectivity are reported by{' '}
                    <code className="font-mono-num">/api/v1/health</code>. Valkey and full
                    deployment health are not verified here.
                  </>
                )}
              </p>
            </div>
          </Panel>

          <Panel>
            <div className="px-4 py-3 border-b border-[var(--qb-border)]">
              <h2 className="text-[13.5px] font-semibold text-[var(--qb-text)]">
                {pt('Operational Summary')}
              </h2>
            </div>
            <div className="p-4 space-y-2.5 text-[13px]">
              <div className="flex justify-between gap-2">
                <span className="text-[var(--qb-text-secondary)]">{pt('Real directory records')}</span>
                <span className="font-mono-num text-[var(--qb-text)]">
                  {summary ? summary.total_facilities : '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--qb-text-secondary)]">{pt('Pending staff approvals')}</span>
                <Link
                  to="/control/team"
                  className="font-semibold text-[var(--qb-accent)] hover:underline font-mono-num"
                >
                  {summary ? summary.pending_staff_approvals : '—'}
                </Link>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--qb-text-secondary)]">
                  {isHi ? 'संग्रहीत रिकॉर्ड' : 'Archived records'}
                </span>
                <span className="font-mono-num text-[var(--qb-text-muted)]">
                  {summary ? summary.archived_facilities : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--qb-text-secondary)]">
                  {isHi ? 'सिमुलेटेड (अलग रखा गया)' : 'Simulated (isolated)'}
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-mono-num text-[var(--qb-warn-ink)]">
                    {summary ? summary.simulated_facilities : '—'}
                  </span>
                  {devSimulationEnabled && summary && summary.simulated_facilities > 0 && (
                    <Link
                      to="/control/directory/facilities?provenance=simulated"
                      className="text-xs font-semibold text-[var(--qb-accent)] hover:underline whitespace-nowrap"
                    >
                      {isHi ? 'जाँचें (डेव) →' : 'Inspect (dev) →'}
                    </Link>
                  )}
                </span>
              </div>
              <p className="pt-2.5 border-t border-[var(--qb-border)] text-xs text-[var(--qb-text-muted)] leading-relaxed">
                {isHi
                  ? 'वास्तविक आँकड़ों में सिमुलेटेड रिकॉर्ड शामिल नहीं होते। निर्देशिका सत्यापन केवल जानकारी की पुष्टि करता है — इससे ऑनलाइन कतारें चालू नहीं होतीं।'
                  : 'Real metrics exclude simulated fixtures. Directory verification confirms metadata accuracy only and never enables online queues.'}
              </p>
            </div>
          </Panel>
        </div>
      </div>

      <ControlDrawer
        isOpen={Boolean(selectedAudit)}
        title={
          selectedAudit
            ? `${isHi ? 'ऑडिट घटना' : 'Audit Event'} — ${selectedAudit.id.slice(0, 8)}`
            : isHi ? 'ऑडिट घटना' : 'Audit Event'
        }
        onClose={() => setSelectedAudit(null)}
      >
        {selectedAudit && (
          <>
            <dl className="grid grid-cols-[120px_1fr] gap-y-2 gap-x-3 text-[13px]">
              <dt className="text-[var(--qb-text-muted)]">{isHi ? 'समय' : 'Timestamp'}</dt>
              <dd className="font-mono-num">{formatUtcDateTime(selectedAudit.created_at)}</dd>
              <dt className="text-[var(--qb-text-muted)]">{pt('Action')}</dt>
              <dd className="flex flex-wrap items-center gap-1.5">
                <CtrlBadge tone="info" className="font-mono-num">
                  {selectedAudit.action}
                </CtrlBadge>
                {selectedAudit.is_simulated && <ProvenanceBadgeCtrl status="simulated" />}
              </dd>
              <dt className="text-[var(--qb-text-muted)]">{pt('Origin')}</dt>
              <dd className="space-y-0.5">
                <div>
                  {selectedAudit.is_simulated === true
                    ? isHi ? 'सिमुलेटेड रिकॉर्ड (केवल डेव)' : 'Simulated fixture (dev only)'
                    : selectedAudit.is_simulated === false
                      ? isHi ? 'वास्तविक निर्देशिका रिकॉर्ड' : 'Real directory record'
                      : isHi ? 'दर्ज नहीं / अज्ञात' : 'Not recorded / unknown'}
                </div>
                <div className="text-[11.5px] text-[var(--qb-text-muted)]">
                  {selectedAudit.provenance_source === 'event'
                    ? isHi ? 'स्रोत: अपरिवर्तनीय घटना रिकॉर्ड में दर्ज।' : 'Source: recorded in immutable event payload.'
                    : selectedAudit.provenance_source === 'current_record'
                      ? isHi ? 'स्रोत: वर्तमान रिकॉर्ड स्थिति से अनुमानित।' : 'Source: inferred from current record state (not recorded at event time).'
                      : isHi ? 'स्रोत: अनुपलब्ध।' : 'Source: unavailable.'}
                </div>
              </dd>
              <dt className="text-[var(--qb-text-muted)]">{pt('Record')}</dt>
              <dd className="font-mono-num break-all">
                {selectedAudit.entity_type}:{selectedAudit.entity_id}
              </dd>
              <dt className="text-[var(--qb-text-muted)]">{isHi ? 'कर्ता ID' : 'Actor ID'}</dt>
              <dd className="font-mono-num break-all">
                {selectedAudit.actor_user_id || 'system'}
              </dd>
              <dt className="text-[var(--qb-text-muted)]">{pt('Note')}</dt>
              <dd>{selectedAudit.note || '—'}</dd>
            </dl>
            <div>
              <div className="text-xs font-medium text-[var(--qb-text-muted)] mb-1.5">
                {isHi ? 'बदलाव विवरण (केवल पढ़ने योग्य)' : 'Change Details (Read-Only)'}
              </div>
              <pre className="p-3 rounded-lg bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] font-mono-num text-xs overflow-x-auto whitespace-pre-wrap break-words">
                {JSON.stringify(selectedAudit.changes, null, 2)}
              </pre>
            </div>
          </>
        )}
      </ControlDrawer>
    </div>
  )
}

export default ControlOverviewPage
