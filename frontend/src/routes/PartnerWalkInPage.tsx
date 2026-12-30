import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError } from '../api/client'
import { fetchFacilityServices } from '../api/operations'
import { checkInQueue, fetchQueueStatus } from '../api/queue'
import {
  AvailabilityStateBadge,
  PartnerBadge,
  PartnerIcon,
  PartnerPanel,
  partnerBtn,
  partnerBtnPrimaryLg,
  partnerInput,
  partnerSelect,
} from '../components/partner/PartnerPrimitives'
import { usePartner } from '../context/PartnerContext'
import type { FacilityServiceSummaryItem } from '../types/operations'
import type { QueueSession, QueueStatusResponse } from '../types/queue'

export const PartnerWalkInPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].partner.pages
  const { selectedFacilityId, selectedMembership, summary, isUnassigned, refreshSummary } =
    usePartner()

  const [services, setServices] = useState<FacilityServiceSummaryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedServiceId, setSelectedServiceId] = useState('')
  const [participantLabel, setParticipantLabel] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [issued, setIssued] = useState<{
    session: QueueSession
    serviceName: string
    statusSnapshot: QueueStatusResponse | null
    hadStaffedCapacity: boolean
  } | null>(null)
  const [intentKey, setIntentKey] = useState<string | null>(null)

  const loadServices = useCallback(async () => {
    if (!selectedFacilityId) {
      setServices([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const list = await fetchFacilityServices(selectedFacilityId)
      setServices(list)
      setSelectedServiceId((prev) => {
        if (prev && list.some((s) => s.id === prev)) return prev
        if (
          selectedMembership?.assigned_service_id &&
          list.some((s) => s.id === selectedMembership.assigned_service_id)
        ) {
          return selectedMembership.assigned_service_id
        }
        return list[0]?.id || ''
      })
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isHi
            ? 'अधिकृत सेवाएँ लोड नहीं हो सकीं'
            : 'Unable to load authorized services'
      )
    } finally {
      setLoading(false)
    }
  }, [selectedFacilityId, selectedMembership, isHi])

  useEffect(() => {
    document.title = isHi
      ? 'वॉक-इन पंजीकरण — पार्टनर पोर्टल — QueuelessBharat'
      : 'Walk-in Registration — Partner Portal — QueuelessBharat'
  }, [isHi])

  useEffect(() => {
    void loadServices()
  }, [loadServices])

  const selectedService = services.find((s) => s.id === selectedServiceId) || null
  const isPartnershipActive =
    summary?.facility.partnership_status === 'active_partner' ||
    summary?.facility.data_provenance === 'simulated'
  const isServicePausedOrClosed = Boolean(
    selectedService &&
      (selectedService.availability_status === 'paused' ||
        selectedService.availability_status === 'temporarily_unavailable' ||
        selectedService.availability_status === 'discontinued')
  )
  const isAdmissionBlocked = Boolean(
    selectedService &&
      selectedService.data_provenance !== 'simulated' &&
      (isServicePausedOrClosed || !isPartnershipActive)
  )

  const activeCounters = selectedService?.counters_active ?? 0
  const staffedCounters = selectedService?.counters_staffed ?? 0
  const hasUsableCapacity = activeCounters > 0 && staffedCounters > 0
  const showCapacityWarning = Boolean(
    selectedService && !isAdmissionBlocked && !hasUsableCapacity
  )

  const handleIssueToken = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedService || submitting || isAdmissionBlocked) return
    setSubmitting(true)
    setSubmitError(null)

    const key =
      intentKey ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `walkin-${crypto.randomUUID()}`
        : `walkin-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`)
    setIntentKey(key)

    try {
      const label = participantLabel.trim() || undefined
      const session = await checkInQueue(selectedService.id, label, key)
      let statusSnapshot: QueueStatusResponse | null = null
      try {
        statusSnapshot = await fetchQueueStatus(selectedService.id)
      } catch {
        // Non-fatal: ETA shown only when available and staffed capacity exists
      }
      setIssued({
        session,
        serviceName: selectedService.name,
        statusSnapshot,
        hadStaffedCapacity: hasUsableCapacity,
      })
      setParticipantLabel('')
      setIntentKey(null)
      await Promise.all([loadServices(), refreshSummary()])
    } catch (err) {
      if (err instanceof ApiError && (err.status === 400 || err.status === 403 || err.status === 409)) {
        setIntentKey(null)
      }
      setSubmitError(
        err instanceof Error
          ? err.message
          : isHi
            ? 'वॉक-इन टोकन जारी नहीं हो सका'
            : 'Unable to issue walk-in token'
      )
    } finally {
      setSubmitting(false)
    }
  }

  if (isUnassigned) {
    return (
      <div
        role="status"
        className="p-5 rounded-[10px] border border-[var(--qb-warn-line)] bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)] space-y-1"
      >
        <h1 className="text-[15px] font-semibold">{pt('No Service Desk Assigned')}</h1>
        <p className="text-[13px]">
          {pt('An active facility membership or assigned service is required before registering walk-in participants.')}
        </p>
      </div>
    )
  }

  const canShowWaitEstimate = Boolean(
    issued?.hadStaffedCapacity &&
      issued.statusSnapshot?.estimated_wait?.is_available &&
      issued.statusSnapshot.estimated_wait.lower_minutes != null &&
      issued.statusSnapshot.estimated_wait.upper_minutes != null
  )

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
          {wc.walkInTitle}
        </h1>
        <p className="text-[13px] text-[var(--qb-text-muted)] mt-1">
          {wc.walkInSubtitle}
        </p>
      </div>

      {/* Privacy minimization notice */}
      <div className="px-3.5 py-2.5 rounded-lg bg-[var(--ctrl-info-bg)] border border-[var(--ctrl-info-line)] text-[var(--ctrl-info-ink)] text-[12.5px] flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0">{PartnerIcon.shield('w-4 h-4')}</span>
        <span>
          <span className="font-semibold">{pt('Data minimization:')}</span>{' '}
          {pt('Do not enter phone numbers, Aadhaar, PAN, medical details, or identity document numbers. Only an optional short desk label is accepted.')}
        </span>
      </div>

      {issued && (
        <PartnerPanel className="border-[var(--qb-ok-line)]">
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <PartnerBadge tone="ok" dot>
                {pt('Token issued')}
              </PartnerBadge>
              <button
                type="button"
                onClick={() => setIssued(null)}
                className="text-xs font-medium text-[var(--qb-text-muted)] hover:text-[var(--qb-text)] cursor-pointer"
              >
                {pt('Register another')}
              </button>
            </div>

            <div className="flex flex-wrap items-baseline gap-3">
              <span
                data-testid="walkin-issued-token"
                className="font-mono-num text-[38px] font-bold tracking-[-0.03em] text-[var(--qb-accent)] leading-none"
              >
                {issued.session.token_code || `TK-${issued.session.id.slice(0, 6).toUpperCase()}`}
              </span>
              <div className="text-[13px] text-[var(--qb-text-secondary)]">
                <div className="font-semibold text-[var(--qb-text)]">{issued.serviceName}</div>
                {issued.session.issued_date && (
                  <div className="font-mono-num text-[11.5px] text-[var(--qb-text-muted)]">
                    {isHi ? 'सेवा तिथि:' : 'Service date:'} {issued.session.issued_date} (
                    {summary?.facility.timezone || 'Asia/Kolkata'})
                  </div>
                )}
              </div>
            </div>

            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-3 border-t border-[var(--qb-border)] text-[12px]">
              <div>
                <dt className="text-[var(--qb-text-muted)]">{pt('Status')}</dt>
                <dd className="font-semibold text-[var(--qb-text)] mt-0.5">
                  {issued.session.status === 'WAITING' ? pt('Waiting') : issued.session.status}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--qb-text-muted)]">{pt('Waiting ahead')}</dt>
                <dd className="font-mono-num font-semibold text-[var(--qb-text)] mt-0.5">
                  {issued.statusSnapshot
                    ? Math.max(0, issued.statusSnapshot.queue_state.waiting_count - 1)
                    : pt('Unavailable')}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--qb-text-muted)]">{pt('Estimated wait')}</dt>
                <dd className="font-mono-num font-semibold text-[var(--qb-text)] mt-0.5">
                  {canShowWaitEstimate && issued.statusSnapshot
                    ? `${Math.round(issued.statusSnapshot.estimated_wait.lower_minutes!)}–${Math.round(issued.statusSnapshot.estimated_wait.upper_minutes!)} ${isHi ? 'मिनट' : 'min'}`
                    : issued.hadStaffedCapacity
                      ? pt('Unavailable')
                      : pt('Unavailable (no staffed counter)')}
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Link to="/partner/queue" className={partnerBtn}>
                {pt('Open Live Queue')}
              </Link>
            </div>
          </div>
        </PartnerPanel>
      )}

      <PartnerPanel>
        <div className="px-4 py-3 border-b border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[13.5px] font-semibold text-[var(--qb-text)]">
            {pt('Assisted check-in form')}
          </h2>
          {selectedService && (
            <div className="inline-flex items-center gap-1.5">
              <AvailabilityStateBadge status={selectedService.availability_status} />
              <PartnerBadge tone={hasUsableCapacity ? 'ok' : 'warn'}>
                {isHi
                  ? `${selectedService.counters_active} सक्रिय · ${staffedCounters} स्टाफ़युक्त`
                  : `${selectedService.counters_active} active · ${staffedCounters} staffed`}
              </PartnerBadge>
            </div>
          )}
        </div>

        {loading ? (
          <div className="p-6 text-[13px] text-[var(--qb-text-muted)]">
            {pt('Loading authorized services…')}
          </div>
        ) : error ? (
          <div className="p-5 text-[13px] text-[var(--qb-err-ink)] flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <button type="button" onClick={() => void loadServices()} className={partnerBtn}>
              {pt('Retry')}
            </button>
          </div>
        ) : services.length === 0 ? (
          <div className="p-6 text-[13px] text-[var(--qb-text-muted)]">
            {pt('No services are currently authorized for walk-in registration in this facility.')}
          </div>
        ) : (
          <form onSubmit={(e) => void handleIssueToken(e)} className="p-5 space-y-4">
            <div className="space-y-1">
              <label htmlFor="walkin-service-select" className="block text-[12.5px] font-semibold">
                {pt('Service *')}
              </label>
              <select
                id="walkin-service-select"
                value={selectedServiceId}
                onChange={(e) => {
                  setSelectedServiceId(e.target.value)
                  setSubmitError(null)
                  setIntentKey(null)
                }}
                className={`${partnerSelect} w-full h-[40px]`}
              >
                {services.map((svc) => {
                  const sc = svc.counters_staffed ?? 0
                  return (
                    <option key={svc.id} value={svc.id}>
                      {isHi
                        ? `${svc.name} (${svc.availability_status.replace(/_/g, ' ')}) · ${svc.counters_active} सक्रिय / ${sc} स्टाफ़युक्त · ${svc.waiting_count} प्रतीक्षा में`
                        : `${svc.name} (${svc.availability_status.replace(/_/g, ' ')}) · ${svc.counters_active} active / ${sc} staffed · ${svc.waiting_count} waiting`}
                    </option>
                  )
                })}
              </select>
            </div>

            {selectedService && selectedService.availability_status === 'unknown' && (
              <div
                role="status"
                className="p-3 rounded-lg bg-[var(--ctrl-info-bg)] border border-[var(--ctrl-info-line)] text-[var(--ctrl-info-ink)] text-[12.5px]"
              >
                <span className="font-semibold">{pt('Unknown availability:')}</span>{' '}
                {pt('This service has no explicit availability state set (typical for legacy simulated fixtures).')}
              </div>
            )}

            {selectedService && isAdmissionBlocked && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-[12.5px]"
              >
                <span className="font-semibold">{pt('New admission blocked:')}</span>{' '}
                {isServicePausedOrClosed
                  ? isHi
                    ? `यह सेवा '${selectedService.availability_status.replace(/_/g, ' ')}' चिह्नित है। नए वॉक-इन टोकन जारी करने से पहले उपलब्धता फिर से शुरू करें।`
                    : `This service is marked '${selectedService.availability_status.replace(/_/g, ' ')}'. Resume availability before issuing new walk-in tokens.`
                  : isHi
                    ? `केंद्र साझेदारी स्थिति '${summary?.facility.partnership_status || 'unpartnered'}' है। लाइव कतार प्रवेश के लिए सक्रिय संचालन साझेदारी आवश्यक है।`
                    : `Facility partnership status is '${summary?.facility.partnership_status || 'unpartnered'}'. Live queue admission requires an active operational partnership.`}
              </div>
            )}

            {showCapacityWarning && (
              <div
                id="walkin-capacity-warning"
                role="alert"
                className="p-3 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-[12.5px] space-y-1"
              >
                <div className="font-semibold">
                  {pt('No usable staffed counter capacity right now')}
                </div>
                <p>
                  {activeCounters === 0
                    ? isHi
                      ? 'इस सेवा के सभी काउंटर रुके हुए हैं, रखरखाव में हैं या निष्क्रिय हैं।'
                      : 'All counters for this service are paused, in maintenance, or inactive.'
                    : isHi
                      ? `${activeCounters} काउंटर सक्रिय हैं, पर किसी पर ऑपरेटर असाइन नहीं है।`
                      : `${activeCounters} counter(s) are active, but zero have an assigned operator.`}{' '}
                  {isHi
                    ? 'वर्तमान कतार नीति प्रवेश खुले रहने पर टोकन जारी करने की अनुमति देती है, लेकिन सक्रिय और स्टाफ़युक्त काउंटर उपलब्ध होने तक सेवा में देरी हो सकती है और प्रतीक्षा समय अनुमान अनुपलब्ध रहेगा।'
                    : 'Current queue policy allows issuing tokens while intake is open, but service may be delayed and wait time estimates are unavailable until a counter is active and staffed.'}
                </p>
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="walkin-label-input" className="block text-[12.5px] font-semibold">
                {pt('Short participant label (optional)')}
              </label>
              <input
                id="walkin-label-input"
                type="text"
                maxLength={60}
                value={participantLabel}
                onChange={(e) => {
                  setParticipantLabel(e.target.value)
                  setIntentKey(null)
                }}
                placeholder={pt('e.g. Walk-in desk guest (no phone/ID numbers)')}
                className={partnerInput}
              />
              <p className="text-[11.5px] text-[var(--qb-text-muted)]">
                {pt('Leave blank to register as “Walk-in Participant”.')}
              </p>
            </div>

            {submitError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-[12.5px]"
              >
                {submitError}
              </div>
            )}

            <div className="pt-1">
              <button
                id="btn-walkin-submit"
                type="submit"
                disabled={submitting || !selectedService || isAdmissionBlocked}
                className={partnerBtnPrimaryLg}
              >
                {submitting ? pt('Issuing token…') : pt('Issue walk-in token')}
              </button>
            </div>
          </form>
        )}
      </PartnerPanel>
    </div>
  )
}

export default PartnerWalkInPage
