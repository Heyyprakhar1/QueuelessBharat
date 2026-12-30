import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { fetchAdminAuditLogs, fetchAdminFacilities } from '../api/adminDirectory'
import {
  createPartnershipApplication,
  fetchAdminFacilityReadiness,
  fetchAdminPartnershipApplications,
  fetchFacilityPartnershipApplications,
  transitionFacilityPartnership,
  updatePartnershipApplicationStatus,
  verifyPartnershipRepresentative,
} from '../api/partnerships'
import {
  CtrlBadge,
  CtrlIcon,
  ctrlBtn,
  ctrlBtnDanger,
  ctrlBtnPrimary,
  ctrlBtnSm,
  ctrlInput,
  ctrlSelect,
  formatLabel,
  formatShortDate,
  formatUtcDateTime,
  Panel,
  SectionEmpty,
  SectionError,
  SectionLoading,
} from '../components/control/ControlPrimitives'
import { Dialog } from '../components/ui'
import { ActionMenu, type ActionMenuItem } from '../components/ui/ActionMenu'
import { useControlToast } from '../context/ControlToastContext'
import { presentReadinessCheck } from '../utils/readinessPresentation'
import type { AdminFacility, DirectoryAuditLog } from '../types/adminDirectory'
import type {
  PartnershipApplication,
  PartnershipApplicationListItem,
  PartnershipApplicationStatus,
  PartnershipReadinessResponse,
  PartnershipStatus,
} from '../types/operations'

const ALLOWED_NEXT_PARTNERSHIP_STATUS: Record<PartnershipStatus, PartnershipStatus[]> = {
  unpartnered: ['partner_requested'],
  partner_requested: ['onboarding', 'unpartnered'],
  onboarding: ['active_partner', 'unpartnered'],
  active_partner: ['suspended'],
  suspended: ['active_partner', 'unpartnered'],
}

function transitionActionLabel(
  target: PartnershipStatus,
  current: PartnershipStatus,
  isHi = false
): string {
  if (target === 'partner_requested') return isHi ? 'साझेदारी अनुरोधित चिह्नित करें' : 'Mark partner requested'
  if (target === 'onboarding') return isHi ? 'ऑनबोर्डिंग शुरू करें' : 'Start onboarding'
  if (target === 'active_partner') {
    if (isHi) return current === 'suspended' ? 'साझेदारी पुनः सक्रिय करें' : 'साझेदारी सक्रिय करें'
    return current === 'suspended' ? 'Reactivate partnership' : 'Activate partnership'
  }
  if (target === 'suspended') return isHi ? 'साझेदारी निलंबित करें' : 'Suspend partnership'
  if (target === 'unpartnered') {
    if (isHi) return current === 'suspended' ? 'साझेदारी समाप्त करें' : 'गैर-पार्टनर पर लौटाएँ'
    return current === 'suspended' ? 'Terminate partnership' : 'Return to unpartnered'
  }
  return formatLabel(target)
}

function humanizeProvenance(p: string, isHi = false): string {
  if (p === 'simulated') return isHi ? 'सिमुलेटेड फ़िक्सचर (डेव)' : 'Simulated fixture (dev)'
  if (p === 'unverified') return isHi ? 'असत्यापित स्रोत' : 'Unverified source'
  if (p === 'official') return isHi ? 'आधिकारिक स्रोत' : 'Official source'
  if (p === 'verified') return isHi ? 'सत्यापित स्रोत' : 'Verified source'
  return formatLabel(p)
}

function humanizeAuditAction(action: string, isHi = false): string {
  const arrowMatch = action.match(/^partnership\.([a-z_]+)->([a-z_]+)$/)
  if (arrowMatch) {
    const [, from, to] = arrowMatch
    if (to === 'partner_requested') return isHi ? 'साझेदारी अनुरोध दर्ज किया गया' : 'Recorded partnership request'
    if (to === 'onboarding') return isHi ? 'पार्टनर ऑनबोर्डिंग शुरू हुई' : 'Started partner onboarding'
    if (to === 'active_partner' && from === 'onboarding') return isHi ? 'संचालन साझेदारी सक्रिय हुई' : 'Activated operational partnership'
    if (to === 'active_partner' && from === 'suspended') return isHi ? 'संचालन साझेदारी पुनः सक्रिय हुई' : 'Reactivated operational partnership'
    if (to === 'suspended') return isHi ? 'संचालन साझेदारी निलंबित हुई' : 'Suspended operational partnership'
    if (to === 'unpartnered' && from === 'suspended') return isHi ? 'संचालन साझेदारी समाप्त हुई' : 'Terminated operational partnership'
    if (to === 'unpartnered') return isHi ? 'केंद्र को गैर-पार्टनर स्थिति पर लौटाया गया' : 'Returned facility to unpartnered'
    return `${formatLabel(from)} → ${formatLabel(to)}`
  }
  return action.replace(/[._]/g, ' ')
}

