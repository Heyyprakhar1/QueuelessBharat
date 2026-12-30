import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '../../api/client'
import { fetchFacilityCounters, fetchFacilityServices, handoffQueueSession } from '../../api/operations'
import {
  callNextParticipant,
  callQueueSession,
  cancelQueueSession,
  completeService,
  fetchOperatorDesk,
  markNoShow,
  recallQueueSession,
  startService,
} from '../../api/queue'
import { useAppState } from '../../context/AppStateContext'
import { usePartner } from '../../context/PartnerContext'
import { usePortalText } from '../../i18n'
import type {
  FacilityCounterSummaryItem,
  FacilityServiceSummaryItem,
} from '../../types/operations'
import type { OperatorDeskResponse, QueueSession } from '../../types/queue'
import { Dialog } from '../ui'
import {
  formatShortTime,
  getTodayIsoDate,
  PartnerBadge,
  type PartnerConnectionState,
  PartnerFreshnessPill,
  PartnerIcon,
  PartnerPanel,
  partnerBtn,
  partnerBtnDanger,
  partnerBtnPrimaryLg,
  partnerBtnSm,
  partnerBtnWarn,
  partnerInput,
  partnerSelect,
  QueueStateBadge,
} from './PartnerPrimitives'

interface LiveQueueWorkspaceProps {
  compactHeader?: boolean
}

function makeIntentKey(bucket: string, sig: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  return `${bucket}-${sig.slice(0, 12)}-${rand}`
}

