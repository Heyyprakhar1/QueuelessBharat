import type React from 'react'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import {
  createCounter,
  createCounterAssignment,
  fetchFacilityCounters,
  fetchFacilityMemberships,
  fetchFacilityServices,
  handoffQueueSession,
  releaseCounterAssignment,
  updateCounter,
  updateCounterStatus,
} from '../api/operations'
import {
  CounterStateBadge,
  PartnerBadge,
  PartnerIcon,
  PartnerPanel,
  partnerBtn,
  partnerBtnDanger,
  partnerBtnPrimary,
  partnerBtnSm,
  partnerInput,
  partnerSelect,
  QueueStateBadge,
} from '../components/partner/PartnerPrimitives'
import { Dialog } from '../components/ui'
import { ActionMenu, type ActionMenuItem } from '../components/ui/ActionMenu'
import { usePartner } from '../context/PartnerContext'
import type {
  CounterStatus,
  FacilityCounterSummaryItem,
  FacilityMembershipItem,
  FacilityServiceSummaryItem,
} from '../types/operations'

export const PartnerCountersPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].partner.pages
  const {
    selectedFacilityId,
    canManageFacility,
    isUnassigned,
    refreshSummary,
    operatorReadRetryUntil,
    operatorReadRetrySeconds,
    operatorReadVersion,
    reportOperatorReadRateLimit,
  } = usePartner()

  const [counters, setCounters] = useState<FacilityCounterSummaryItem[]>([])
  const [services, setServices] = useState<FacilityServiceSummaryItem[]>([])
  const [memberships, setMemberships] = useState<FacilityMembershipItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [errorKind, setErrorKind] = useState<
    'none' | 'rate_limited' | 'unavailable' | 'auth' | 'network'
  >('none')
  const [notice, setNotice] = useState<{ msg: string; isError: boolean } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const loadSeqRef = useRef(0)
  const inFlightFacilityRef = useRef<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const activeFacilityRef = useRef(selectedFacilityId)
  const hasLoadedRef = useRef(false)
  const needsRateLimitRecoveryRef = useRef(false)
  const retryUntilRef = useRef<number | null>(operatorReadRetryUntil)
  const handledRecoveryVersionRef = useRef(operatorReadVersion)

  useEffect(() => {
    retryUntilRef.current = operatorReadRetryUntil
  }, [operatorReadRetryUntil])

  useEffect(() => {
    activeFacilityRef.current = selectedFacilityId
  }, [selectedFacilityId])

  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newServiceId, setNewServiceId] = useState('')

  const [editTarget, setEditTarget] = useState<FacilityCounterSummaryItem | null>(null)
  const [editName, setEditName] = useState('')
  const [editServiceId, setEditServiceId] = useState('')

  const [assignTarget, setAssignTarget] = useState<FacilityCounterSummaryItem | null>(null)
  const [selectedMembershipId, setSelectedMembershipId] = useState('')

  const [handoffTarget, setHandoffTarget] = useState<FacilityCounterSummaryItem | null>(null)
  const [handoffDestId, setHandoffDestId] = useState('')
  const [handoffReason, setHandoffReason] = useState('')

  const loadAll = useCallback(async () => {
    if (!selectedFacilityId) {
      abortRef.current?.abort()
      abortRef.current = null
      inFlightFacilityRef.current = null
      hasLoadedRef.current = false
      needsRateLimitRecoveryRef.current = false
      setCounters([])
      setServices([])
      setMemberships([])
      setError(null)
      setErrorKind('none')
      setLoading(false)
      return
    }
    if (retryUntilRef.current && Date.now() < retryUntilRef.current) {
      needsRateLimitRecoveryRef.current = true
      setErrorKind('rate_limited')
      setError(
        isHi
          ? 'अनुरोध सीमा पार हो गई है। कूलडाउन समाप्त होने की प्रतीक्षा है।'
          : 'Rate limit reached. Waiting for cooldown to finish.'
      )
      setLoading(false)
      return
    }
    if (inFlightFacilityRef.current === selectedFacilityId) {
      return
    }
    if (inFlightFacilityRef.current !== null) {
      abortRef.current?.abort()
    }
    const controller = new AbortController()
    abortRef.current = controller
    inFlightFacilityRef.current = selectedFacilityId
    const seq = ++loadSeqRef.current
    if (!hasLoadedRef.current) setLoading(true)
    setError(null)
    setErrorKind('none')
    try {
      const [ctrList, svcList] = await Promise.all([
        fetchFacilityCounters(selectedFacilityId, controller.signal),
        fetchFacilityServices(selectedFacilityId, controller.signal),
      ])
      if (seq !== loadSeqRef.current || activeFacilityRef.current !== selectedFacilityId) return
      setCounters(ctrList)
      setServices(svcList)
      hasLoadedRef.current = true
      needsRateLimitRecoveryRef.current = false
      setError(null)
      setErrorKind('none')
      setNotice((prev) => (prev?.isError ? null : prev))
      if (canManageFacility) {
        try {
          const mResp = await fetchFacilityMemberships(selectedFacilityId, false, controller.signal)
          if (seq !== loadSeqRef.current || activeFacilityRef.current !== selectedFacilityId) return
          setMemberships(mResp.items)
        } catch (memberErr) {
          if (memberErr instanceof DOMException && memberErr.name === 'AbortError') return
          if (memberErr instanceof ApiError && memberErr.status === 429) {
            reportOperatorReadRateLimit(memberErr.retryAfterSeconds)
            needsRateLimitRecoveryRef.current = true
            setErrorKind('rate_limited')
            setError(
              isHi
                ? 'स्टाफ़ सूची लोड करते समय अनुरोध सीमा पार हो गई।'
                : 'Rate limit reached while loading staff roster.'
            )
          }
          setMemberships([])
        }
      } else {
        setMemberships([])
      }
      setNewServiceId((prev) => prev || svcList[0]?.id || '')
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError') ||
        seq !== loadSeqRef.current ||
        activeFacilityRef.current !== selectedFacilityId
      ) {
        return
      }
      if (err instanceof ApiError) {
        if (err.status === 429) {
          needsRateLimitRecoveryRef.current = true
          reportOperatorReadRateLimit(err.retryAfterSeconds)
          setErrorKind('rate_limited')
          setError(
            isHi
              ? 'अनुरोध सीमा पार हो गई है। कूलडाउन समाप्त होने की प्रतीक्षा है।'
              : 'Rate limit reached. Waiting for cooldown to finish.'
          )
        } else if (err.status === 503) {
          setErrorKind('unavailable')
          setError(
            isHi
              ? 'काउंटर सेवा अस्थायी रूप से अनुपलब्ध है। कृपया थोड़ी देर में पुनः प्रयास करें।'
              : 'Counter service is temporarily unavailable. Please retry shortly.'
          )
        } else if (err.status === 401 || err.status === 403) {
          setErrorKind('auth')
          setError(err.message)
        } else {
          setErrorKind('network')
          setError(
            err.message || (isHi ? 'काउंटर लोड नहीं हो सके' : 'Unable to load counters')
          )
        }
      } else {
        setErrorKind('network')
        setError(
          err instanceof Error
            ? err.message
            : isHi
              ? 'काउंटर लोड नहीं हो सके'
              : 'Unable to load counters'
        )
      }
    } finally {
      if (seq === loadSeqRef.current) {
        inFlightFacilityRef.current = null
        abortRef.current = null
        setLoading(false)
      }
    }
  }, [selectedFacilityId, canManageFacility, reportOperatorReadRateLimit, isHi])

  useEffect(() => {
    document.title = isHi
      ? 'काउंटर — पार्टनर पोर्टल — QueuelessBharat'
      : 'Counters — Partner Portal — QueuelessBharat'
  }, [isHi])

  useEffect(() => {
    hasLoadedRef.current = false
    needsRateLimitRecoveryRef.current = false
    setCounters([])
    setServices([])
    setMemberships([])
    setError(null)
    setErrorKind('none')
    void loadAll()
    return () => {
      loadSeqRef.current += 1
      abortRef.current?.abort()
      abortRef.current = null
      inFlightFacilityRef.current = null
    }
  }, [loadAll])

  // Automatically perform one controlled recovery attempt when shared operator_read cooldown expires.
  useEffect(() => {
    if (operatorReadVersion === handledRecoveryVersionRef.current) return
    handledRecoveryVersionRef.current = operatorReadVersion
    if (
      needsRateLimitRecoveryRef.current &&
      selectedFacilityId &&
      !operatorReadRetryUntil &&
      !document.hidden
    ) {
      needsRateLimitRecoveryRef.current = false
      void loadAll()
    }
  }, [operatorReadVersion, operatorReadRetryUntil, selectedFacilityId, loadAll])

  const handleStatusChange = async (
    counter: FacilityCounterSummaryItem,
    nextStatus: CounterStatus
  ) => {
    setBusyId(counter.id)
    setNotice(null)
    try {
      await updateCounterStatus(counter.id, { status: nextStatus })
      setNotice({ msg: `Counter "${counter.name}" moved to ${nextStatus}.`, isError: false })
      await Promise.all([loadAll(), refreshSummary()])
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Unable to update counter status',
        isError: true,
      })
    } finally {
      setBusyId(null)
    }
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newName.trim() || !newServiceId) return
    setBusyId('create')
    setNotice(null)
    try {
      const created = await createCounter({
        service_id: newServiceId,
        name: newName.trim(),
        status: 'active',
      })
      setCreateOpen(false)
      setNewName('')
      setNotice({ msg: `Created counter "${created.name}".`, isError: false })
      await Promise.all([loadAll(), refreshSummary()])
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Unable to create counter',
        isError: true,
      })
    } finally {
      setBusyId(null)
    }
  }

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editTarget || !editName.trim()) return
    setBusyId(editTarget.id)
    setNotice(null)
    try {
      await updateCounter(editTarget.id, {
        name: editName.trim(),
        service_id: editServiceId !== editTarget.service_id ? editServiceId : undefined,
      })
      setEditTarget(null)
      setNotice({ msg: `Updated counter "${editName.trim()}".`, isError: false })
      await Promise.all([loadAll(), refreshSummary()])
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Unable to update counter',
        isError: true,
      })
    } finally {
      setBusyId(null)
    }
  }

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!assignTarget || !selectedMembershipId || !selectedFacilityId) return
    setBusyId(assignTarget.id)
    setNotice(null)
    try {
      await createCounterAssignment(selectedFacilityId, {
        counter_id: assignTarget.id,
        facility_membership_id: selectedMembershipId,
      })
      setAssignTarget(null)
      setSelectedMembershipId('')
      setNotice({ msg: `Assigned operator to "${assignTarget.name}".`, isError: false })
      await Promise.all([loadAll(), refreshSummary()])
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Unable to assign operator',
        isError: true,
      })
    } finally {
      setBusyId(null)
    }
  }

  const handleRelease = async (counter: FacilityCounterSummaryItem) => {
    if (!counter.assigned_operator || !selectedFacilityId) return
    setBusyId(counter.id)
    setNotice(null)
    try {
      await releaseCounterAssignment(selectedFacilityId, counter.assigned_operator.assignment_id)
      setNotice({ msg: `Released assignment from "${counter.name}".`, isError: false })
      await Promise.all([loadAll(), refreshSummary()])
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Unable to release assignment',
        isError: true,
      })
    } finally {
      setBusyId(null)
    }
  }

  const handleHandoff = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!handoffTarget?.active_session || !handoffDestId) return
    setBusyId(handoffTarget.id)
    setNotice(null)
    const key =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `handoff-${crypto.randomUUID()}`
        : `handoff-${Date.now()}`
    try {
      await handoffQueueSession(handoffTarget.active_session.id, {
        destination_counter_id: handoffDestId,
        reason: handoffReason.trim() || 'Counter handoff from counter management',
        idempotency_key: key,
      })
      setHandoffTarget(null)
      setHandoffDestId('')
      setHandoffReason('')
      setNotice({
        msg: `Handed off token ${handoffTarget.active_session.token_code} successfully.`,
        isError: false,
      })
      await Promise.all([loadAll(), refreshSummary()])
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Unable to hand off active session',
        isError: true,
      })
    } finally {
      setBusyId(null)
    }
  }

  if (isUnassigned) {
    return (
      <div
        role="status"
        className="p-5 rounded-[10px] border border-[var(--qb-warn-line)] bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)]"
      >
        {isHi
          ? 'आपके खाते को कोई सेवा डेस्क असाइन नहीं है।'
          : 'No service desk is assigned to your account.'}
      </div>
    )
  }

  const eligibleMembersForCounter = (ctr: FacilityCounterSummaryItem) =>
    memberships.filter(
      (m) =>
        m.is_active &&
        (m.facility_role === 'FACILITY_MANAGER' || m.assigned_service_id === ctr.service_id)
    )

  const memberCurrentCounter = (membershipId: string) =>
    counters.find((c) => c.assigned_operator?.membership_id === membershipId) || null

  const destCountersFor = (ctr: FacilityCounterSummaryItem) =>
    counters.filter(
      (c) =>
        c.id !== ctr.id &&
        c.service_id === ctr.service_id &&
        c.status === 'active' &&
        !c.active_session
    )

  const staffedActiveCount = counters.filter(
    (c) => c.status === 'active' && Boolean(c.assigned_operator)
  ).length
  const activeCount = counters.filter((c) => c.status === 'active').length
  const unstaffedActiveCount = activeCount - staffedActiveCount

  const buildRowActions = (c: FacilityCounterSummaryItem) => {
    const isOccupied = Boolean(c.active_session)
    const isStaffed = Boolean(c.assigned_operator)
    const occupiedReason = isHi
      ? 'पहले सक्रिय टोकन को पूर्ण, रद्द या हैंड ऑफ़ करें।'
      : 'Complete, cancel, or hand off active token first.'

    let primaryLabel: string
    let primaryAction: () => void
    let primaryKind: 'assign' | 'handoff' | 'pause' | 'resume'

    if (isOccupied) {
      primaryKind = 'handoff'
      primaryLabel = pt('Hand off')
      primaryAction = () => {
        setHandoffTarget(c)
        setHandoffDestId('')
        setHandoffReason('')
      }
    } else if (c.status === 'paused' || c.status === 'maintenance' || c.status === 'inactive') {
      primaryKind = 'resume'
      primaryLabel = isHi ? 'फिर से शुरू करें' : 'Resume'
      primaryAction = () => void handleStatusChange(c, 'active')
    } else if (!isStaffed) {
      primaryKind = 'assign'
      primaryLabel = isHi ? 'ऑपरेटर असाइन करें' : 'Assign operator'
      primaryAction = () => {
        setAssignTarget(c)
        setSelectedMembershipId('')
      }
    } else {
      primaryKind = 'pause'
      primaryLabel = isHi ? 'रोकें' : 'Pause'
      primaryAction = () => void handleStatusChange(c, 'paused')
    }

    const menuItems: ActionMenuItem[] = []

    if (primaryKind !== 'assign' && !isStaffed) {
      menuItems.push({
        id: 'assign',
        label: isHi ? 'ऑपरेटर असाइन करें' : 'Assign operator',
        onSelect: () => {
          setAssignTarget(c)
          setSelectedMembershipId('')
        },
      })
    }
    if (isStaffed) {
      menuItems.push({
        id: 'release',
        label: isHi ? 'ऑपरेटर मुक्त करें' : 'Release operator',
        description: c.assigned_operator
          ? isHi
            ? `वर्तमान में: ${c.assigned_operator.user_full_name}`
            : `Currently: ${c.assigned_operator.user_full_name}`
          : undefined,
        disabled: isOccupied,
        disabledReason: isOccupied ? occupiedReason : undefined,
        destructive: !isOccupied,
        onSelect: () => void handleRelease(c),
      })
    }
    if (primaryKind !== 'pause' && c.status === 'active') {
      menuItems.push({
        id: 'pause',
        label: isHi ? 'काउंटर रोकें' : 'Pause counter',
        description: isHi
          ? 'नई कॉल रुकती हैं; मौजूदा सत्र पूरा हो सकता है।'
          : 'Stops new calls; existing session can finish.',
        onSelect: () => void handleStatusChange(c, 'paused'),
      })
    }
    menuItems.push({
      id: 'edit',
      label: isHi ? 'काउंटर संपादित करें' : 'Edit counter',
      description: isHi
        ? 'नाम बदलें या इसी केंद्र की दूसरी सेवा में ले जाएँ।'
        : 'Rename or move to same-facility service.',
      onSelect: () => {
        setEditTarget(c)
        setEditName(c.name)
        setEditServiceId(c.service_id)
      },
    })
    if (c.status !== 'maintenance') {
      menuItems.push({
        id: 'maintenance',
        label: isHi ? 'रखरखाव में भेजें' : 'Move to maintenance',
        disabled: isOccupied,
        disabledReason: isOccupied ? occupiedReason : undefined,
        onSelect: () => void handleStatusChange(c, 'maintenance'),
      })
    }
    if (c.status !== 'inactive') {
      menuItems.push({
        id: 'deactivate',
        label: isHi ? 'काउंटर निष्क्रिय करें' : 'Deactivate counter',
        disabled: isOccupied,
        disabledReason: isOccupied ? occupiedReason : undefined,
        destructive: !isOccupied,
        onSelect: () => void handleStatusChange(c, 'inactive'),
      })
    }

    return { primaryLabel, primaryAction, menuItems }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
            {wc.countersTitle}
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-1">
            {canManageFacility ? wc.countersSubtitle : wc.countersSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(operatorReadRetrySeconds)}
            onClick={() => void loadAll()}
            className={partnerBtn}
          >
            {PartnerIcon.refresh('w-3.5 h-3.5')}
            <span>
              {operatorReadRetrySeconds
                ? isHi
                  ? `पुनः प्रयास (${operatorReadRetrySeconds} से.)`
                  : `Retry (${operatorReadRetrySeconds}s)`
                : pt('Refresh')}
            </span>
          </button>
          {canManageFacility && services.length > 0 && (
            <button
              id="btn-create-counter"
              type="button"
              onClick={() => {
                setNewName('')
                setNewServiceId(services[0]?.id || '')
                setCreateOpen(true)
              }}
              className={partnerBtnPrimary}
            >
              {PartnerIcon.plus('w-3.5 h-3.5')}
              <span>{pt('Add counter')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Staffed capacity strip */}
      {!loading && !error && counters.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <PartnerBadge tone="neutral">{isHi ? `कुल: ${counters.length}` : `Total: ${counters.length}`}</PartnerBadge>
          <PartnerBadge tone={activeCount > 0 ? 'ok' : 'warn'} dot>
            {isHi ? `सक्रिय: ${activeCount}` : `Active: ${activeCount}`}
          </PartnerBadge>
          <PartnerBadge tone={staffedActiveCount > 0 ? 'ok' : 'warn'} dot>
            {isHi ? `स्टाफ़युक्त सक्रिय: ${staffedActiveCount}` : `Staffed active: ${staffedActiveCount}`}
          </PartnerBadge>
          {unstaffedActiveCount > 0 && (
            <PartnerBadge tone="warn">
              {isHi ? `${unstaffedActiveCount} सक्रिय बिना स्टाफ़` : `${unstaffedActiveCount} active unstaffed`}
            </PartnerBadge>
          )}
        </div>
      )}

      {notice && (
        <div
          role={notice.isError ? 'alert' : 'status'}
          className={`px-3.5 py-2.5 rounded-lg border text-[13px] ${
            notice.isError
              ? 'bg-[var(--qb-err-bg)] border-[var(--qb-err-line)] text-[var(--qb-err-ink)]'
              : 'bg-[var(--qb-ok-bg)] border-[var(--qb-ok-line)] text-[var(--qb-ok-ink)]'
          }`}
        >
          {notice.msg}
        </div>
      )}

      {error && counters.length > 0 && (
        <div
          role="alert"
          className={`px-3.5 py-2.5 rounded-lg border text-[13px] flex flex-wrap items-center justify-between gap-2 ${
            errorKind === 'rate_limited' || errorKind === 'unavailable'
              ? 'bg-[var(--qb-warn-bg)] border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)]'
              : 'bg-[var(--qb-err-bg)] border-[var(--qb-err-line)] text-[var(--qb-err-ink)]'
          }`}
        >
          <span>
            {errorKind === 'rate_limited'
              ? isHi
                ? `अनुरोध सीमा पार हो गई है।${operatorReadRetrySeconds ? ` ${operatorReadRetrySeconds} सेकंड में पुनः प्रयास करें।` : ' कूलडाउन समाप्त होने पर स्वतः पुनः लोड होगा।'}`
                : `Rate limit reached.${operatorReadRetrySeconds ? ` Retrying automatically in ${operatorReadRetrySeconds}s.` : ' Waiting for cooldown to expire.'}`
              : error}
          </span>
          <button
            type="button"
            disabled={Boolean(operatorReadRetrySeconds)}
            onClick={() => void loadAll()}
            className={partnerBtnSm}
          >
            {operatorReadRetrySeconds
              ? isHi
                ? `${operatorReadRetrySeconds} से.`
                : `${operatorReadRetrySeconds}s`
              : pt('Retry')}
          </button>
        </div>
      )}

      <PartnerPanel>
        {loading && counters.length === 0 ? (
          <div className="p-8 text-center text-[13px] text-[var(--qb-text-muted)]">
            {pt('Loading counters…')}
          </div>
        ) : error && counters.length === 0 ? (
          <div
            role="alert"
            className={`p-5 flex flex-wrap items-center justify-between gap-2 text-[13px] ${
              errorKind === 'rate_limited' || errorKind === 'unavailable'
                ? 'text-[var(--qb-warn-ink)]'
                : 'text-[var(--qb-err-ink)]'
            }`}
          >
            <span>
              {errorKind === 'rate_limited'
                ? isHi
                  ? `अनुरोध सीमा पार हो गई है।${operatorReadRetrySeconds ? ` ${operatorReadRetrySeconds} सेकंड में पुनः प्रयास करें।` : ' कूलडाउन समाप्त होने पर स्वतः पुनः लोड होगा।'}`
                  : `Rate limit reached.${operatorReadRetrySeconds ? ` Retrying automatically in ${operatorReadRetrySeconds}s.` : ' Waiting for cooldown to expire.'}`
                : error}
            </span>
            <button
              type="button"
              disabled={Boolean(operatorReadRetrySeconds)}
              onClick={() => void loadAll()}
              className={partnerBtn}
            >
              {operatorReadRetrySeconds
                ? isHi
                  ? `${operatorReadRetrySeconds} से.`
                  : `${operatorReadRetrySeconds}s`
                : pt('Retry')}
            </button>
          </div>
        ) : counters.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <p className="text-[14px] font-semibold text-[var(--qb-text)]">{pt('No counters configured')}</p>
            <p className="text-[12.5px] text-[var(--qb-text-muted)]">
              {canManageFacility
                ? isHi ? 'कतार संचालन शुरू करने के लिए एक सेवा काउंटर जोड़ें।' : 'Add a service counter to begin queue operations.'
                : isHi ? 'आपकी निर्धारित सेवा के लिए अभी कोई काउंटर कॉन्फ़िगर नहीं है।' : 'No counters are currently configured for your assigned service.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] border-collapse">
              <thead>
                <tr className="bg-[var(--qb-surface-subtle)]/55 border-b border-[var(--qb-border)] text-left text-[11.5px] font-semibold text-[var(--qb-text-muted)]">
                  <th className="px-4 py-2.5">{pt('Counter')}</th>
                  <th className="px-4 py-2.5">{pt('Service')}</th>
                  <th className="px-4 py-2.5">{pt('Assigned operator')}</th>
                  <th className="px-4 py-2.5">{pt('Current token')}</th>
                  <th className="px-4 py-2.5">{pt('Status')}</th>
                  {canManageFacility && <th className="px-4 py-2.5 text-right">{pt('Actions')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--qb-border)]">
                {counters.map((c) => {
                  const isBusy = busyId === c.id
                  const isUnstaffedActive = c.status === 'active' && !c.assigned_operator
                  const rowActions = canManageFacility ? buildRowActions(c) : null
                  return (
                    <tr key={c.id} className="hover:bg-[var(--qb-surface-subtle)]/30">
                      <td className="px-4 py-3 font-semibold text-[var(--qb-text)] whitespace-nowrap">
                        {c.name}
                      </td>
                      <td className="px-4 py-3 text-[var(--qb-text-secondary)]">
                        {c.service_name}
                      </td>
                      <td className="px-4 py-3 text-[var(--qb-text-secondary)] whitespace-nowrap">
                        {c.assigned_operator ? (
                          <span className="font-medium text-[var(--qb-text)]">
                            {c.assigned_operator.user_full_name}
                          </span>
                        ) : (
                          <span className="text-[var(--qb-text-muted)]">{pt('Unassigned')}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {c.active_session ? (
                          <div className="inline-flex items-center gap-1.5">
                            <span className="font-mono-num font-bold text-[var(--qb-accent)]">
                              {c.active_session.token_code}
                            </span>
                            <QueueStateBadge status={c.active_session.status} />
                          </div>
                        ) : (
                          <span className="text-[12px] text-[var(--qb-text-muted)]">{pt('Idle')}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <CounterStateBadge status={c.status} />
                          {isUnstaffedActive && (
                            <PartnerBadge tone="warn">{pt('Unstaffed')}</PartnerBadge>
                          )}
                        </div>
                      </td>
                      {rowActions && (
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={rowActions.primaryAction}
                              className={partnerBtnSm}
                            >
                              {rowActions.primaryLabel}
                            </button>
                            <ActionMenu
                              ariaLabel={
                                isHi
                                  ? `${c.name} के लिए अधिक कार्रवाइयाँ`
                                  : `More actions for ${c.name}`
                              }
                              testId={`counter-menu-${c.name.toLowerCase().replace(/\s+/g, '-')}`}
                              disabled={isBusy}
                              items={rowActions.menuItems}
                            />
                          </div>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </PartnerPanel>

      {/* Create Counter Modal */}
      <Dialog
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        titleId="create-counter-title"
        maxWidthClass="max-w-md"
      >
        <form onSubmit={(e) => void handleCreate(e)} className="p-6 space-y-4 bg-[var(--qb-surface)]">
          <h3 id="create-counter-title" className="text-[15px] font-semibold">
            {pt('Add service counter')}
          </h3>
          <div className="space-y-1">
            <label htmlFor="new-counter-name" className="block text-xs font-semibold">
              {pt('Counter name *')}
            </label>
            <input
              id="new-counter-name"
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={pt('e.g. Counter 3')}
              className={partnerInput}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="new-counter-service" className="block text-xs font-semibold">
              {pt('Assigned service *')}
            </label>
            <select
              id="new-counter-service"
              value={newServiceId}
              onChange={(e) => setNewServiceId(e.target.value)}
              className={`${partnerSelect} w-full h-[38px]`}
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => setCreateOpen(false)} className={partnerBtn}>
              {pt('Cancel')}
            </button>
            <button type="submit" disabled={busyId === 'create'} className={partnerBtnPrimary}>
              {pt('Create counter')}
            </button>
          </div>
        </form>
      </Dialog>

      {/* Edit Counter Modal */}
      <Dialog
        isOpen={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        titleId="edit-counter-title"
        maxWidthClass="max-w-md"
      >
        {editTarget && (
          <form onSubmit={(e) => void handleSaveEdit(e)} className="p-6 space-y-4 bg-[var(--qb-surface)]">
            <h3 id="edit-counter-title" className="text-[15px] font-semibold">
              {isHi
                ? `काउंटर संपादित करें — ${editTarget.name}`
                : `Edit counter — ${editTarget.name}`}
            </h3>
            <div className="space-y-1">
              <label htmlFor="edit-counter-name" className="block text-xs font-semibold">
                {isHi ? 'काउंटर का नाम *' : 'Counter name *'}
              </label>
              <input
                id="edit-counter-name"
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className={partnerInput}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="edit-counter-service" className="block text-xs font-semibold">
                {isHi ? 'इसी केंद्र की सेवा' : 'Same-facility service'}
              </label>
              <select
                id="edit-counter-service"
                value={editServiceId}
                onChange={(e) => setEditServiceId(e.target.value)}
                className={`${partnerSelect} w-full h-[38px]`}
              >
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-[var(--qb-text-muted)]">
                {isHi
                  ? 'काउंटर को स्थानांतरित करने के लिए कोई सक्रिय सत्र या सक्रिय ऑपरेटर असाइनमेंट नहीं होना चाहिए।'
                  : 'Moving a counter requires no active session and no active operator assignment.'}
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setEditTarget(null)} className={partnerBtn}>
                {pt('Cancel')}
              </button>
              <button type="submit" disabled={busyId === editTarget.id} className={partnerBtnPrimary}>
                {pt('Save changes')}
              </button>
            </div>
          </form>
        )}
      </Dialog>

      {/* Assign Operator Modal */}
      <Dialog
        isOpen={Boolean(assignTarget)}
        onClose={() => setAssignTarget(null)}
        titleId="assign-counter-title"
        maxWidthClass="max-w-md"
      >
        {assignTarget && (
          <form onSubmit={(e) => void handleAssign(e)} className="p-6 space-y-4 bg-[var(--qb-surface)]">
            <h3 id="assign-counter-title" className="text-[15px] font-semibold">
              {isHi
                ? `ऑपरेटर असाइन करें — ${assignTarget.name}`
                : `Assign operator — ${assignTarget.name}`}
            </h3>
            {eligibleMembersForCounter(assignTarget).length === 0 ? (
              <p className="text-[12.5px] text-[var(--qb-warn-ink)] p-3 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)]">
                {isHi
                  ? 'इस काउंटर की सेवा से कोई सक्रिय स्टाफ़ सदस्यता मेल नहीं खाती। पहले स्टाफ़ अनुभाग में सदस्यता जोड़ें या अपडेट करें।'
                  : "No active staff memberships match this counter's service. Add or update a membership under Staff first."}
              </p>
            ) : (
              <div className="space-y-1">
                <label htmlFor="assign-member-select" className="block text-xs font-semibold">
                  {isHi ? 'स्टाफ़ सदस्य *' : 'Staff member *'}
                </label>
                <select
                  id="assign-member-select"
                  value={selectedMembershipId}
                  onChange={(e) => setSelectedMembershipId(e.target.value)}
                  className={`${partnerSelect} w-full h-[38px]`}
                >
                  <option value="">
                    {isHi ? '-- स्टाफ़ सदस्य चुनें --' : '-- Select staff member --'}
                  </option>
                  {eligibleMembersForCounter(assignTarget).map((m) => {
                    const currentCtr = memberCurrentCounter(m.id)
                    const alreadyElsewhere = Boolean(currentCtr && currentCtr.id !== assignTarget.id)
                    const roleText =
                      m.facility_role === 'FACILITY_MANAGER'
                        ? isHi ? 'प्रबंधक' : 'Manager'
                        : isHi ? 'ऑपरेटर' : 'Operator'
                    const statusText = alreadyElsewhere
                      ? isHi
                        ? ` — ${currentCtr?.name} पर असाइन`
                        : ` — Assigned to ${currentCtr?.name}`
                      : isHi
                        ? ' — उपलब्ध'
                        : ' — Available'
                    return (
                      <option key={m.id} value={m.id} disabled={alreadyElsewhere}>
                        {m.user_full_name} ({roleText})
                        {statusText}
                      </option>
                    )
                  })}
                </select>
                <p className="text-[11px] text-[var(--qb-text-muted)]">
                  {isHi
                    ? 'अन्य काउंटर पर असाइन स्टाफ़ को अनजाने विस्थापन से बचाने के लिए पहले मुक्त करना आवश्यक है।'
                    : 'Staff already assigned to another counter must be released first to avoid silent displacement.'}
                </p>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setAssignTarget(null)} className={partnerBtn}>
                {pt('Cancel')}
              </button>
              <button
                type="submit"
                disabled={!selectedMembershipId || busyId === assignTarget.id}
                className={partnerBtnPrimary}
              >
                {isHi ? 'ऑपरेटर असाइन करें' : 'Assign operator'}
              </button>
            </div>
          </form>
        )}
      </Dialog>

      {/* Handoff Modal */}
      <Dialog
        isOpen={Boolean(handoffTarget)}
        onClose={() => setHandoffTarget(null)}
        titleId="ctr-handoff-title"
        maxWidthClass="max-w-md"
      >
        {handoffTarget?.active_session && (
          <form onSubmit={(e) => void handleHandoff(e)} className="p-6 space-y-4 bg-[var(--qb-surface)]">
            <h3 id="ctr-handoff-title" className="text-[15px] font-semibold">
              {isHi ? (
                <>
                  टोकन{' '}
                  <span className="font-mono-num text-[var(--qb-accent)]">
                    {handoffTarget.active_session.token_code}
                  </span>{' '}
                  हैंड ऑफ़ करें
                </>
              ) : (
                <>
                  Hand off token{' '}
                  <span className="font-mono-num text-[var(--qb-accent)]">
                    {handoffTarget.active_session.token_code}
                  </span>
                </>
              )}
            </h3>
            {destCountersFor(handoffTarget).length === 0 ? (
              <div className="p-3 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-[12.5px]">
                {isHi
                  ? `${handoffTarget.service_name} के लिए कोई खाली सक्रिय गंतव्य काउंटर उपलब्ध नहीं है। इस सत्र को स्थानांतरित करने से पहले कोई अन्य काउंटर खोलें।`
                  : `No unoccupied active destination counters exist for ${handoffTarget.service_name}. Open another counter first before moving this session.`}
              </div>
            ) : (
              <>
                <div className="space-y-1">
                  <label htmlFor="ctr-handoff-dest" className="block text-xs font-semibold">
                    {isHi ? 'गंतव्य काउंटर *' : 'Destination counter *'}
                  </label>
                  <select
                    id="ctr-handoff-dest"
                    value={handoffDestId}
                    onChange={(e) => setHandoffDestId(e.target.value)}
                    className={`${partnerSelect} w-full h-[38px]`}
                  >
                    <option value="">
                      {isHi ? '-- गंतव्य काउंटर चुनें --' : '-- Select destination counter --'}
                    </option>
                    {destCountersFor(handoffTarget).map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                        {d.assigned_operator
                          ? isHi
                            ? ` — स्टाफ़ तैनात (${d.assigned_operator.user_full_name})`
                            : ` — Staffed (${d.assigned_operator.user_full_name})`
                          : isHi
                            ? ' — बिना स्टाफ़'
                            : ' — Unstaffed'}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="ctr-handoff-reason" className="block text-xs font-semibold">
                    {pt('Reason')}
                  </label>
                  <input
                    id="ctr-handoff-reason"
                    type="text"
                    value={handoffReason}
                    onChange={(e) => setHandoffReason(e.target.value)}
                    placeholder={
                      isHi
                        ? 'उदा. रखरखाव के लिए इस काउंटर को स्थानांतरित किया जा रहा है'
                        : 'e.g. Moving source counter to maintenance'
                    }
                    className={partnerInput}
                  />
                </div>
              </>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setHandoffTarget(null)} className={partnerBtn}>
                {pt('Cancel')}
              </button>
              <button
                type="submit"
                disabled={!handoffDestId || busyId === handoffTarget.id}
                className={partnerBtnDanger}
              >
                {isHi ? 'हैंड ऑफ़ की पुष्टि करें' : 'Confirm handoff'}
              </button>
            </div>
          </form>
        )}
      </Dialog>
    </div>
  )
}

export default PartnerCountersPage