export const ControlPartnershipsPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].control.pages
  const [searchParams, setSearchParams] = useSearchParams()
  const { notify } = useControlToast()

  const [applications, setApplications] = useState<PartnershipApplicationListItem[]>([])
  const [appsLoading, setAppsLoading] = useState(true)
  const [appsError, setAppsError] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<PartnershipApplicationStatus | ''>('')

  const [facilities, setFacilities] = useState<AdminFacility[]>([])
  const [facilitiesLoading, setFacilitiesLoading] = useState(true)
  const selectedFacilityId = searchParams.get('facility') || ''
  const selectedFacility = facilities.find((f) => f.id === selectedFacilityId) || null

  const [facApps, setFacApps] = useState<PartnershipApplication[]>([])
  const [readiness, setReadiness] = useState<PartnershipReadinessResponse | null>(null)
  const [auditLogs, setAuditLogs] = useState<DirectoryAuditLog[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  const [busy, setBusy] = useState(false)

  // New application modal
  const [createOpen, setCreateOpen] = useState(false)
  const [newAppFacId, setNewAppFacId] = useState('')
  const [newAppOfficialName, setNewAppOfficialName] = useState('')
  const [newAppRepName, setNewAppRepName] = useState('')
  const [newAppEmail, setNewAppEmail] = useState('')
  const [newAppPhone, setNewAppPhone] = useState('')
  const [newAppEvidence, setNewAppEvidence] = useState('')
  const [newAppNotes, setNewAppNotes] = useState('')
  const [createError, setCreateError] = useState<string | null>(null)

  // Representative verification modal
  const [verifyTarget, setVerifyTarget] = useState<PartnershipApplication | null>(null)
  const [verifyEvidence, setVerifyEvidence] = useState('')
  const [verifyNote, setVerifyNote] = useState('')

  // Application approval / status confirmation modal
  const [appStatusTarget, setAppStatusTarget] = useState<{
    app: PartnershipApplication
    nextStatus: PartnershipApplicationStatus
  } | null>(null)
  const [appStatusNote, setAppStatusNote] = useState('')

  // Transition confirmation modal
  const [transitionTarget, setTransitionTarget] = useState<PartnershipStatus | null>(null)
  const [transitionReason, setTransitionReason] = useState('')
  const [transitionError, setTransitionError] = useState<string | null>(null)
  const [revalidatingReadiness, setRevalidatingReadiness] = useState(false)

  const loadApplications = useCallback(
    (signal?: AbortSignal) => {
      setAppsLoading(true)
      setAppsError(null)
      fetchAdminPartnershipApplications(
        { status: statusFilter, includeSimulated: false, limit: 50, offset: 0 },
        signal
      )
        .then((res) => {
          if (!signal?.aborted) setApplications(res.items)
        })
        .catch((err) => {
          if (!signal?.aborted) {
            setAppsError(err instanceof Error ? err.message : 'Unable to load applications')
          }
        })
        .finally(() => {
          if (!signal?.aborted) setAppsLoading(false)
        })
    },
    [statusFilter]
  )

  const loadFacilities = useCallback((signal?: AbortSignal) => {
    setFacilitiesLoading(true)
    fetchAdminFacilities(
      { include_archived: false, include_simulated: false, limit: 100, offset: 0 },
      signal
    )
      .then((res) => {
        if (!signal?.aborted) setFacilities(res.items)
      })
      .catch(() => {
        // Non-fatal
      })
      .finally(() => {
        if (!signal?.aborted) setFacilitiesLoading(false)
      })
  }, [])

  const loadFacilityDetail = useCallback(async (facId: string, signal?: AbortSignal) => {
    if (!facId) {
      setFacApps([])
      setReadiness(null)
      setAuditLogs([])
      return
    }
    setDetailLoading(true)
    setDetailError(null)
    try {
      const [appsResp, readyResp, logsResp] = await Promise.all([
        fetchFacilityPartnershipApplications(facId, signal),
        fetchAdminFacilityReadiness(facId, signal),
        fetchAdminAuditLogs({
          entityType: 'partnership_status',
          entityId: facId,
          limit: 20,
          signal,
        }),
      ])
      if (signal?.aborted) return
      setFacApps(appsResp)
      setReadiness(readyResp)
      setAuditLogs(logsResp.items)
    } catch (err) {
      if (!signal?.aborted) {
        setDetailError(
          err instanceof Error ? err.message : 'Unable to load partnership details for facility'
        )
      }
    } finally {
      if (!signal?.aborted) setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    document.title = isHi
      ? 'साझेदारियाँ — कंट्रोल सेंटर — QueuelessBharat'
      : 'Partnerships — Startup Control Center — QueuelessBharat'
  }, [isHi])

  useEffect(() => {
    const c = new AbortController()
    loadApplications(c.signal)
    loadFacilities(c.signal)
    return () => c.abort()
  }, [loadApplications, loadFacilities])

  useEffect(() => {
    if (!selectedFacilityId && facilities.length > 0) {
      const firstId = applications[0]?.location_id || facilities[0]?.id || ''
      if (firstId) {
        const next = new URLSearchParams(searchParams)
        next.set('facility', firstId)
        setSearchParams(next, { replace: true })
      }
    }
  }, [selectedFacilityId, facilities, applications, searchParams, setSearchParams])

  useEffect(() => {
    if (!selectedFacilityId) return
    const c = new AbortController()
    void loadFacilityDetail(selectedFacilityId, c.signal)
    return () => c.abort()
  }, [selectedFacilityId, loadFacilityDetail])

  const selectFacility = (id: string) => {
    const next = new URLSearchParams(searchParams)
    if (id) next.set('facility', id)
    else next.delete('facility')
    setSearchParams(next)
  }

  const openCreateModal = () => {
    const fac = selectedFacility || facilities[0] || null
    setNewAppFacId(fac?.id || '')
    setNewAppOfficialName(fac?.name || '')
    setNewAppRepName('')
    setNewAppEmail('')
    setNewAppPhone('')
    setNewAppEvidence('')
    setNewAppNotes('')
    setCreateError(null)
    setCreateOpen(true)
  }

  const handleCreateApplication = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newAppFacId || busy) return
    setBusy(true)
    setCreateError(null)
    try {
      await createPartnershipApplication({
        location_id: newAppFacId,
        official_facility_name: newAppOfficialName.trim(),
        representative_name: newAppRepName.trim(),
        work_email: newAppEmail.trim(),
        official_contact_phone: newAppPhone.trim() || undefined,
        evidence_reference: newAppEvidence.trim() || undefined,
        notes: newAppNotes.trim() || undefined,
      })
      setCreateOpen(false)
      notify(isHi ? 'साझेदारी आवेदन बनाया गया।' : 'Created partnership application.')
      selectFacility(newAppFacId)
      loadApplications()
      await loadFacilityDetail(newAppFacId)
    } catch (err) {
      setCreateError(
        err instanceof Error
          ? err.message
          : isHi
            ? 'आवेदन नहीं बन सका'
            : 'Unable to create application'
      )
    } finally {
      setBusy(false)
    }
  }

  const handleVerifyRep = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!verifyTarget || busy) return
    setBusy(true)
    try {
      await verifyPartnershipRepresentative(verifyTarget.id, {
        evidence_reference: verifyEvidence.trim() || undefined,
        note: verifyNote.trim() || undefined,
      })
      setVerifyTarget(null)
      setVerifyEvidence('')
      setVerifyNote('')
      notify(
        isHi
          ? 'प्रतिनिधि सत्यापन प्रमाणन दर्ज किया गया।'
          : 'Representative verification attestation recorded.'
      )
      loadApplications()
      if (selectedFacilityId) await loadFacilityDetail(selectedFacilityId)
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : isHi
            ? 'प्रतिनिधि का सत्यापन नहीं हो सका'
            : 'Unable to verify representative'
      )
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmAppStatus = async () => {
    if (!appStatusTarget || busy) return
    setBusy(true)
    try {
      const { app, nextStatus } = appStatusTarget
      await updatePartnershipApplicationStatus(app.id, {
        status: nextStatus,
        note:
          appStatusNote.trim() ||
          (isHi
            ? `कंट्रोल सेंटर के माध्यम से ${nextStatus} पर अपडेट किया गया`
            : `Updated to ${nextStatus} via Control Center`),
      })
      setAppStatusTarget(null)
      setAppStatusNote('')
      notify(
        isHi
          ? `आवेदन स्थिति ${formatLabel(nextStatus)} पर अपडेट की गई।`
          : `Application status updated to ${formatLabel(nextStatus)}.`
      )
      loadApplications()
      if (selectedFacilityId) await loadFacilityDetail(selectedFacilityId)
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : isHi
            ? 'आवेदन स्थिति अपडेट नहीं हो सकी'
            : 'Unable to update application status'
      )
    } finally {
      setBusy(false)
    }
  }

  const openTransitionModal = async (target: PartnershipStatus) => {
    if (!selectedFacilityId) return
    setTransitionTarget(target)
    setTransitionReason('')
    setTransitionError(null)
    if (target === 'active_partner') {
      setRevalidatingReadiness(true)
      try {
        const fresh = await fetchAdminFacilityReadiness(selectedFacilityId)
        setReadiness(fresh)
        if (!fresh.ready_for_activation) {
          setTransitionError(
            isHi
              ? `सक्रियण अवरुद्ध: ${fresh.failed_checks.length} तैयारी जाँच अभी भी लंबित हैं।`
              : `Activation blocked: ${fresh.failed_checks.length} readiness check(s) still failing.`
          )
        }
      } catch (err) {
        setTransitionError(
          err instanceof Error
            ? err.message
            : isHi
              ? 'वर्तमान सर्वर तैयारी की पुष्टि नहीं हो सकी'
              : 'Unable to verify current server readiness'
        )
      } finally {
        setRevalidatingReadiness(false)
      }
    }
  }

  const handleConfirmTransition = async () => {
    if (!selectedFacilityId || !transitionTarget || busy) return
    if (transitionTarget === 'active_partner' && (!readiness || !readiness.ready_for_activation)) {
      setTransitionError(
        isHi
          ? 'आवश्यक संचालन तैयारी जाँच पूरी न होने तक साझेदारी सक्रिय नहीं की जा सकती।'
          : 'Cannot activate partnership while required operational readiness checks are failing.'
      )
      return
    }
    setBusy(true)
    setTransitionError(null)
    try {
      const res = await transitionFacilityPartnership(selectedFacilityId, {
        target_status: transitionTarget,
        reason: transitionReason.trim() || undefined,
      })
      notify(
        isHi
          ? `साझेदारी स्थिति बदली: ${formatLabel(res.previous_status)} → ${formatLabel(res.new_status)}।`
          : `Partnership transitioned: ${formatLabel(res.previous_status)} → ${formatLabel(res.new_status)}.`
      )
      setTransitionTarget(null)
      setTransitionReason('')
      loadFacilities()
      loadApplications()
      await loadFacilityDetail(selectedFacilityId)
    } catch (err) {
      setTransitionError(
        err instanceof Error
          ? err.message
          : isHi
            ? 'सर्वर ने स्थिति परिवर्तन अस्वीकार कर दिया'
            : 'Transition rejected by server'
      )
      // Refresh readiness & detail on server rejection (e.g., stale readiness / 409 conflict)
      await loadFacilityDetail(selectedFacilityId)
    } finally {
      setBusy(false)
    }
  }

  const allowedTransitions: PartnershipStatus[] = selectedFacility
    ? ALLOWED_NEXT_PARTNERSHIP_STATUS[selectedFacility.partnership_status as PartnershipStatus] || []
    : []

  const failedCheckItems = readiness?.checks.filter((c) => !c.passed) || []
  const isActivationBlocked =
    transitionTarget === 'active_partner' &&
    (revalidatingReadiness || !readiness || !readiness.ready_for_activation)

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-2xl">
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
            {wc.partnershipsTitle}
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-1">
            {wc.partnershipsSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              loadApplications()
              loadFacilities()
              if (selectedFacilityId) void loadFacilityDetail(selectedFacilityId)
            }}
            className={ctrlBtn}
          >
            {pt('Refresh')}
          </button>
          <button
            id="btn-new-partnership-app"
            type="button"
            onClick={openCreateModal}
            disabled={facilities.length === 0}
            className={ctrlBtnPrimary}
          >
            {CtrlIcon.plus()}
            <span>{isHi ? 'नया आवेदन' : 'New application'}</span>
          </button>
        </div>
      </div>

      {/* Explicit Governance Separation Notice */}
      <div className="px-3.5 py-2.5 rounded-lg bg-[var(--ctrl-info-bg)] border border-[var(--ctrl-info-line)] text-[var(--ctrl-info-ink)] text-[12.5px] flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0">{CtrlIcon.info('w-4 h-4')}</span>
        <span>
          <span className="font-semibold">{isHi ? 'स्वतंत्र नियंत्रण:' : 'Independent controls:'}</span>{' '}
          {isHi
            ? 'प्रतिनिधि सत्यापन, आवेदन अनुमोदन, संचालन तैयारी, निर्देशिका सत्यापन, प्रकाशन और साझेदारी सक्रियण पूरी तरह अलग चरण हैं। सिम्युलेटेड केंद्र कभी वास्तविक भागीदार नहीं बन सकते।'
            : 'Representative verification, application approval, operational readiness, directory verification, publication, and partnership activation are strictly separate. Simulated facilities are excluded and can never become real partners.'}
        </span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left: Application list & real facility selector */}
        <Panel className="xl:col-span-5">
          <div className="px-4 py-3 border-b border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[13.5px] font-semibold">
              {isHi ? 'आवेदन' : 'Applications'}{' '}
              <span className="font-mono-num font-normal text-[var(--qb-text-muted)]">
                ({applications.length})
              </span>
            </h2>
            <select
              aria-label={isHi ? 'स्थिति के अनुसार आवेदन फ़िल्टर करें' : 'Filter applications by status'}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as PartnershipApplicationStatus | '')}
              className={`${ctrlSelect} h-[30px] text-xs`}
            >
              <option value="">{isHi ? 'सभी स्थितियाँ' : 'All statuses'}</option>
              <option value="submitted">{isHi ? 'जमा' : 'Submitted'}</option>
              <option value="in_review">{pt('In review')}</option>
              <option value="approved">{isHi ? 'मंजूर' : 'Approved'}</option>
              <option value="rejected">{pt('Rejected')}</option>
              <option value="withdrawn">{isHi ? 'वापस लिया गया' : 'Withdrawn'}</option>
            </select>
          </div>

          {appsLoading ? (
            <SectionLoading label={pt('Loading partnership applications')} rows={4} />
          ) : appsError ? (
            <SectionError
              title={pt('Unable to load applications')}
              message={appsError}
              onRetry={() => loadApplications()}
            />
          ) : applications.length === 0 ? (
            <SectionEmpty
              title={pt('No partnership applications')}
              description={
                isHi
                  ? 'अभी कोई साझेदारी आवेदन दर्ज नहीं है। प्रशासक-सहायता प्राप्त अनुरोध जोड़ने के लिए "नया आवेदन" चुनें।'
                  : "No partnership applications recorded yet. Use 'New application' to record an admin-assisted onboarding request."
              }
            />
          ) : (
            <ul className="divide-y divide-[var(--qb-border)] max-h-[380px] overflow-y-auto">
              {applications.map((app) => {
                const isSelected = app.location_id === selectedFacilityId
                return (
                  <li key={app.id}>
                    <button
                      type="button"
                      onClick={() => selectFacility(app.location_id)}
                      className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[var(--qb-accent-soft)]/50'
                          : 'hover:bg-[var(--qb-surface-subtle)]/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-[13px] text-[var(--qb-text)] truncate">
                            {app.facility_name}
                          </div>
                          <div className="text-[11.5px] text-[var(--qb-text-muted)] truncate">
                            {app.representative_name} · {app.facility_city}
                          </div>
                        </div>
                        <CtrlBadge
                          tone={
                            app.status === 'approved'
                              ? 'ok'
                              : app.status === 'rejected' || app.status === 'withdrawn'
                                ? 'err'
                                : 'warn'
                          }
                        >
                          {formatLabel(app.status)}
                        </CtrlBadge>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px] text-[var(--qb-text-muted)]">
                        <CtrlBadge
                          tone={
                            app.facility_partnership_status === 'active_partner'
                              ? 'ok'
                              : app.facility_partnership_status === 'suspended'
                                ? 'err'
                                : app.facility_partnership_status === 'onboarding' ||
                                    app.facility_partnership_status === 'partner_requested'
                                  ? 'warn'
                                  : 'neutral'
                          }
                        >
                          {isHi ? 'साझेदारी:' : 'Partnership:'}{' '}
                          {formatLabel(app.facility_partnership_status)}
                        </CtrlBadge>
                        <span>
                          {app.representative_verified
                            ? isHi ? 'प्रतिनिधि सत्यापित' : 'Rep verified'
                            : isHi ? 'प्रतिनिधि असत्यापित' : 'Rep unverified'}
                        </span>
                        <span className="ml-auto font-mono-num">
                          {formatShortDate(app.created_at)}
                        </span>
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}

          {/* Direct selector for non-simulated facilities without applications */}
          <div className="p-4 border-t border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/35 space-y-1.5">
            <label
              htmlFor="partnership-facility-picker"
              className="block text-[11.5px] font-semibold text-[var(--qb-text-secondary)]"
            >
              {isHi ? 'केंद्र की साझेदारी स्थिति देखें' : 'Inspect facility partnership posture'}
            </label>
            <select
              id="partnership-facility-picker"
              disabled={facilitiesLoading}
              value={selectedFacilityId}
              onChange={(e) => selectFacility(e.target.value)}
              className={`${ctrlSelect} w-full h-[36px]`}
            >
              <option value="">
                {isHi ? '-- एक गैर-सिमुलेटेड केंद्र चुनें --' : '-- Select a non-simulated facility --'}
              </option>
              {facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.city}) — {formatLabel(f.partnership_status)}
                </option>
              ))}
            </select>
          </div>
        </Panel>

        {/* Right: Facility partnership detail, readiness & transitions */}
        <div className="xl:col-span-7 space-y-4">
          {!selectedFacility ? (
            <Panel>
              <SectionEmpty
                title={pt('Select a facility')}
                description={
                  isHi
                    ? 'तैयारी जाँच और साझेदारी स्थिति परिवर्तन देखने के लिए बाईं ओर से कोई आवेदन या केंद्र चुनें।'
                    : 'Choose an application or real facility on the left to inspect readiness checks and partnership transitions.'
                }
              />
            </Panel>
          ) : detailLoading ? (
            <Panel>
              <SectionLoading label={pt('Loading partnership detail')} rows={5} />
            </Panel>
          ) : detailError ? (
            <Panel>
              <SectionError
                title={pt('Unable to load partnership detail')}
                message={detailError}
                onRetry={() => void loadFacilityDetail(selectedFacility.id)}
              />
            </Panel>
          ) : (
            <>
              {/* Facility Header & Explicit Lifecycle Controls */}
              <Panel>
                <div className="p-4 border-b border-[var(--qb-border)] flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-[17px] font-semibold text-[var(--qb-text)]">
                        {selectedFacility.name}
                      </h2>
                      <Link
                        to={`/control/directory/facilities/${selectedFacility.id}`}
                        className="text-[11.5px] font-medium text-[var(--qb-accent)] hover:underline"
                      >
                        {isHi ? 'निर्देशिका रिकॉर्ड खोलें →' : 'Open directory record →'}
                      </Link>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <CtrlBadge
                        tone={
                          selectedFacility.partnership_status === 'active_partner'
                            ? 'ok'
                            : selectedFacility.partnership_status === 'suspended'
                              ? 'err'
                              : selectedFacility.partnership_status === 'onboarding' ||
                                  selectedFacility.partnership_status === 'partner_requested'
                                ? 'warn'
                                : 'neutral'
                        }
                      >
                        {isHi ? 'साझेदारी:' : 'Partnership:'}{' '}
                        {formatLabel(selectedFacility.partnership_status)}
                      </CtrlBadge>
                      <CtrlBadge
                        tone={
                          selectedFacility.verification_status === 'verified' ? 'ok' : 'neutral'
                        }
                      >
                        {isHi ? 'निर्देशिका सत्यापन:' : 'Dir. verification:'}{' '}
                        {formatLabel(selectedFacility.verification_status)}
                      </CtrlBadge>
                      <CtrlBadge
                        tone={
                          selectedFacility.publication_status === 'published' ? 'info' : 'neutral'
                        }
                      >
                        {isHi ? 'प्रकाशन:' : 'Publication:'}{' '}
                        {formatLabel(selectedFacility.publication_status)}
                      </CtrlBadge>
                      <CtrlBadge
                        tone={
                          selectedFacility.data_provenance === 'simulated' ? 'warn' : 'neutral'
                        }
                      >
                        {isHi ? 'स्रोत:' : 'Source:'}{' '}
                        {humanizeProvenance(selectedFacility.data_provenance, isHi)}
                      </CtrlBadge>
                    </div>
                  </div>
                </div>

                <div className="p-4 space-y-3">
                  <div className="text-[12px] font-semibold text-[var(--qb-text-secondary)]">
                    {isHi ? 'स्पष्ट जीवन-चक्र परिवर्तन' : 'Explicit lifecycle transitions'}
                  </div>
                  {allowedTransitions.length === 0 ? (
                    <p className="text-[12.5px] text-[var(--qb-text-muted)]">
                      {isHi
                        ? 'वर्तमान स्थिति से कोई सीधा परिवर्तन उपलब्ध नहीं है।'
                        : 'No direct transitions available from current state.'}
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap gap-2">
                        {allowedTransitions.map((target) => {
                          const isDestructive =
                            target === 'suspended' || target === 'unpartnered'
                          const isActivate = target === 'active_partner'
                          const blockedByReadiness =
                            isActivate && (!readiness || !readiness.ready_for_activation)
                          return (
                            <button
                              key={target}
                              id={`btn-transition-${target}`}
                              type="button"
                              disabled={busy || blockedByReadiness}
                              title={
                                blockedByReadiness
                                  ? isHi
                                    ? `सक्रिय करने से पहले ${failedCheckItems.length} लंबित तैयारी जाँच पूरी करें।`
                                    : `Complete ${failedCheckItems.length} failing readiness check(s) before activating.`
                                  : undefined
                              }
                              onClick={() => void openTransitionModal(target)}
                              className={
                                isDestructive
                                  ? ctrlBtnDanger
                                  : isActivate
                                    ? ctrlBtnPrimary
                                    : ctrlBtn
                              }
                            >
                              {transitionActionLabel(
                                target,
                                selectedFacility.partnership_status as PartnershipStatus,
                                isHi
                              )}
                            </button>
                          )
                        })}
                      </div>

                      {allowedTransitions.includes('active_partner') &&
                        failedCheckItems.length > 0 && (
                          <div
                            id="activation-blocked-summary"
                            role="status"
                            className="p-3 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-[12px] space-y-1.5"
                          >
                            <div className="font-semibold">
                              {isHi
                                ? `${failedCheckItems.length} तैयारी जाँच पूर्ण होने तक सक्रियण अक्षम है:`
                                : `Activation disabled until ${failedCheckItems.length} readiness ${failedCheckItems.length === 1 ? 'check passes' : 'checks pass'}:`}
                            </div>
                            <ul className="list-disc pl-5 space-y-1">
                              {failedCheckItems.map((fc) => {
                                const pres = presentReadinessCheck(fc, {
                                  isHi,
                                  facilityId: selectedFacility.id,
                                  isAdmin: true,
                                  canManageFacility: true,
                                })
                                return (
                                  <li key={fc.code}>
                                    <span className="font-medium">{pres.label}</span> — {pres.detail}{' '}
                                    {pres.remediation && (
                                      <Link
                                        to={pres.remediation.to}
                                        className="font-semibold underline underline-offset-2 ml-1"
                                      >
                                        {pres.remediation.label} &rarr;
                                      </Link>
                                    )}
                                  </li>
                                )
                              })}
                            </ul>
                          </div>
                        )}
                    </div>
                  )}
                </div>
              </Panel>

              {/* Operational Readiness Checklist */}
              {readiness && (
                <Panel>
                  <div className="px-4 py-3 border-b border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[13.5px] font-semibold">
                      {isHi ? 'संचालन तैयारी जाँच सूची' : 'Operational readiness checklist'}
                    </h3>
                    <div className="flex items-center gap-1.5">
                      <CtrlBadge tone={readiness.ready_for_activation ? 'ok' : 'warn'}>
                        {readiness.ready_for_activation
                          ? isHi ? 'सक्रियण के लिए तैयार' : 'Ready for activation'
                          : isHi
                            ? `${readiness.failed_checks.length} लंबित जाँच`
                            : `${readiness.failed_checks.length} failing check(s)`}
                      </CtrlBadge>
                      <CtrlBadge tone={readiness.is_live_queue_eligible ? 'ok' : 'neutral'}>
                        {readiness.is_live_queue_eligible
                          ? isHi ? 'सार्वजनिक लाइव कतार पात्र' : 'Public live queues eligible'
                          : isHi ? 'सार्वजनिक लाइव कतार लंबित' : 'Public live queues pending'}
                      </CtrlBadge>
                    </div>
                  </div>
                  <ul className="divide-y divide-[var(--qb-border)]">
                    {readiness.checks.map((c) => {
                      const pres = presentReadinessCheck(c, {
                        isHi,
                        facilityId: selectedFacility.id,
                        isAdmin: true,
                        canManageFacility: true,
                      })
                      return (
                        <li
                          key={c.code}
                          className="px-4 py-2.5 flex items-start justify-between gap-3 text-[12.5px]"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-[var(--qb-text)]">{pres.label}</div>
                            <div className="text-[11.5px] text-[var(--qb-text-muted)] mt-0.5">
                              {pres.detail}
                              {pres.remediation && (
                                <Link
                                  to={pres.remediation.to}
                                  className="ml-2 font-semibold text-[var(--qb-accent)] hover:underline"
                                >
                                  {pres.remediation.label} &rarr;
                                </Link>
                              )}
                            </div>
                          </div>
                          <CtrlBadge tone={c.passed ? 'ok' : 'warn'}>
                            {c.passed ? (isHi ? 'पूर्ण' : 'Pass') : isHi ? 'लंबित' : 'Fail'}
                          </CtrlBadge>
                        </li>
                      )
                    })}
                  </ul>
                  {readiness.public_visibility_checks.length > 0 && (
                    <div className="px-4 py-3 border-t border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]/35 space-y-2">
                      <div className="text-[11.5px] font-semibold text-[var(--qb-text-secondary)]">
                        {isHi
                          ? 'सार्वजनिक लाइव-कतार दृश्यता जाँच'
                          : 'Public citizen live-queue visibility checks'}
                      </div>
                      <ul className="space-y-1.5" data-testid="public-visibility-checks">
                        {readiness.public_visibility_checks.map((vc) => {
                          const pres = presentReadinessCheck(vc, {
                            isHi,
                            facilityId: selectedFacility.id,
                            isAdmin: true,
                            canManageFacility: true,
                          })
                          return (
                            <li
                              key={vc.code}
                              className="flex flex-wrap items-center justify-between gap-2 text-[12px]"
                            >
                              <div className="min-w-0">
                                <span className="font-medium text-[var(--qb-text)]">
                                  {pres.label}
                                </span>
                                <span className="text-[11.5px] text-[var(--qb-text-muted)]">
                                  {' — '}
                                  {pres.detail}
                                </span>
                                {pres.remediation && (
                                  <Link
                                    to={pres.remediation.to}
                                    className="ml-2 text-[11.5px] font-semibold text-[var(--qb-accent)] hover:underline"
                                  >
                                    {pres.remediation.label} &rarr;
                                  </Link>
                                )}
                              </div>
                              <CtrlBadge tone={vc.passed ? 'ok' : 'neutral'}>
                                {vc.passed ? (isHi ? 'पूर्ण' : 'Pass') : isHi ? 'लंबित' : 'Pending'}
                              </CtrlBadge>
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                  )}
                </Panel>
              )}

              {/* Facility Applications History */}
              <Panel>
                <div className="px-4 py-3 border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
                  <h3 className="text-[13.5px] font-semibold">
                    {isHi
                      ? `दर्ज आवेदन (${facApps.length})`
                      : `Recorded applications (${facApps.length})`}
                  </h3>
                  <button type="button" onClick={openCreateModal} className={ctrlBtnSm}>
                    {isHi ? 'आवेदन जोड़ें' : 'Add application'}
                  </button>
                </div>
                {facApps.length === 0 ? (
                  <div className="p-6 text-[12.5px] text-[var(--qb-text-muted)]">
                    {isHi
                      ? 'इस केंद्र के लिए अभी कोई आवेदन दर्ज नहीं है।'
                      : 'No applications recorded for this facility yet.'}
                  </div>
                ) : (
                  <ul className="divide-y divide-[var(--qb-border)]">
                    {facApps.map((app) => {
                      const canAct = app.status !== 'rejected' && app.status !== 'withdrawn'
                      const menuItems: ActionMenuItem[] = []
                      if (app.status === 'submitted') {
                        menuItems.push({
                          id: 'in_review',
                          label: isHi ? 'समीक्षाधीन चिह्नित करें' : 'Mark in review',
                          onSelect: () => {
                            setAppStatusTarget({ app, nextStatus: 'in_review' })
                            setAppStatusNote('')
                          },
                        })
                      }
                      if (canAct) {
                        menuItems.push({
                          id: 'reject',
                          label: isHi ? 'आवेदन अस्वीकार करें' : 'Reject application',
                          destructive: true,
                          onSelect: () => {
                            setAppStatusTarget({ app, nextStatus: 'rejected' })
                            setAppStatusNote('')
                          },
                        })
                        menuItems.push({
                          id: 'withdraw',
                          label: isHi ? 'आवेदन वापस लें' : 'Withdraw application',
                          onSelect: () => {
                            setAppStatusTarget({ app, nextStatus: 'withdrawn' })
                            setAppStatusNote('')
                          },
                        })
                      }

                      return (
                        <li key={app.id} className="p-4 space-y-2.5 text-[12.5px]">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-semibold text-[var(--qb-text)]">
                                {app.official_facility_name}
                              </div>
                              <div className="text-[11.5px] text-[var(--qb-text-muted)]">
                                {isHi ? 'प्रतिनिधि:' : 'Rep:'} {app.representative_name} (
                                {app.work_email})
                                {app.official_contact_phone
                                  ? ` · ${app.official_contact_phone}`
                                  : ''}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <CtrlBadge
                                tone={
                                  app.status === 'approved'
                                    ? 'ok'
                                    : app.status === 'rejected' || app.status === 'withdrawn'
                                      ? 'err'
                                      : 'warn'
                                }
                              >
                                {isHi ? 'आवेदन:' : 'Application:'} {formatLabel(app.status)}
                              </CtrlBadge>
                              <CtrlBadge tone={app.representative_verified ? 'ok' : 'warn'}>
                                {app.representative_verified
                                  ? isHi ? 'प्रतिनिधि सत्यापित' : 'Rep verified'
                                  : isHi ? 'प्रतिनिधि असत्यापित' : 'Rep unverified'}
                              </CtrlBadge>
                            </div>
                          </div>

                          {app.evidence_reference && (
                            <div className="text-[11.5px] text-[var(--qb-text-secondary)]">
                              {isHi ? 'साक्ष्य संदर्भ:' : 'Evidence ref:'}{' '}
                              <span className="font-mono-num">{app.evidence_reference}</span>
                            </div>
                          )}
                          {app.notes && (
                            <div className="text-[11.5px] text-[var(--qb-text-muted)]">
                              {isHi ? 'टिप्पणियाँ:' : 'Notes:'} {app.notes}
                            </div>
                          )}

                          {canAct && (
                            <div className="flex items-center justify-end gap-1.5 pt-1">
                              {!app.representative_verified ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setVerifyTarget(app)
                                    setVerifyEvidence(app.evidence_reference || '')
                                    setVerifyNote('')
                                  }}
                                  className={ctrlBtnSm}
                                >
                                  {isHi ? 'प्रतिनिधि सत्यापित करें' : 'Verify representative'}
                                </button>
                              ) : app.status === 'submitted' || app.status === 'in_review' ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setAppStatusTarget({ app, nextStatus: 'approved' })
                                    setAppStatusNote('')
                                  }}
                                  className={ctrlBtnSm}
                                >
                                  {isHi ? 'आवेदन स्वीकृत करें' : 'Approve application'}
                                </button>
                              ) : null}
                              <ActionMenu
                                ariaLabel={
                                  isHi
                                    ? `${app.official_facility_name} आवेदन के लिए अधिक कार्रवाइयाँ`
                                    : `More actions for ${app.official_facility_name} application`
                                }
                                disabled={busy}
                                items={menuItems}
                              />
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </Panel>

              {/* Human-readable Audit History */}
              <Panel>
                <div className="px-4 py-3 border-b border-[var(--qb-border)]">
                  <h3 className="text-[13.5px] font-semibold">
                    {pt('Partnership audit history')}
                  </h3>
                </div>
                {auditLogs.length === 0 ? (
                  <div className="p-6 text-[12.5px] text-[var(--qb-text-muted)]">
                    {pt('No partnership lifecycle transitions recorded yet for this facility.')}
                  </div>
                ) : (
                  <ul className="divide-y divide-[var(--qb-border)]">
                    {auditLogs.map((log) => (
                      <li key={log.id} className="px-4 py-3 text-[12.5px] space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--qb-text)]">
                            {humanizeAuditAction(log.action, isHi)}
                          </span>
                          <span className="font-mono-num text-[11px] text-[var(--qb-text-muted)]">
                            {formatUtcDateTime(log.created_at)}
                          </span>
                        </div>
                        {log.note && (
                          <div className="text-[12px] text-[var(--qb-text-secondary)]">
                            {isHi ? 'कारण:' : 'Reason:'} {log.note}
                          </div>
                        )}
                        <details className="text-[11px] text-[var(--qb-text-muted)]">
                          <summary className="cursor-pointer hover:text-[var(--qb-text)] select-none">
                            {pt('Technical details')}
                          </summary>
                          <div className="mt-1 p-2 rounded bg-[var(--qb-surface-subtle)]/60 font-mono-num break-all space-y-0.5">
                            <div>
                              {isHi ? 'घटना:' : 'Event:'} {log.action}
                            </div>
                            <div>
                              {isHi ? 'संदर्भ:' : 'Ref:'} {log.id}
                            </div>
                          </div>
                        </details>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </>
          )}
        </div>
      </div>

      {/* Create Application Dialog */}
      <Dialog
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        titleId="create-app-title"
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleCreateApplication(e)} className="bg-[var(--qb-surface)]">
          <div className="px-5 py-3.5 border-b border-[var(--qb-border)]">
            <h3 id="create-app-title" className="text-[15px] font-semibold">
              {isHi
                ? 'नया साझेदारी आवेदन (प्रशासक सहायता प्राप्त)'
                : 'New partnership application (admin-assisted)'}
            </h3>
            <p className="text-[11.5px] text-[var(--qb-text-muted)] mt-0.5">
              {isHi
                ? 'Aadhaar, PAN या संवेदनशील पहचान दस्तावेज़ एकत्र न करें।'
                : 'Do not collect Aadhaar, PAN, or sensitive identity documents.'}
            </p>
          </div>
          <div className="p-5 space-y-3 text-[13px]">
            {createError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-xs"
              >
                {createError}
              </div>
            )}
            <div className="space-y-1">
              <label htmlFor="app-fac-select" className="block text-xs font-semibold">
                {isHi ? 'केंद्र *' : 'Facility *'}
              </label>
              <select
                id="app-fac-select"
                required
                value={newAppFacId}
                onChange={(e) => {
                  const nextId = e.target.value
                  setNewAppFacId(nextId)
                  const f = facilities.find((x) => x.id === nextId)
                  if (f) setNewAppOfficialName(f.name)
                }}
                className={`${ctrlSelect} w-full h-[38px]`}
              >
                {facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.city})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="app-official-name" className="block text-xs font-semibold">
                {isHi ? 'केंद्र का आधिकारिक नाम *' : 'Official facility name *'}
              </label>
              <input
                id="app-official-name"
                type="text"
                required
                value={newAppOfficialName}
                onChange={(e) => setNewAppOfficialName(e.target.value)}
                className={ctrlInput}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="app-rep-name" className="block text-xs font-semibold">
                  {isHi ? 'अधिकृत प्रतिनिधि *' : 'Authorized representative *'}
                </label>
                <input
                  id="app-rep-name"
                  type="text"
                  required
                  value={newAppRepName}
                  onChange={(e) => setNewAppRepName(e.target.value)}
                  className={ctrlInput}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="app-work-email" className="block text-xs font-semibold">
                  {isHi ? 'आधिकारिक कार्य ईमेल *' : 'Official work email *'}
                </label>
                <input
                  id="app-work-email"
                  type="email"
                  required
                  value={newAppEmail}
                  onChange={(e) => setNewAppEmail(e.target.value)}
                  className={ctrlInput}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="app-phone" className="block text-xs font-semibold">
                  {isHi ? 'आधिकारिक फ़ोन (वैकल्पिक)' : 'Official phone (optional)'}
                </label>
                <input
                  id="app-phone"
                  type="text"
                  value={newAppPhone}
                  onChange={(e) => setNewAppPhone(e.target.value)}
                  className={ctrlInput}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="app-evidence" className="block text-xs font-semibold">
                  {isHi ? 'साक्ष्य संदर्भ (वैकल्पिक)' : 'Evidence reference (optional)'}
                </label>
                <input
                  id="app-evidence"
                  type="text"
                  value={newAppEvidence}
                  onChange={(e) => setNewAppEvidence(e.target.value)}
                  placeholder={isHi ? 'संदर्भ ID या पत्र URL' : 'Reference ID or letter URL'}
                  className={ctrlInput}
                />
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="app-notes" className="block text-xs font-semibold">
                {isHi ? 'टिप्पणियाँ (वैकल्पिक)' : 'Notes (optional)'}
              </label>
              <input
                id="app-notes"
                type="text"
                value={newAppNotes}
                onChange={(e) => setNewAppNotes(e.target.value)}
                className={ctrlInput}
              />
            </div>
          </div>
          <div className="px-5 py-3 border-t border-[var(--qb-border)] flex justify-end gap-2">
            <button type="button" onClick={() => setCreateOpen(false)} className={ctrlBtn}>
              {pt('Cancel')}
            </button>
            <button type="submit" disabled={busy} className={ctrlBtnPrimary}>
              {isHi ? 'आवेदन बनाएँ' : 'Create application'}
            </button>
          </div>
        </form>
      </Dialog>

      {/* Representative Verification Dialog */}
      <Dialog
        isOpen={Boolean(verifyTarget)}
        onClose={() => setVerifyTarget(null)}
        titleId="verify-rep-title"
        maxWidthClass="max-w-md"
      >
        {verifyTarget && (
          <form onSubmit={(e) => void handleVerifyRep(e)} className="p-6 space-y-4 bg-[var(--qb-surface)]">
            <h3 id="verify-rep-title" className="text-[15px] font-semibold">
              {isHi ? 'अधिकृत प्रतिनिधि सत्यापित करें' : 'Verify authorized representative'}
            </h3>
            <p className="text-[12.5px] text-[var(--qb-text-muted)]">
              {isHi ? (
                <>
                  प्रमाणित करें कि <strong>{verifyTarget.representative_name}</strong> केंद्र{' '}
                  <strong>{verifyTarget.official_facility_name}</strong> का प्रतिनिधित्व करने के
                  लिए अधिकृत हैं। यह तथ्यात्मक निर्देशिका सूची सत्यापन से अलग है।
                </>
              ) : (
                <>
                  Attest that <strong>{verifyTarget.representative_name}</strong> is authorized to
                  represent <strong>{verifyTarget.official_facility_name}</strong>. This is separate
                  from factual directory listing verification.
                </>
              )}
            </p>
            <div className="space-y-1">
              <label htmlFor="verify-ev" className="block text-xs font-semibold">
                {isHi ? 'साक्ष्य संदर्भ' : 'Evidence reference'}
              </label>
              <input
                id="verify-ev"
                type="text"
                value={verifyEvidence}
                onChange={(e) => setVerifyEvidence(e.target.value)}
                placeholder={
                  isHi
                    ? 'आधिकारिक अनुमति पत्र / डोमेन संदर्भ'
                    : 'Official authorization letter / domain ref'
                }
                className={ctrlInput}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="verify-note" className="block text-xs font-semibold">
                {isHi ? 'सत्यापन टिप्पणी' : 'Verification note'}
              </label>
              <input
                id="verify-note"
                type="text"
                value={verifyNote}
                onChange={(e) => setVerifyNote(e.target.value)}
                className={ctrlInput}
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setVerifyTarget(null)} className={ctrlBtn}>
                {pt('Cancel')}
              </button>
              <button type="submit" disabled={busy} className={ctrlBtnPrimary}>
                {isHi ? 'सत्यापन की पुष्टि करें' : 'Confirm verification'}
              </button>
            </div>
          </form>
        )}
      </Dialog>

      {/* Application Status Confirmation Dialog */}
      <Dialog
        isOpen={Boolean(appStatusTarget)}
        onClose={() => setAppStatusTarget(null)}
        titleId="app-status-confirm-title"
        maxWidthClass="max-w-md"
      >
        {appStatusTarget && (
          <div className="p-6 space-y-4 bg-[var(--qb-surface)]">
            <h3 id="app-status-confirm-title" className="text-[15px] font-semibold">
              {isHi
                ? `आवेदन स्थिति की पुष्टि करें: ${formatLabel(appStatusTarget.nextStatus)}`
                : `Confirm application status: ${formatLabel(appStatusTarget.nextStatus)}`}
            </h3>
            <p className="text-[12.5px] text-[var(--qb-text-muted)]">
              {isHi ? (
                <>
                  <strong>{appStatusTarget.app.official_facility_name}</strong> का आवेदन (
                  {formatLabel(appStatusTarget.app.status)} &rarr;{' '}
                  <strong>{formatLabel(appStatusTarget.nextStatus)}</strong>)।{' '}
                  {appStatusTarget.nextStatus === 'approved' &&
                    'इस आवेदन को स्वीकृत करने से साझेदारी सक्रिय नहीं होती या लाइव कतार चालू नहीं होती।'}
                </>
              ) : (
                <>
                  Application for <strong>{appStatusTarget.app.official_facility_name}</strong> (
                  {formatLabel(appStatusTarget.app.status)} &rarr;{' '}
                  <strong>{formatLabel(appStatusTarget.nextStatus)}</strong>).{' '}
                  {appStatusTarget.nextStatus === 'approved' &&
                    'Approving this application does not activate the partnership or enable live queues.'}
                </>
              )}
            </p>
            <div className="space-y-1">
              <label htmlFor="app-status-note" className="block text-xs font-semibold">
                {isHi ? 'ऑडिट टिप्पणी (वैकल्पिक)' : 'Audit note (optional)'}
              </label>
              <input
                id="app-status-note"
                type="text"
                value={appStatusNote}
                onChange={(e) => setAppStatusNote(e.target.value)}
                placeholder={isHi ? 'इस निर्णय का कारण' : 'Reason for this decision'}
                className={ctrlInput}
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setAppStatusTarget(null)} className={ctrlBtn}>
                {pt('Cancel')}
              </button>
              <button
                id="btn-confirm-app-status"
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmAppStatus()}
                className={appStatusTarget.nextStatus === 'rejected' ? ctrlBtnDanger : ctrlBtnPrimary}
              >
                {isHi
                  ? `${formatLabel(appStatusTarget.nextStatus)} की पुष्टि करें`
                  : `Confirm ${formatLabel(appStatusTarget.nextStatus).toLowerCase()}`}
              </button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Partnership Transition Confirmation Dialog */}
      <Dialog
        isOpen={Boolean(transitionTarget && selectedFacility)}
        onClose={() => setTransitionTarget(null)}
        titleId="transition-confirm-title"
        maxWidthClass="max-w-md"
      >
        {transitionTarget && selectedFacility && (
          <div className="p-6 space-y-4 bg-[var(--qb-surface)]">
            <h3 id="transition-confirm-title" className="text-[15px] font-semibold">
              {transitionActionLabel(
                transitionTarget,
                selectedFacility.partnership_status as PartnershipStatus,
                isHi
              )}
            </h3>
            <p className="text-[12.5px] text-[var(--qb-text-muted)]">
              {isHi ? (
                <>
                  केंद्र: <strong>{selectedFacility.name}</strong> (
                  {formatLabel(selectedFacility.partnership_status)} &rarr;{' '}
                  <strong>{formatLabel(transitionTarget)}</strong>)। सभी परिवर्तन ऑडिट किए जाते हैं
                  और सर्वर पर लागू होते हैं।
                </>
              ) : (
                <>
                  Facility: <strong>{selectedFacility.name}</strong> (
                  {formatLabel(selectedFacility.partnership_status)} &rarr;{' '}
                  <strong>{formatLabel(transitionTarget)}</strong>). All transitions are audited and
                  enforced server-side.
                </>
              )}
            </p>
            {revalidatingReadiness && (
              <div className="p-3 rounded-lg bg-[var(--ctrl-info-bg)] border border-[var(--ctrl-info-line)] text-[var(--ctrl-info-ink)] text-xs">
                {isHi
                  ? 'सर्वर के साथ संचालन तैयारी की पुनः जाँच हो रही है…'
                  : 'Revalidating operational readiness with server…'}
              </div>
            )}
            {transitionError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-xs"
              >
                {transitionError}
              </div>
            )}
            <div className="space-y-1">
              <label htmlFor="transition-reason" className="block text-xs font-semibold">
                {isHi ? 'कारण / ऑडिट टिप्पणी' : 'Reason / audit note'}
              </label>
              <input
                id="transition-reason"
                type="text"
                value={transitionReason}
                onChange={(e) => setTransitionReason(e.target.value)}
                placeholder={
                  isHi ? 'इस स्थिति परिवर्तन का कारण' : 'Reason for this lifecycle transition'
                }
                className={ctrlInput}
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setTransitionTarget(null)}
                className={ctrlBtn}
              >
                {pt('Cancel')}
              </button>
              <button
                id="btn-confirm-partnership-transition"
                type="button"
                disabled={busy || isActivationBlocked}
                onClick={() => void handleConfirmTransition()}
                className={
                  transitionTarget === 'suspended' || transitionTarget === 'unpartnered'
                    ? ctrlBtnDanger
                    : ctrlBtnPrimary
                }
              >
                {isHi ? 'परिवर्तन की पुष्टि करें' : 'Confirm transition'}
              </button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  )
}

export default ControlPartnershipsPage