export const LiveQueueWorkspace: React.FC<LiveQueueWorkspaceProps> = ({
  compactHeader = false,
}) => {
  const { pt, isHi } = usePortalText()
  const { currentUser, selectedServiceId: appSelectedServiceId } = useAppState()
  const {
    selectedFacilityId,
    selectedMembership,
    legacySimulatedService,
    callerRole,
    canManageFacility,
    isUnassigned,
    summary,
    refreshSummary,
    operatorReadRetryUntil,
    operatorReadRetrySeconds,
    operatorReadVersion,
    reportOperatorReadRateLimit,
  } = usePartner()

  const [services, setServices] = useState<FacilityServiceSummaryItem[]>([])
  const [counters, setCounters] = useState<FacilityCounterSummaryItem[]>([])
  const [serviceId, setServiceId] = useState<string>('')
  const [desk, setDesk] = useState<OperatorDeskResponse | null>(null)
  const [deskState, setDeskState] = useState<PartnerConnectionState>('loading')
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null)
  const [localRetrySeconds, setLocalRetrySeconds] = useState<number | null>(null)

  const [mutating, setMutating] = useState(false)
  const [feedback, setFeedback] = useState<{ msg: string; isError: boolean } | null>(null)

  const [noShowTarget, setNoShowTarget] = useState<QueueSession | null>(null)
  const [cancelTarget, setCancelTarget] = useState<QueueSession | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [handoffTarget, setHandoffTarget] = useState<QueueSession | null>(null)
  const [handoffCounterId, setHandoffCounterId] = useState('')
  const [handoffReason, setHandoffReason] = useState('')

  const deskSeqRef = useRef(0)
  const inFlightServiceIdRef = useRef<string | null>(null)
  const deskAbortRef = useRef<AbortController | null>(null)
  const activeServiceIdRef = useRef<string>(serviceId)
  const localRetryUntilRef = useRef<number | null>(null)
  const sharedRetryUntilRef = useRef<number | null>(operatorReadRetryUntil)
  const lastDeskAttemptAtRef = useRef<number>(0)
  const deskStateRef = useRef<PartnerConnectionState>(deskState)
  const lastSyncedAtRef = useRef<Date | null>(lastSyncedAt)
  const handledRecoveryVersionRef = useRef<number>(operatorReadVersion)
  const catalogNeedsRecoveryRef = useRef(false)
  const intentKeysRef = useRef<Record<string, { sig: string; key: string }>>({})

  useEffect(() => {
    activeServiceIdRef.current = serviceId
  }, [serviceId])

  useEffect(() => {
    sharedRetryUntilRef.current = operatorReadRetryUntil
  }, [operatorReadRetryUntil])

  useEffect(() => {
    deskStateRef.current = deskState
  }, [deskState])

  useEffect(() => {
    lastSyncedAtRef.current = lastSyncedAt
  }, [lastSyncedAt])

  const effectiveRetrySeconds = operatorReadRetrySeconds ?? localRetrySeconds

  const getIntentKey = useCallback((bucket: string, sig: string) => {
    const existing = intentKeysRef.current[bucket]
    if (existing && existing.sig === sig) return existing.key
    const key = makeIntentKey(bucket, sig)
    intentKeysRef.current[bucket] = { sig, key }
    return key
  }, [])

  const clearIntentKey = useCallback((bucket: string) => {
    delete intentKeysRef.current[bucket]
  }, [])

  // Load authorized facility services & counters
  const loadFacilityCatalog = useCallback(async () => {
    if (!selectedFacilityId) {
      setServices([])
      setCounters([])
      setServiceId('')
      return
    }
    if (sharedRetryUntilRef.current && Date.now() < sharedRetryUntilRef.current) {
      catalogNeedsRecoveryRef.current = true
      return
    }
    try {
      const [svcRows, ctrRows] = await Promise.all([
        fetchFacilityServices(selectedFacilityId),
        fetchFacilityCounters(selectedFacilityId),
      ])
      catalogNeedsRecoveryRef.current = false
      setServices(svcRows)
      setCounters(ctrRows)
      setServiceId((prev) => {
        if (
          callerRole === 'ADMIN' &&
          appSelectedServiceId &&
          svcRows.some((s) => s.id === appSelectedServiceId)
        ) {
          return appSelectedServiceId
        }
        if (prev && svcRows.some((s) => s.id === prev)) return prev
        if (
          selectedMembership?.assigned_service_id &&
          svcRows.some((s) => s.id === selectedMembership.assigned_service_id)
        ) {
          return selectedMembership.assigned_service_id
        }
        if (
          legacySimulatedService?.service_id &&
          svcRows.some((s) => s.id === legacySimulatedService.service_id)
        ) {
          return legacySimulatedService.service_id
        }
        return (
          svcRows.find((s) => s.waiting_count > 0 || s.in_service_count > 0 || s.called_count > 0)
            ?.id ||
          svcRows.find((s) => s.availability_status === 'available')?.id ||
          svcRows[0]?.id ||
          ''
        )
      })
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        catalogNeedsRecoveryRef.current = true
        reportOperatorReadRateLimit(err.retryAfterSeconds)
        setDeskState('rate_limited')
        return
      }
      setServices([])
      setCounters([])
    }
  }, [
    selectedFacilityId,
    selectedMembership,
    legacySimulatedService,
    callerRole,
    appSelectedServiceId,
    reportOperatorReadRateLimit,
  ])

  useEffect(() => {
    setDesk(null)
    setFeedback(null)
    setLastSyncedAt(null)
    setDeskState(
      sharedRetryUntilRef.current && Date.now() < sharedRetryUntilRef.current
        ? 'rate_limited'
        : 'loading'
    )
    void loadFacilityCatalog()
  }, [loadFacilityCatalog])

  const loadDesk = useCallback(
    async (overrideServiceId?: string, opts?: { passive?: boolean }) => {
      const targetId = overrideServiceId ?? activeServiceIdRef.current
      if (!targetId) return
      const now = Date.now()
      if (sharedRetryUntilRef.current && now < sharedRetryUntilRef.current) {
        setDeskState('rate_limited')
        return
      }
      if (localRetryUntilRef.current && now < localRetryUntilRef.current) {
        return
      }
      if (inFlightServiceIdRef.current === targetId) return
      if (opts?.passive && now - lastDeskAttemptAtRef.current < 1500) return
      if (inFlightServiceIdRef.current !== null) {
        deskAbortRef.current?.abort()
      }

      const controller = new AbortController()
      deskAbortRef.current = controller
      inFlightServiceIdRef.current = targetId
      lastDeskAttemptAtRef.current = now
      const seq = ++deskSeqRef.current
      try {
        const data = await fetchOperatorDesk(targetId, controller.signal)
        if (seq !== deskSeqRef.current || activeServiceIdRef.current !== targetId) return
        localRetryUntilRef.current = null
        setLocalRetrySeconds(null)
        setDesk(data)
        const fetchedAt = data.data_fetched_at ? new Date(data.data_fetched_at) : new Date()
        lastSyncedAtRef.current = fetchedAt
        setLastSyncedAt(fetchedAt)
        setDeskState('fresh')
        deskStateRef.current = 'fresh'
        setFeedback((prev) => (prev?.isError ? null : prev))
      } catch (err) {
        if (
          (err instanceof DOMException && err.name === 'AbortError') ||
          (err instanceof Error && err.name === 'AbortError') ||
          seq !== deskSeqRef.current ||
          activeServiceIdRef.current !== targetId
        ) {
          return
        }
        if (err instanceof ApiError) {
          if (err.status === 401) {
            setDeskState('expired')
            setFeedback({ msg: err.message, isError: true })
          } else if (err.status === 403) {
            setDeskState('unauthorized')
            setFeedback({ msg: err.message, isError: true })
          } else if (err.status === 429) {
            reportOperatorReadRateLimit(err.retryAfterSeconds)
            setDeskState('rate_limited')
            setFeedback((prev) => (prev?.isError ? null : prev))
          } else if (err.status === 503) {
            const secs = Math.min(300, Math.max(1, err.retryAfterSeconds ?? 15))
            localRetryUntilRef.current = Date.now() + secs * 1000
            setLocalRetrySeconds(secs)
            setDeskState('disconnected')
            setFeedback({ msg: 'Queue API is temporarily unavailable.', isError: true })
          } else {
            setDeskState('disconnected')
            setFeedback({ msg: err.message, isError: true })
          }
        } else {
          setDeskState('disconnected')
        }
      } finally {
        if (seq === deskSeqRef.current) {
          inFlightServiceIdRef.current = null
          deskAbortRef.current = null
        }
      }
    },
    [reportOperatorReadRateLimit]
  )

  const isQueueActive = Boolean(
    (desk?.waiting_count ?? 0) > 0 ||
      (desk?.called_count ?? 0) > 0 ||
      (desk?.in_service_count ?? 0) > 0 ||
      (desk?.active_sessions?.length ?? 0) > 0
  )

  // Initial desk fetch & visibility/focus listeners per service.
  useEffect(() => {
    if (!serviceId) return
    void loadDesk(serviceId)

    const onVisible = () => {
      if (!document.hidden) void loadDesk(serviceId, { passive: true })
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)

    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
      deskSeqRef.current += 1
      deskAbortRef.current?.abort()
      deskAbortRef.current = null
      inFlightServiceIdRef.current = null
    }
  }, [serviceId, loadDesk])

  // Adaptive polling interval only: 3s active, 15s idle, paused when tab hidden.
  // Split from initial fetch so active/idle transitions never fire an extra immediate request.
  useEffect(() => {
    if (!serviceId) return
    const pollMs = isQueueActive ? 3000 : 15000
    const intervalId = window.setInterval(() => {
      if (document.hidden) return
      void loadDesk(serviceId, { passive: true })
    }, pollMs)

    return () => {
      window.clearInterval(intervalId)
    }
  }, [serviceId, isQueueActive, loadDesk])

  // Controlled single recovery attempt when shared operator_read cooldown expires
  useEffect(() => {
    if (operatorReadVersion === handledRecoveryVersionRef.current) return
    handledRecoveryVersionRef.current = operatorReadVersion
    if (!document.hidden && !operatorReadRetryUntil) {
      if (catalogNeedsRecoveryRef.current || (selectedFacilityId && !serviceId)) {
        catalogNeedsRecoveryRef.current = false
        void loadFacilityCatalog()
      } else if (serviceId && deskStateRef.current === 'rate_limited') {
        void loadDesk(serviceId)
      }
    }
  }, [
    operatorReadVersion,
    operatorReadRetryUntil,
    selectedFacilityId,
    serviceId,
    loadFacilityCatalog,
    loadDesk,
  ])

  // Staleness & local 503 backoff ticker (does not restart polling interval)
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now()
      if (localRetryUntilRef.current !== null) {
        const rem = Math.ceil((localRetryUntilRef.current - now) / 1000)
        if (rem <= 0) {
          localRetryUntilRef.current = null
          setLocalRetrySeconds(null)
          if (!document.hidden && activeServiceIdRef.current) {
            void loadDesk(activeServiceIdRef.current)
          }
        } else {
          setLocalRetrySeconds((prev) => (prev === rem ? prev : rem))
        }
      } else if (deskStateRef.current === 'fresh' && lastSyncedAtRef.current) {
        const staleLimit = isQueueActive ? 15000 : 45000
        if (now - lastSyncedAtRef.current.getTime() > staleLimit) {
          setDeskState('stale')
          deskStateRef.current = 'stale'
        }
      }
    }, 1000)
    return () => window.clearInterval(id)
  }, [isQueueActive, loadDesk])

  const serviceCounters = useMemo(
    () => counters.filter((c) => c.service_id === serviceId),
    [counters, serviceId]
  )

  const defaultCounterId =
    selectedMembership?.active_counter_assignment?.counter_id ||
    serviceCounters.find((c) => c.status === 'active')?.id ||
    undefined

  const activeSession: QueueSession | null =
    desk?.my_active_session || desk?.active_session || null

  const activeSessionsList: QueueSession[] =
    desk?.active_sessions || (activeSession ? [activeSession] : [])

  const waitingSessions: QueueSession[] = desk?.waiting_sessions || []
  const nextWaiting = waitingSessions[0] || null

  const isSimulatedFixture = Boolean(desk?.is_simulated_fixture)
  const mutationsBlocked =
    mutating ||
    !serviceId ||
    deskState === 'stale' ||
    deskState === 'disconnected' ||
    deskState === 'expired' ||
    deskState === 'unauthorized' ||
    deskState === 'rate_limited'

  const facilityTimezone = summary?.facility.timezone || 'Asia/Kolkata'
  const todayIso = useMemo(() => getTodayIsoDate(facilityTimezone), [facilityTimezone])

  const formatToken = (s: QueueSession) =>
    s.token_code || `TK-${s.id.slice(0, 6).toUpperCase()}`

  const runMutation = useCallback(
    async (
      bucket: string,
      sig: string,
      fn: (key: string) => Promise<string | null>
    ) => {
      if (mutating) return
      setMutating(true)
      setFeedback(null)
      const key = getIntentKey(bucket, sig)
      try {
        const msg = await fn(key)
        clearIntentKey(bucket)
        if (msg) setFeedback({ msg, isError: false })
        await Promise.all([loadDesk(serviceId), loadFacilityCatalog(), refreshSummary()])
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.status === 409 || err.status === 400 || err.status === 404) {
            clearIntentKey(bucket)
            await loadDesk(serviceId)
          }
          if (err.status === 401) setDeskState('expired')
          else if (err.status === 403) setDeskState('unauthorized')
          else if (err.status === 429) {
            reportOperatorReadRateLimit(err.retryAfterSeconds)
            setDeskState('rate_limited')
            setFeedback((prev) => (prev?.isError ? null : prev))
            return
          } else if (err.status === 503) {
            const secs = Math.min(300, Math.max(1, err.retryAfterSeconds ?? 15))
            localRetryUntilRef.current = Date.now() + secs * 1000
            setLocalRetrySeconds(secs)
            setDeskState('disconnected')
          }
          setFeedback({ msg: err.message, isError: true })
        } else {
          setFeedback({
            msg: err instanceof Error ? err.message : 'Unable to complete action',
            isError: true,
          })
        }
      } finally {
        setMutating(false)
      }
    },
    [mutating, getIntentKey, clearIntentKey, loadDesk, serviceId, loadFacilityCatalog, refreshSummary]
  )

  const handleCallNext = () => {
    void runMutation('call-next', `${serviceId}|${defaultCounterId || ''}`, async (key) => {
      const called = await callNextParticipant(serviceId, defaultCounterId, key)
      if (!called) return 'No participants currently waiting in this queue.'
      return `Called token ${formatToken(called)} to counter.`
    })
  }

  const handleCallSpecific = (session: QueueSession) => {
    void runMutation('call', `${session.id}|${defaultCounterId || ''}`, async (key) => {
      const called = await callQueueSession(session.id, defaultCounterId, key)
      return `Called token ${formatToken(called)} to counter.`
    })
  }

  const handleStart = (target?: QueueSession | null) => {
    const sess = target || (activeSession?.status === 'CALLED' ? activeSession : nextWaiting)
    if (!sess) return
    void runMutation('start', `${sess.id}|${defaultCounterId || ''}`, async (key) => {
      const started = await startService(sess.id, defaultCounterId, key)
      return `Started service for token ${formatToken(started)}.`
    })
  }

  const handleComplete = (sess: QueueSession) => {
    void runMutation('complete', sess.id, async (key) => {
      const done = await completeService(sess.id, key)
      return `Completed service for token ${formatToken(done)}.`
    })
  }

  const handleRecall = (sess: QueueSession) => {
    void runMutation('recall', sess.id, async (key) => {
      const back = await recallQueueSession(sess.id, 'Returned to waiting queue by operator', key)
      return `Returned token ${formatToken(back)} to waiting queue.`
    })
  }

  const handleConfirmNoShow = () => {
    if (!noShowTarget) return
    const target = noShowTarget
    setNoShowTarget(null)
    void runMutation('no-show', target.id, async (key) => {
      const res = await markNoShow(target.id, 'Participant absent after call', key)
      return `Marked token ${formatToken(res)} as no-show. Counter is now available.`
    })
  }

  const handleConfirmCancel = () => {
    if (!cancelTarget) return
    const target = cancelTarget
    const reason = cancelReason.trim() || 'Cancelled by authorized desk staff'
    setCancelTarget(null)
    setCancelReason('')
    void runMutation('cancel', target.id, async (key) => {
      const res = await cancelQueueSession(target.id, reason, key)
      return `Cancelled token ${formatToken(res)}.`
    })
  }

  const availableHandoffCounters = useMemo(() => {
    if (!handoffTarget) return []
    return counters.filter(
      (c) =>
        c.service_id === handoffTarget.service_id &&
        c.status === 'active' &&
        c.id !== handoffTarget.active_counter_id &&
        !c.active_session
    )
  }, [counters, handoffTarget])

  const handleConfirmHandoff = () => {
    if (!handoffTarget || !handoffCounterId) return
    const target = handoffTarget
    const destId = handoffCounterId
    const reason = handoffReason.trim() || 'Counter handoff by manager'
    setHandoffTarget(null)
    setHandoffCounterId('')
    setHandoffReason('')
    void runMutation('handoff', `${target.id}|${destId}`, async (key) => {
      const res = await handoffQueueSession(target.id, {
        destination_counter_id: destId,
        reason,
        idempotency_key: key,
      })
      return `Handed off token ${formatToken(res)} to destination counter.`
    })
  }

  if (isUnassigned) {
    return null
  }

  const canCallNext =
    !mutationsBlocked && !activeSession && waitingSessions.length > 0

  // Real operational sessions require CALLED -> IN_SERVICE.
  // Direct WAITING -> IN_SERVICE is allowed strictly for dev/test simulated fixtures.
  const canStart =
    !mutationsBlocked &&
    (activeSession?.status === 'CALLED' ||
      (!activeSession && isSimulatedFixture && Boolean(nextWaiting)))

  const canComplete = !mutationsBlocked && activeSession?.status === 'IN_SERVICE'

  const activeServiceTitle =
    desk?.service?.name || services.find((s) => s.id === serviceId)?.name || 'Assigned service'

  const roleText =
    callerRole === 'FACILITY_MANAGER'
      ? 'FACILITY_MANAGER'
      : currentUser?.role || 'OPERATOR'

  return (
    <div className="space-y-4">
      {/* Header / Service Picker */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {compactHeader ? (
              <h2 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[var(--qb-text)]">
                {pt('Live Queue Operations')}
              </h2>
            ) : (
              <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
                {pt('Live Queue Operations')}
              </h1>
            )}
            <PartnerBadge tone="ok" dot>
              <span id="operator-role-indicator">
                {pt('Authorized')} ({roleText})
              </span>
            </PartnerBadge>
          </div>
          <p className="text-[12.5px] text-[var(--qb-text-muted)]">
            {isHi ? 'डेस्क सेवा:' : 'Desk service:'}{' '}
            <strong className="font-semibold text-[var(--qb-text)]">
              {activeServiceTitle === 'Assigned service' && isHi
                ? 'निर्धारित सेवा'
                : activeServiceTitle}
            </strong>
            {selectedMembership?.active_counter_assignment && (
              <>
                {' · '}
                {isHi ? 'निर्धारित काउंटर:' : 'Assigned counter:'}{' '}
                <span className="font-semibold text-[var(--qb-text)]">
                  {selectedMembership.active_counter_assignment.counter_name}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
          {services.length > 1 && (
            <>
              <label htmlFor="operator-service-select" className="sr-only">
                {isHi ? 'सक्रिय सेवा डेस्क' : 'Active service desk'}
              </label>
              <select
                id="operator-service-select"
                value={serviceId}
                onChange={(e) => {
                  setServiceId(e.target.value)
                  setDesk(null)
                  setFeedback(null)
                }}
                className={`${partnerSelect} h-8 max-w-full sm:max-w-[240px]`}
              >
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {isHi
                      ? `${s.name} (${s.waiting_count} प्रतीक्षा में)`
                      : `${s.name} (${s.waiting_count} waiting)`}
                  </option>
                ))}
              </select>
            </>
          )}
          {((operatorReadRetrySeconds ?? 0) > 0 ||
            (deskState !== 'fresh' && deskState !== 'loading')) && (
            <PartnerFreshnessPill
              state={(operatorReadRetrySeconds ?? 0) > 0 ? 'rate_limited' : deskState}
              lastUpdatedAt={lastSyncedAt}
              retrySeconds={effectiveRetrySeconds}
            />
          )}
          <button
            id="btn-operator-refresh"
            type="button"
            onClick={() => void loadDesk(serviceId)}
            disabled={!serviceId || Boolean(effectiveRetrySeconds)}
            className={partnerBtnSm}
          >
            {PartnerIcon.refresh('w-3.5 h-3.5')}
            <span>{pt('Refresh')}</span>
          </button>
        </div>
      </div>

      {/* Explicit Connection / Freshness Warnings */}
      {(deskState === 'stale' ||
        deskState === 'disconnected' ||
        deskState === 'rate_limited' ||
        deskState === 'expired' ||
        deskState === 'unauthorized') && (
        <div
          role="alert"
          className={`px-3.5 py-2.5 rounded-lg border text-[12.5px] flex flex-wrap items-center justify-between gap-2 ${
            deskState === 'stale' || deskState === 'rate_limited'
              ? 'bg-[var(--qb-warn-bg)] border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)]'
              : 'bg-[var(--qb-err-bg)] border-[var(--qb-err-line)] text-[var(--qb-err-ink)]'
          }`}
        >
          <span>
            {deskState === 'stale' &&
              (isHi
                ? 'कतार डेटा पुराना हो सकता है। सिंक पुनः शुरू होने तक बदलाव अस्थायी रूप से रुके हैं।'
                : 'Queue data may be out of date. Mutations are temporarily paused until sync resumes.')}
            {deskState === 'disconnected' &&
              (isHi
                ? 'कतार API से कनेक्शन टूट गया है। अंतिम प्राप्त डेटा दिख रहा है; बदलाव अक्षम हैं।'
                : 'Disconnected from queue API. Showing last received snapshot; mutations are disabled.')}
            {deskState === 'rate_limited' &&
              (isHi
                ? `अनुरोध सीमा पार हो गई है।${effectiveRetrySeconds ? ` (${effectiveRetrySeconds} से.)` : ' कूलडाउन समाप्त होने पर स्वतः पुनः लोड होगा।'}`
                : `Rate limit reached. Respecting server backoff${effectiveRetrySeconds ? ` (${effectiveRetrySeconds}s)` : ''}.`)}
            {deskState === 'expired' &&
              (isHi
                ? 'आपका सत्र समाप्त हो गया है। कतार प्रबंधन के लिए कृपया पुनः साइन इन करें।'
                : 'Your session has expired. Please sign in again to manage queue operations.')}
            {deskState === 'unauthorized' &&
              (isHi
                ? 'आपको इस सेवा कतार को संचालित करने की अनुमति नहीं है।'
                : 'You are not authorized to operate this service queue.')}
          </span>
          {(deskState === 'stale' || deskState === 'disconnected') && (
            <button
              type="button"
              onClick={() => void loadDesk(serviceId)}
              className={partnerBtnSm}
            >
              {pt('Retry sync')}
            </button>
          )}
        </div>
      )}

      {feedback && (
        <div
          id="operator-message"
          role={feedback.isError ? 'alert' : 'status'}
          className={`px-3.5 py-2.5 rounded-lg border text-[13px] ${
            feedback.isError
              ? 'bg-[var(--qb-err-bg)] border-[var(--qb-err-line)] text-[var(--qb-err-ink)]'
              : 'bg-[var(--qb-ok-bg)] border-[var(--qb-ok-line)] text-[var(--qb-ok-ink)]'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {/* Two-column Wayfinder Operations Live Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Current Participant Panel */}
        <PartnerPanel className="lg:col-span-5">
          <div className="px-4 py-3 border-b border-[var(--qb-border)] flex items-center justify-between gap-2">
            <div>
              <h3 className="text-[13.5px] font-semibold text-[var(--qb-text)]">
                {pt('Current counter status')}
              </h3>
              <p className="text-[11.5px] text-[var(--qb-text-muted)]">
                {activeSession?.counter_name ||
                  selectedMembership?.active_counter_assignment?.counter_name ||
                  (isHi ? 'काउंटर डेस्क' : 'Counter desk')}
              </p>
            </div>
            {activeSession && <QueueStateBadge status={activeSession.status} />}
          </div>

          <div className="p-5 space-y-5">
            {activeSession ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <PartnerBadge
                    tone={activeSession.status === 'CALLED' ? 'accent' : 'ok'}
                    dot
                  >
                    {activeSession.status === 'CALLED'
                      ? isHi ? 'काउंटर आरक्षित: बुलाया गया' : 'COUNTER RESERVED: CALLED'
                      : isHi ? 'काउंटर सक्रिय: सेवा में' : 'COUNTER ACTIVE: IN SERVICE'}
                  </PartnerBadge>
                  <span className="text-[12px] text-[var(--qb-text-muted)]">
                    {activeSession.status === 'CALLED'
                      ? isHi ? 'आगमन की प्रतीक्षा' : 'Awaiting arrival'
                      : isHi ? 'अभी सेवा जारी' : 'Serving now'}
                  </span>
                </div>

                <div>
                  <div className="text-[11px] font-medium text-[var(--qb-text-muted)] mb-1">
                    {pt('Token identifier')}
                  </div>
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <span
                      data-testid="active-token-code"
                      className="font-mono-num text-[34px] sm:text-[38px] font-bold tracking-[-0.03em] text-[var(--qb-accent)] leading-none"
                    >
                      {formatToken(activeSession)}
                    </span>
                    {activeSession.issued_date && activeSession.issued_date !== todayIso && (
                      <PartnerBadge tone="warn">
                        {isHi
                          ? `जारी: ${activeSession.issued_date} (${facilityTimezone})`
                          : `Issued ${activeSession.issued_date} (${facilityTimezone})`}
                      </PartnerBadge>
                    )}
                  </div>
                  <div className="text-[14px] font-medium text-[var(--qb-text)] mt-2 truncate">
                    {activeSession.user_id || (isHi ? 'आगंतुक' : 'Participant')}
                  </div>
                </div>

                <dl className="grid grid-cols-2 gap-3 pt-3 border-t border-[var(--qb-border)] text-[12px]">
                  <div>
                    <dt className="text-[var(--qb-text-muted)]">{pt('Checked in')}</dt>
                    <dd className="font-mono-num font-medium text-[var(--qb-text)] mt-0.5">
                      {formatShortTime(activeSession.checked_in_at)}
                    </dd>
                  </div>
                  {activeSession.called_at && (
                    <div>
                      <dt className="text-[var(--qb-text-muted)]">{pt('Called at')}</dt>
                      <dd className="font-mono-num font-medium text-[var(--qb-text)] mt-0.5">
                        {formatShortTime(activeSession.called_at)}
                      </dd>
                    </div>
                  )}
                  {activeSession.service_started_at && (
                    <div>
                      <dt className="text-[var(--qb-text-muted)]">{pt('Started at')}</dt>
                      <dd className="font-mono-num font-medium text-[var(--qb-text)] mt-0.5">
                        {formatShortTime(activeSession.service_started_at)}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-[var(--qb-text-muted)]">{pt('Counter')}</dt>
                    <dd className="font-medium text-[var(--qb-text)] mt-0.5 truncate">
                      {activeSession.counter_name || (isHi ? 'निर्धारित काउंटर' : 'Assigned counter')}
                    </dd>
                  </div>
                </dl>

                {/* Primary & secondary lifecycle actions */}
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  {activeSession.status === 'CALLED' && (
                    <>
                      <button
                        id="btn-operator-start"
                        type="button"
                        disabled={!canStart}
                        onClick={() => handleStart(activeSession)}
                        className={`${partnerBtnPrimaryLg} flex-1 min-w-[150px]`}
                      >
                        {pt('Start service')}
                      </button>
                      <button
                        id="btn-operator-recall"
                        type="button"
                        disabled={mutationsBlocked}
                        onClick={() => handleRecall(activeSession)}
                        className={partnerBtn}
                      >
                        {pt('Return to queue')}
                      </button>
                      <button
                        id="btn-operator-no-show"
                        type="button"
                        disabled={mutationsBlocked}
                        onClick={() => setNoShowTarget(activeSession)}
                        className={partnerBtnDanger}
                      >
                        {pt('Mark no-show')}
                      </button>
                      <button
                        id="btn-operator-cancel-called"
                        type="button"
                        disabled={mutationsBlocked}
                        onClick={() => {
                          setCancelTarget(activeSession)
                          setCancelReason('')
                        }}
                        className={partnerBtnWarn}
                      >
                        {pt('Cancel')}
                      </button>
                    </>
                  )}

                  {activeSession.status === 'IN_SERVICE' && (
                    <button
                      id="btn-operator-complete"
                      type="button"
                      disabled={!canComplete}
                      onClick={() => handleComplete(activeSession)}
                      className={`${partnerBtnPrimaryLg} flex-1 min-w-[160px]`}
                    >
                      {PartnerIcon.check('w-4 h-4')}
                      <span>{pt('Complete service')}</span>
                    </button>
                  )}

                  {canManageFacility && (
                    <button
                      id="btn-operator-handoff"
                      type="button"
                      disabled={mutationsBlocked}
                      onClick={() => {
                        setHandoffTarget(activeSession)
                        setHandoffCounterId('')
                        setHandoffReason('')
                      }}
                      className={partnerBtn}
                    >
                      {PartnerIcon.swap('w-3.5 h-3.5')}
                      <span>{pt('Hand off')}</span>
                    </button>
                  )}
                </div>

                {/* Expandable technical reference for audit traceability */}
                <details className="pt-2 border-t border-[var(--qb-border-subtle)] text-[11px] text-[var(--qb-text-muted)]">
                  <summary className="cursor-pointer select-none hover:text-[var(--qb-text)] w-fit">
                    {pt('Technical details')}
                  </summary>
                  <div className="mt-1 font-mono-num text-[10.5px] break-all">
                    {isHi ? 'सत्र संदर्भ:' : 'Session ref:'} {activeSession.id}
                  </div>
                </details>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="py-6 text-center space-y-1.5">
                  <div className="w-10 h-10 mx-auto rounded-full bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] grid place-items-center text-[var(--qb-text-muted)]">
                    {PartnerIcon.counters('w-5 h-5')}
                  </div>
                  <p className="text-[14px] font-semibold text-[var(--qb-text)]">
                    {pt('No active participant currently seated at this desk')}
                  </p>
                  <p className="text-[12.5px] text-[var(--qb-text-muted)] max-w-xs mx-auto">
                    {waitingSessions.length > 0
                      ? isHi ? 'इस काउंटर के लिए अगले प्रतीक्षारत आगंतुक को बुलाएँ।' : 'Call the next waiting participant to reserve this counter.'
                      : isHi ? 'चेक-इन करने पर आगंतुक प्रतीक्षा कतार में दिखाई देंगे।' : 'When participants check in, they will appear in the waiting queue.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    id="btn-operator-call-next"
                    type="button"
                    disabled={!canCallNext}
                    onClick={handleCallNext}
                    className={`${partnerBtnPrimaryLg} flex-1 min-w-[160px]`}
                  >
                    {pt('Call next')}
                  </button>
                  {isSimulatedFixture && (
                    <button
                      id="btn-operator-start"
                      type="button"
                      disabled={!canStart}
                      onClick={() => handleStart(nextWaiting)}
                      className={partnerBtn}
                      title={pt('Development-only simulated compatibility shortcut')}
                    >
                      {pt('Start service')}
                    </button>
                  )}
                </div>

                {/* Hidden semantic state reference for multi-counter/no-active view */}
                {!isSimulatedFixture && (
                  <p className="text-[11px] text-center text-[var(--qb-text-muted)]">
                    {pt('Standard flow: Call next → Start service → Complete service.')}
                  </p>
                )}
              </div>
            )}

            {/* Multi-counter active overview */}
            {activeSessionsList.length > 1 && (
              <div className="pt-3 border-t border-[var(--qb-border)] space-y-2">
                <div className="text-[11.5px] font-semibold text-[var(--qb-text-muted)]">
                  {isHi
                    ? `सभी सक्रिय काउंटर (${activeSessionsList.length})`
                    : `All active counters (${activeSessionsList.length})`}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activeSessionsList.map((s) => (
                    <span
                      key={s.id}
                      className="inline-flex items-center gap-1.5 text-[11px] font-mono-num px-2 py-1 rounded-md bg-[var(--qb-surface-subtle)] border border-[var(--qb-border)] text-[var(--qb-text)]"
                    >
                      <span className="font-semibold text-[var(--qb-accent)]">{formatToken(s)}</span>
                      <span className="text-[var(--qb-text-muted)]">
                        {s.counter_name || pt('Counter')} · {s.status}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </PartnerPanel>

        {/* Right: Waiting Queue Panel */}
        <PartnerPanel className="lg:col-span-7">
          <div className="px-4 py-3 border-b border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[13.5px] font-semibold text-[var(--qb-text)]">
                {isHi ? 'प्रतीक्षा कतार' : 'Waiting queue'}{' '}
                <span className="font-mono-num font-normal text-[var(--qb-text-muted)]">
                  ({waitingSessions.length})
                </span>
              </h3>
              <p className="text-[11.5px] text-[var(--qb-text-muted)]">
                {pt('Stable issued tokens remain unchanged as dynamic queue positions advance.')}
              </p>
            </div>
            {nextWaiting && (
              <span className="text-[12px] text-[var(--qb-text-muted)]">
                {isHi ? 'अगला:' : 'Next:'}{' '}
                <span className="font-mono-num font-semibold text-[var(--qb-text)]">
                  {formatToken(nextWaiting)}
                </span>
              </span>
            )}
          </div>

          {waitingSessions.length === 0 ? (
            <div className="p-10 text-center space-y-1.5">
              <p className="text-[13.5px] font-semibold text-[var(--qb-text)]">
                {pt('No participants waiting')}
              </p>
              <p className="text-[12.5px] text-[var(--qb-text-muted)]">
                {pt('Waiting queue is clear for this service.')}
              </p>
            </div>
          ) : (
            <div
              id="operator-waiting-queue-list"
              className="divide-y divide-[var(--qb-border)] max-h-[520px] overflow-y-auto"
            >
              {waitingSessions.map((session, idx) => {
                const position = session.position ?? idx + 1
                const isOvernight =
                  Boolean(session.issued_date) && session.issued_date !== todayIso
                return (
                  <div
                    key={session.id}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-[var(--qb-surface-subtle)]/35 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="shrink-0 flex flex-col items-start">
                        <span className="font-mono-num text-[14px] font-bold text-[var(--qb-accent)] bg-[var(--qb-accent-soft)] px-2 py-0.5 rounded border border-[var(--qb-ok-line)]">
                          {formatToken(session)}
                        </span>
                        <span className="text-[10.5px] font-mono-num text-[var(--qb-text-muted)] mt-0.5">
                          {isHi ? `क्रम #${position}` : `Pos #${position}`}
                        </span>
                      </div>

                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[var(--qb-text)] truncate">
                          {session.user_id || (isHi ? 'आगंतुक' : 'Participant')}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--qb-text-muted)] mt-0.5">
                          <span className="font-mono-num">
                            {isHi ? 'आगमन ' : 'In '}
                            {formatShortTime(session.checked_in_at)}
                          </span>
                          {isOvernight && (
                            <PartnerBadge tone="warn">
                              {session.issued_date} ({facilityTimezone})
                            </PartnerBadge>
                          )}
                          <details className="inline-block">
                            <summary className="cursor-pointer select-none hover:text-[var(--qb-text)] list-none inline-flex items-center gap-1 opacity-75 hover:opacity-100">
                              {pt('Details')}
                            </summary>
                            <span className="ml-1.5 font-mono-num text-[10.5px]">
                              {isHi ? 'संदर्भ ' : 'ref '}
                              {session.id.slice(0, 8)}
                            </span>
                          </details>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <QueueStateBadge status={session.status} />
                      {!activeSession && (idx === 0 || canManageFacility) && (
                        <button
                          type="button"
                          disabled={mutationsBlocked}
                          onClick={() => handleCallSpecific(session)}
                          className={partnerBtnSm}
                        >
                          {pt('Call')}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={mutationsBlocked}
                        onClick={() => {
                          setCancelTarget(session)
                          setCancelReason('')
                        }}
                        className={`${partnerBtnSm} text-[var(--qb-err-ink)]`}
                      >
                        {pt('Cancel')}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </PartnerPanel>
      </div>

      {/* No-Show Confirmation Dialog */}
      <Dialog
        isOpen={Boolean(noShowTarget)}
        onClose={() => setNoShowTarget(null)}
        titleId="operator-no-show-dialog-title"
        maxWidthClass="max-w-sm"
      >
        {noShowTarget && (
          <div className="p-6 space-y-4 bg-[var(--qb-surface)] text-[var(--qb-text)]">
            <h3 id="operator-no-show-dialog-title" className="text-[15px] font-semibold">
              {isHi ? (
                <>
                  क्या{' '}
                  <span className="font-mono-num text-[var(--qb-accent)]">
                    {formatToken(noShowTarget)}
                  </span>{' '}
                  के लिए अनुपस्थिति (नो-शो) की पुष्टि करें?
                </>
              ) : (
                <>
                  Confirm no-show for{' '}
                  <span className="font-mono-num text-[var(--qb-accent)]">
                    {formatToken(noShowTarget)}
                  </span>
                  ?
                </>
              )}
            </h3>
            <p className="text-[12.5px] text-[var(--qb-text-muted)] leading-relaxed">
              {isHi
                ? 'यह अंतिम कार्रवाई है और काउंटर तुरंत मुक्त हो जाता है। केवल यह जाँचने के बाद पुष्टि करें कि आगंतुक काउंटर पर नहीं पहुँचे।'
                : 'This is a terminal action and releases the counter immediately. Confirm only after verifying the participant did not arrive at the counter.'}
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setNoShowTarget(null)}
                className={partnerBtnSm}
              >
                {isHi ? 'बुलाया हुआ रखें' : 'Keep called'}
              </button>
              <button
                id="btn-confirm-operator-no-show"
                type="button"
                disabled={mutating}
                onClick={handleConfirmNoShow}
                className={partnerBtnDanger}
              >
                {isHi ? 'अनुपस्थिति की पुष्टि करें' : 'Confirm no-show'}
              </button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Cancel Confirmation Dialog */}
      <Dialog
        isOpen={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        titleId="operator-cancel-dialog-title"
        maxWidthClass="max-w-sm"
      >
        {cancelTarget && (
          <div className="p-6 space-y-4 bg-[var(--qb-surface)] text-[var(--qb-text)]">
            <h3 id="operator-cancel-dialog-title" className="text-[15px] font-semibold">
              {isHi ? (
                <>
                  टोकन{' '}
                  <span className="font-mono-num text-[var(--qb-accent)]">
                    {formatToken(cancelTarget)}
                  </span>{' '}
                  रद्द करें?
                </>
              ) : (
                <>
                  Cancel token{' '}
                  <span className="font-mono-num text-[var(--qb-accent)]">
                    {formatToken(cancelTarget)}
                  </span>
                  ?
                </>
              )}
            </h3>
            <p className="text-[12.5px] text-[var(--qb-text-muted)]">
              {isHi
                ? 'यह टोकन सक्रिय कतार से स्थायी रूप से हट जाएगा।'
                : 'This removes the token from the active queue permanently.'}
            </p>
            <div className="space-y-1">
              <label htmlFor="cancel-reason-input" className="block text-xs font-semibold">
                {pt('Reason (optional)')}
              </label>
              <input
                id="cancel-reason-input"
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder={
                  isHi
                    ? 'उदा. नागरिक प्रतीक्षा क्षेत्र से चले गए'
                    : 'e.g. Participant left the waiting area'
                }
                className={partnerInput}
              />
            </div>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className={partnerBtnSm}
              >
                {isHi ? 'टोकन बनाए रखें' : 'Keep token'}
              </button>
              <button
                id="btn-confirm-operator-cancel"
                type="button"
                disabled={mutating}
                onClick={handleConfirmCancel}
                className={partnerBtnDanger}
              >
                {isHi ? 'रद्द करने की पुष्टि करें' : 'Confirm cancel'}
              </button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Counter Handoff Dialog (FACILITY_MANAGER / ADMIN) */}
      <Dialog
        isOpen={Boolean(handoffTarget)}
        onClose={() => setHandoffTarget(null)}
        titleId="operator-handoff-dialog-title"
        maxWidthClass="max-w-md"
      >
        {handoffTarget && (
          <div className="p-6 space-y-4 bg-[var(--qb-surface)] text-[var(--qb-text)]">
            <h3 id="operator-handoff-dialog-title" className="text-[15px] font-semibold">
              {isHi ? (
                <>
                  टोकन{' '}
                  <span className="font-mono-num text-[var(--qb-accent)]">
                    {formatToken(handoffTarget)}
                  </span>{' '}
                  हैंड ऑफ़ करें
                </>
              ) : (
                <>
                  Hand off token{' '}
                  <span className="font-mono-num text-[var(--qb-accent)]">
                    {formatToken(handoffTarget)}
                  </span>
                </>
              )}
            </h3>
            <p className="text-[12.5px] text-[var(--qb-text-muted)]">
              {isHi
                ? 'इस सक्रिय सत्र को समान सेवा वाले किसी खाली, सक्रिय काउंटर पर स्थानांतरित करें।'
                : 'Transfer this active session to an unoccupied, active counter serving the same service.'}
            </p>
            {availableHandoffCounters.length === 0 ? (
              <div className="p-3 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-[12.5px]">
                {isHi
                  ? 'इस सेवा के लिए कोई खाली सक्रिय गंतव्य काउंटर उपलब्ध नहीं है। हैंड ऑफ़ से पहले कोई अन्य काउंटर खोलें या मुक्त करें।'
                  : 'No unoccupied active destination counters are available for this service. Open or free another counter before handing off.'}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="handoff-dest-select" className="block text-xs font-semibold">
                    {isHi ? 'गंतव्य काउंटर *' : 'Destination counter *'}
                  </label>
                  <select
                    id="handoff-dest-select"
                    value={handoffCounterId}
                    onChange={(e) => setHandoffCounterId(e.target.value)}
                    className={`${partnerSelect} w-full h-[38px]`}
                  >
                    <option value="">
                      {isHi ? '-- गंतव्य काउंटर चुनें --' : '-- Select destination counter --'}
                    </option>
                    {availableHandoffCounters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.assigned_operator ? ` (${c.assigned_operator.user_full_name})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="handoff-reason-input" className="block text-xs font-semibold">
                    {pt('Reason')}
                  </label>
                  <input
                    id="handoff-reason-input"
                    type="text"
                    value={handoffReason}
                    onChange={(e) => setHandoffReason(e.target.value)}
                    placeholder={
                      isHi
                        ? 'उदा. काउंटर को रखरखाव में भेजा जा रहा है'
                        : 'e.g. Moving counter into maintenance'
                    }
                    className={partnerInput}
                  />
                </div>
              </div>
            )}
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setHandoffTarget(null)}
                className={partnerBtnSm}
              >
                {pt('Cancel')}
              </button>
              <button
                id="btn-confirm-handoff"
                type="button"
                disabled={mutating || !handoffCounterId}
                onClick={handleConfirmHandoff}
                className={partnerBtn}
              >
                {isHi ? 'हैंड ऑफ़ की पुष्टि करें' : 'Confirm handoff'}
              </button>
            </div>
          </div>
        )}
      </Dialog>

    </div>
  )
}
