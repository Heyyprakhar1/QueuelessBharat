import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import {
  fetchAdminFacilities,
  fetchAdminFacility,
  reviewAdminFacility,
} from '../api/adminDirectory'
import { ApiError } from '../api/client'
import { isDevSimulationAllowed } from '../api/directory'
import {
  CtrlIcon,
  ctrlBtn,
  ctrlBtnPrimary,
  ctrlInput,
  ctrlSelect,
  formatLabel,
  formatShortDate,
  isSafeHttpUrl,
  Panel,
  PartnershipBadge,
  ProvenanceBadgeCtrl,
  PublicationBadge,
  SectionEmpty,
  SectionError,
  SectionLoading,
  VerificationBadge,
} from '../components/control/ControlPrimitives'
import { Dialog } from '../components/ui'
import { useControlToast } from '../context/ControlToastContext'
import { WORKSPACE_COPY, useLanguage, usePortalText } from '../i18n'
import type { AdminFacility } from '../types/adminDirectory'
import type { VerificationStatus } from '../types/directory'
import { parseExplicitFacilityParam } from '../utils/facilityParam'

const PAGE_SIZE = 20

type ReviewSelectionState =
  | 'idle'
  | 'resolving'
  | 'resolved'
  | 'invalid'
  | 'unavailable'
  | 'forbidden'
  | 'error'

type UnavailableReason = 'not_found' | 'archived' | 'scope_mismatch' | null

function isUuidLike(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : err instanceof Error && err.name === 'AbortError'
}

export const ControlReviewsPage: React.FC = () => {
  const { language } = useLanguage()
  const { pt, isHi } = usePortalText()
  const wc = WORKSPACE_COPY[language].control.pages
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const { notify } = useControlToast()
  const devSimulationEnabled = isDevSimulationAllowed()
  const isSimulatedScope = devSimulationEnabled && searchParams.get('scope') === 'simulated'

  const explicitParam = useMemo(
    () => parseExplicitFacilityParam(location.search),
    [location.search]
  )

  const initialOffset = Math.max(0, Number.parseInt(searchParams.get('offset') || '0', 10) || 0)
  const initialQuery = searchParams.get('q') || ''
  const initialStatusFilter = (searchParams.get('status') || '') as VerificationStatus | ''

  const [items, setItems] = useState<AdminFacility[]>([])
  const [total, setTotal] = useState(0)
  const [offset, setOffset] = useState(initialOffset)
  const [searchInput, setSearchInput] = useState(initialQuery)
  const [activeQuery, setActiveQuery] = useState(initialQuery)
  const [statusFilter, setStatusFilter] = useState<VerificationStatus | ''>(initialStatusFilter)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [directFacility, setDirectFacility] = useState<AdminFacility | null>(null)
  const [directStatus, setDirectStatus] = useState<
    'idle' | 'loading' | 'loaded' | 'not_found' | 'forbidden' | 'error'
  >('idle')
  const [directError, setDirectError] = useState<string | null>(null)

  const [decision, setDecision] = useState<VerificationStatus>('in_review')
  const [srcTitle, setSrcTitle] = useState('')
  const [srcUrl, setSrcUrl] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [conflictDetected, setConflictDetected] = useState(false)
  const [formExpectedUpdatedAt, setFormExpectedUpdatedAt] = useState<string | null>(null)
  const [formOwnerId, setFormOwnerId] = useState<string | null>(null)
  const [reloadingLatest, setReloadingLatest] = useState(false)
  const [confirmSnapshot, setConfirmSnapshot] = useState<{
    facilityId: string
    facilityName: string
    city: string
    state: string
    dataProvenance: string
    currentStatus: string
    nextStatus: VerificationStatus
    sourceTitle: string
    sourceUrl: string
    note: string
    expectedUpdatedAt: string
    isSimulatedScope: boolean
    selectionGen: number
  } | null>(null)

  const queueSeqRef = useRef(0)
  const directSeqRef = useRef(0)
  const recoverySeqRef = useRef(0)
  const recoveryAbortRef = useRef<AbortController | null>(null)
  const selectionGenRef = useRef(0)
  const mountedRef = useRef(true)
  const savingRef = useRef(false)
  const dirtyRef = useRef(false)
  const initializedForIdRef = useRef<string | null>(null)
  const activeScopeRef = useRef(isSimulatedScope)
  const activeTargetIdRef = useRef<string>('')
  activeScopeRef.current = isSimulatedScope

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      selectionGenRef.current += 1
      recoverySeqRef.current += 1
      recoveryAbortRef.current?.abort()
    }
  }, [])

  const resetFormForFacility = useCallback((fac: AdminFacility | null) => {
    dirtyRef.current = false
    setConfirmSnapshot(null)
    setConflictDetected(false)
    setSaveError(null)
    setReloadingLatest(false)
    recoverySeqRef.current += 1
    recoveryAbortRef.current?.abort()
    recoveryAbortRef.current = null
    if (!fac) {
      initializedForIdRef.current = null
      setFormOwnerId(null)
      setFormExpectedUpdatedAt(null)
      setDecision('in_review')
      setSrcTitle('')
      setSrcUrl('')
      setNote('')
      return
    }
    initializedForIdRef.current = fac.id
    setFormOwnerId(fac.id)
    setFormExpectedUpdatedAt(fac.updated_at || null)
    setDecision(fac.verification_status as VerificationStatus)
    setSrcTitle(fac.source_title || '')
    setSrcUrl(fac.source_url || '')
    setNote('')
  }, [])

  const loadQueue = useCallback(
    (signal?: AbortSignal) => {
      const seq = ++queueSeqRef.current
      setLoading(true)
      setError(null)
      fetchAdminFacilities(
        isSimulatedScope
          ? {
              include_archived: false,
              include_simulated: true,
              data_provenance: 'simulated',
              q: activeQuery.trim() || undefined,
              verification_status: statusFilter || undefined,
              limit: PAGE_SIZE,
              offset,
            }
          : {
              include_archived: false,
              include_simulated: false,
              q: activeQuery.trim() || undefined,
              verification_status: statusFilter || undefined,
              limit: PAGE_SIZE,
              offset,
            },
        signal
      )
        .then((res) => {
          if (signal?.aborted || seq !== queueSeqRef.current) return
          if (res.total > 0 && offset >= res.total) {
            const lastValidOffset = Math.max(0, Math.floor((res.total - 1) / PAGE_SIZE) * PAGE_SIZE)
            setOffset(lastValidOffset)
            return
          }
          setItems(res.items)
          setTotal(res.total)
        })
        .catch((err) => {
          if (signal?.aborted || isAbortError(err) || seq !== queueSeqRef.current) return
          setError(
            err instanceof Error
              ? err.message
              : isHi
                ? 'समीक्षा कतार लोड नहीं हो सकी'
                : 'Unable to load queue'
          )
        })
        .finally(() => {
          if (!signal?.aborted && seq === queueSeqRef.current) setLoading(false)
        })
    },
    [isSimulatedScope, activeQuery, statusFilter, offset, isHi]
  )

  useEffect(() => {
    document.title = isHi
      ? 'सत्यापन कतार — कंट्रोल सेंटर — QueuelessBharat'
      : 'Verification Queue — Startup Control Center — QueuelessBharat'
  }, [isHi])

  useEffect(() => {
    const controller = new AbortController()
    loadQueue(controller.signal)
    return () => controller.abort()
  }, [loadQueue])

  // Debounce search input cleanly and reset offset to 0 on new searches.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (searchInput.trim() !== activeQuery.trim()) {
        setActiveQuery(searchInput.trim())
        setOffset(0)
      }
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchInput, activeQuery])

  // Resolve explicit valid `?facility=<id>` directly if absent from the current page.
  const listMatch = useMemo(() => {
    if (!explicitParam.present) return items[0] ?? null
    if (explicitParam.malformed) return null
    return items.find((f) => f.id === explicitParam.id) ?? null
  }, [explicitParam, items])

  const needsDirectFetch = Boolean(
    explicitParam.present &&
      !explicitParam.malformed &&
      isUuidLike(explicitParam.id) &&
      !listMatch &&
      !loading
  )

  const loadDirectFacility = useCallback(
    (facilityId: string, signal?: AbortSignal) => {
      const seq = ++directSeqRef.current
      setDirectStatus('loading')
      setDirectError(null)
      setDirectFacility(null)
      fetchAdminFacility(facilityId, signal)
        .then((fac) => {
          if (signal?.aborted || seq !== directSeqRef.current) return
          setDirectFacility(fac)
          setDirectStatus('loaded')
        })
        .catch((err) => {
          if (signal?.aborted || isAbortError(err) || seq !== directSeqRef.current) return
          if (err instanceof ApiError) {
            if (err.status === 404 || err.status === 422) {
              setDirectStatus('not_found')
              return
            }
            if (err.status === 403 || err.status === 401) {
              setDirectStatus('forbidden')
              return
            }
          }
          setDirectStatus('error')
          setDirectError(
            err instanceof Error
              ? err.message
              : isHi
                ? 'केंद्र विवरण लोड नहीं हो सका'
                : 'Unable to load requested facility'
          )
        })
    },
    [isHi]
  )

  useEffect(() => {
    if (!explicitParam.present || explicitParam.malformed || listMatch) {
      directSeqRef.current += 1
      setDirectFacility(null)
      setDirectStatus('idle')
      setDirectError(null)
      return
    }
    if (!isUuidLike(explicitParam.id)) {
      directSeqRef.current += 1
      setDirectFacility(null)
      setDirectStatus('idle')
      setDirectError(null)
      return
    }
    if (!needsDirectFetch) return
    const controller = new AbortController()
    loadDirectFacility(explicitParam.id, controller.signal)
    return () => controller.abort()
  }, [explicitParam, listMatch, needsDirectFetch, loadDirectFacility])

  // Derive authoritative selection state model (NEVER substitutes items[0] for explicit target).
  const { selectionState, selected, unavailableReason } = useMemo<{
    selectionState: ReviewSelectionState
    selected: AdminFacility | null
    unavailableReason: UnavailableReason
  }>(() => {
    if (explicitParam.present) {
      if (explicitParam.malformed || !isUuidLike(explicitParam.id)) {
        return { selectionState: 'invalid', selected: null, unavailableReason: null }
      }
      if (listMatch) {
        if (listMatch.is_archived) {
          return { selectionState: 'unavailable', selected: null, unavailableReason: 'archived' }
        }
        const scopeMismatch = isSimulatedScope
          ? listMatch.data_provenance !== 'simulated'
          : listMatch.data_provenance === 'simulated'
        if (scopeMismatch) {
          return {
            selectionState: 'unavailable',
            selected: null,
            unavailableReason: 'scope_mismatch',
          }
        }
        return { selectionState: 'resolved', selected: listMatch, unavailableReason: null }
      }
      if (loading || directStatus === 'loading' || (needsDirectFetch && directStatus === 'idle')) {
        return { selectionState: 'resolving', selected: null, unavailableReason: null }
      }
      if (directStatus === 'forbidden') {
        return { selectionState: 'forbidden', selected: null, unavailableReason: null }
      }
      if (directStatus === 'not_found') {
        return { selectionState: 'unavailable', selected: null, unavailableReason: 'not_found' }
      }
      if (directStatus === 'error') {
        return { selectionState: 'error', selected: null, unavailableReason: null }
      }
      if (directStatus === 'loaded' && directFacility && directFacility.id === explicitParam.id) {
        if (directFacility.is_archived) {
          return { selectionState: 'unavailable', selected: null, unavailableReason: 'archived' }
        }
        const scopeMismatch = isSimulatedScope
          ? directFacility.data_provenance !== 'simulated'
          : directFacility.data_provenance === 'simulated'
        if (scopeMismatch) {
          return {
            selectionState: 'unavailable',
            selected: null,
            unavailableReason: 'scope_mismatch',
          }
        }
        return { selectionState: 'resolved', selected: directFacility, unavailableReason: null }
      }
      return { selectionState: 'unavailable', selected: null, unavailableReason: 'not_found' }
    }

    if (loading) {
      return { selectionState: 'resolving', selected: null, unavailableReason: null }
    }
    if (!items.length) {
      return { selectionState: 'idle', selected: null, unavailableReason: null }
    }
    return { selectionState: 'resolved', selected: items[0], unavailableReason: null }
  }, [
    explicitParam,
    listMatch,
    loading,
    items,
    directStatus,
    needsDirectFetch,
    directFacility,
    isSimulatedScope,
  ])

  activeTargetIdRef.current = selectionState === 'resolved' && selected ? selected.id : ''

  // Track selection generation so delayed A responses cannot overwrite A -> B -> A state.
  const prevTargetKeyRef = useRef<string>('')
  useEffect(() => {
    const key = `${isSimulatedScope ? 'sim' : 'real'}:${selectionState === 'resolved' && selected ? selected.id : ''}`
    if (prevTargetKeyRef.current !== key) {
      prevTargetKeyRef.current = key
      selectionGenRef.current += 1
      recoverySeqRef.current += 1
      recoveryAbortRef.current?.abort()
      recoveryAbortRef.current = null
      setReloadingLatest(false)
      setConfirmSnapshot(null)
    }
  }, [isSimulatedScope, selectionState, selected])

  // Synchronize form strictly with the resolved facility ID.
  // - Switching to a different facility ALWAYS resets form & clears dirty/error/conflict state.
  // - Re-fetching the exact same facility NEVER wipes unsaved user edits.
  useEffect(() => {
    if (selectionState !== 'resolved' || !selected) {
      if (initializedForIdRef.current !== null) {
        resetFormForFacility(null)
      }
      return
    }
    if (initializedForIdRef.current === selected.id) {
      // Only update optimistic concurrency token automatically when user has no unsaved edits.
      if (!dirtyRef.current && selected.updated_at && selected.updated_at !== formExpectedUpdatedAt) {
        setFormExpectedUpdatedAt(selected.updated_at)
        setDecision(selected.verification_status as VerificationStatus)
        setSrcTitle(selected.source_title || '')
        setSrcUrl(selected.source_url || '')
      }
      return
    }
    resetFormForFacility(selected)
  }, [selectionState, selected, resetFormForFacility, formExpectedUpdatedAt])

  const switchScope = (scope: 'real' | 'simulated') => {
    const next = new URLSearchParams()
    if (scope === 'simulated' && devSimulationEnabled) {
      next.set('scope', 'simulated')
    }
    setOffset(0)
    setSearchInput('')
    setActiveQuery('')
    setStatusFilter('')
    resetFormForFacility(null)
    setSearchParams(next)
  }

  const selectFacility = (id: string) => {
    if (id === selected?.id && explicitParam.present && explicitParam.id === id) return
    const next = new URLSearchParams(searchParams)
    next.delete('facility')
    next.set('facility', id)
    if (!devSimulationEnabled) next.delete('scope')
    setSearchParams(next)
  }

  const clearExplicitSelection = () => {
    const next = new URLSearchParams(searchParams)
    next.delete('facility')
    setSearchParams(next, { replace: true })
  }

  const reloadLatestSelected = () => {
    const targetId = selected?.id || (explicitParam.present ? explicitParam.id : '')
    if (!targetId || !isUuidLike(targetId)) {
      loadQueue()
      return
    }
    const capturedGen = selectionGenRef.current
    const capturedScope = isSimulatedScope
    const seq = ++recoverySeqRef.current
    recoveryAbortRef.current?.abort()
    const controller = new AbortController()
    recoveryAbortRef.current = controller
    setReloadingLatest(true)

    fetchAdminFacility(targetId, controller.signal)
      .then((fresh) => {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== recoverySeqRef.current ||
          selectionGenRef.current !== capturedGen ||
          activeTargetIdRef.current !== targetId ||
          activeScopeRef.current !== capturedScope
        ) {
          return
        }
        setItems((prev) => prev.map((f) => (f.id === fresh.id ? fresh : f)))
        if (directFacility?.id === fresh.id) {
          setDirectFacility(fresh)
        }
        if (fresh.is_archived) {
          setSaveError(
            isHi
              ? 'यह केंद्र संग्रहीत किया जा चुका है और इसकी समीक्षा नहीं की जा सकती।'
              : 'This facility has been archived and can no longer be reviewed.'
          )
          return
        }
        resetFormForFacility(fresh)
      })
      .catch((err) => {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          isAbortError(err) ||
          seq !== recoverySeqRef.current ||
          selectionGenRef.current !== capturedGen ||
          activeTargetIdRef.current !== targetId ||
          activeScopeRef.current !== capturedScope
        ) {
          return
        }
        // Preserve recoverable local draft on failed recovery!
        setSaveError(
          err instanceof Error
            ? err.message
            : isHi
              ? 'नवीनतम विवरण लोड नहीं हो सका। आपका ड्राफ़्ट सुरक्षित है।'
              : 'Unable to reload latest facility record. Your draft is preserved.'
        )
      })
      .finally(() => {
        if (
          mountedRef.current &&
          seq === recoverySeqRef.current &&
          recoveryAbortRef.current === controller
        ) {
          recoveryAbortRef.current = null
          setReloadingLatest(false)
        }
      })
  }

  const requestReviewConfirmation = (e: React.FormEvent) => {
    e.preventDefault()
    if (savingRef.current) return
    if (selectionState !== 'resolved' || !selected) return
    if (formOwnerId !== selected.id) return
    if (selected.is_archived) return
    if (!formExpectedUpdatedAt) {
      setSaveError(
        isHi
          ? 'केंद्र का संस्करण समय उपलब्ध नहीं है। कृपया नवीनतम विवरण पुनः लोड करें।'
          : 'Facility version timestamp is unavailable. Please reload the latest record.'
      )
      return
    }
    if (explicitParam.present && (explicitParam.malformed || explicitParam.id !== selected.id)) {
      return
    }
    const scopeMismatch = isSimulatedScope
      ? selected.data_provenance !== 'simulated'
      : selected.data_provenance === 'simulated'
    if (scopeMismatch) return

    setSaveError(null)
    setConfirmSnapshot({
      facilityId: selected.id,
      facilityName: selected.name,
      city: selected.city,
      state: selected.state,
      dataProvenance: selected.data_provenance,
      currentStatus: selected.verification_status,
      nextStatus: decision,
      sourceTitle: srcTitle.trim(),
      sourceUrl: srcUrl.trim(),
      note: note.trim(),
      expectedUpdatedAt: formExpectedUpdatedAt,
      isSimulatedScope,
      selectionGen: selectionGenRef.current,
    })
  }

  const confirmAndSubmitReview = async () => {
    const snap = confirmSnapshot
    if (!snap || savingRef.current) return
    // Revalidate all invariants against the exact snapshot captured when dialog opened.
    if (
      selectionState !== 'resolved' ||
      !selected ||
      selected.id !== snap.facilityId ||
      formOwnerId !== snap.facilityId ||
      selected.is_archived ||
      activeScopeRef.current !== snap.isSimulatedScope ||
      selectionGenRef.current !== snap.selectionGen ||
      formExpectedUpdatedAt !== snap.expectedUpdatedAt
    ) {
      setConfirmSnapshot(null)
      setSaveError(
        isHi
          ? 'पुष्टि के दौरान केंद्र या फ़ॉर्म बदल गया। कृपया विवरण दोबारा जाँचें।'
          : 'Facility selection or form changed while confirmation was open. Please review again.'
      )
      return
    }
    const expectedScope = snap.isSimulatedScope
    const targetId = snap.facilityId
    const targetName = snap.facilityName
    const targetCity = snap.city
    const capturedGen = snap.selectionGen
    const scopeLabel = expectedScope
      ? isHi
        ? 'सिमुलेटेड'
        : 'simulated'
      : isHi
        ? 'वास्तविक'
        : 'real'

    savingRef.current = true
    setSaving(true)
    setSaveError(null)
    setConflictDetected(false)
    try {
      const updated = await reviewAdminFacility(targetId, {
        verification_status: snap.nextStatus,
        source_title: snap.sourceTitle || null,
        source_url: snap.sourceUrl || null,
        note: snap.note || null,
        expected_updated_at: snap.expectedUpdatedAt,
      })

      setItems((prev) => prev.map((f) => (f.id === updated.id ? updated : f)))
      setDirectFacility((prev) => (prev && prev.id === updated.id ? updated : prev))

      if (
        mountedRef.current &&
        activeTargetIdRef.current === targetId &&
        activeScopeRef.current === expectedScope &&
        selectionGenRef.current === capturedGen
      ) {
        resetFormForFacility(updated)
      }

      notify(
        isHi
          ? `"${updated.name}" (${updated.city}, ${scopeLabel}) के लिए समीक्षा (${formatLabel(updated.verification_status)}) दर्ज की गई।`
          : `Recorded review (${formatLabel(updated.verification_status)}) for "${updated.name}" (${updated.city}, ${scopeLabel}).`
      )
    } catch (err) {
      setConfirmSnapshot(null)
      if (
        !mountedRef.current ||
        activeTargetIdRef.current !== targetId ||
        activeScopeRef.current !== expectedScope ||
        selectionGenRef.current !== capturedGen
      ) {
        return
      }
      if (err instanceof ApiError && err.status === 409) {
        setConflictDetected(true)
        setSaveError(
          isHi
            ? `यह केंद्र (${targetName}, ${targetCity}) किसी अन्य समीक्षक द्वारा अपडेट कर दिया गया है। आपका ड्राफ़्ट सुरक्षित है — सहेजने से पहले नवीनतम विवरण लोड करें।`
            : `This facility (${targetName}, ${targetCity}) was updated by another reviewer. Your draft is preserved — reload the latest record before saving.`
        )
        return
      }
      setSaveError(
        err instanceof Error
          ? err.message
          : isHi
            ? 'समीक्षा निर्णय दर्ज नहीं हो सका'
            : 'Unable to record review decision'
      )
    } finally {
      savingRef.current = false
      if (mountedRef.current) setSaving(false)
    }
  }

  const pageStart = total === 0 ? 0 : offset + 1
  const pageEnd = Math.min(offset + items.length, total)
  const hasPrev = offset > 0
  const hasNext = offset + PAGE_SIZE < total

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.025em] text-[var(--qb-text)]">
            {wc.reviewsTitle}
          </h1>
          <p className="text-[13px] text-[var(--qb-text-muted)] mt-1">
            {wc.reviewsSubtitle}
          </p>
        </div>

        {devSimulationEnabled && (
          <div
            role="tablist"
            aria-label={isHi ? 'समीक्षा कतार डेटासेट' : 'Review queue dataset scope'}
            className="inline-flex p-0.5 rounded-[8px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface-subtle)]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!isSimulatedScope}
              onClick={() => switchScope('real')}
              className={`px-3 h-7 rounded-[6px] text-xs font-medium cursor-pointer transition-colors ${
                !isSimulatedScope
                  ? 'bg-[var(--qb-surface)] text-[var(--qb-text)] shadow-xs font-semibold'
                  : 'text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)]'
              }`}
            >
              {pt('Real queue')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isSimulatedScope}
              onClick={() => switchScope('simulated')}
              className={`px-3 h-7 rounded-[6px] text-xs font-medium cursor-pointer transition-colors ${
                isSimulatedScope
                  ? 'bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)] border border-[var(--qb-warn-line)] font-semibold'
                  : 'text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)]'
              }`}
            >
              {pt('Simulated fixtures (dev)')}
            </button>
          </div>
        )}
      </div>

      {isSimulatedScope && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-[12.5px] flex items-start gap-2.5"
        >
          <span className="mt-0.5 shrink-0">{CtrlIcon.alert('w-4 h-4')}</span>
          <span>
            <strong>{pt('Development-only preview:')}</strong>{' '}
            {isHi
              ? 'वास्तविक आँकड़ों से अलग रखे गए सिमुलेटेड रिकॉर्ड देखे जा रहे हैं। इन्हें सत्यापित वास्तविक सूची या लाइव कतार में नहीं बदला जा सकता।'
              : 'Viewing simulated fixtures isolated from real operational metrics. Simulated records cannot be marked as verified real-world listings or enabled for live queues.'}
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[360px_minmax(0,1fr)] gap-4 items-start">
        <Panel className="overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--qb-border)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold">
                {isSimulatedScope
                  ? isHi
                    ? 'सिमुलेटेड रिकॉर्ड'
                    : 'Simulated fixtures'
                  : isHi
                    ? 'वास्तविक केंद्र'
                    : 'Real facilities'}{' '}
                <span className="font-mono-num text-[var(--qb-text-muted)]">({total})</span>
              </h2>
              <button
                type="button"
                onClick={() => loadQueue()}
                className="text-xs font-medium text-[var(--qb-accent)] hover:underline cursor-pointer"
              >
                {pt('Refresh')}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_140px] gap-2">
              <div>
                <label htmlFor="rv-search-input" className="sr-only">
                  {isHi ? 'केंद्र खोजें' : 'Search facilities'}
                </label>
                <input
                  id="rv-search-input"
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={isHi ? 'नाम या पता खोजें…' : 'Search name or address…'}
                  className={`${ctrlInput} h-[34px] text-xs`}
                />
              </div>
              <div>
                <label htmlFor="rv-status-filter" className="sr-only">
                  {isHi ? 'सत्यापन स्थिति' : 'Verification status'}
                </label>
                <select
                  id="rv-status-filter"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as VerificationStatus | '')
                    setOffset(0)
                  }}
                  className={`${ctrlSelect} w-full h-[34px] text-xs`}
                >
                  <option value="">{isHi ? 'सभी स्थितियाँ' : 'All statuses'}</option>
                  <option value="unverified">{pt('Unverified')}</option>
                  <option value="in_review">{pt('In review')}</option>
                  <option value="needs_reverification">{pt('Needs re-review')}</option>
                  <option value="verified">{pt('Verified source')}</option>
                  <option value="rejected">{pt('Rejected')}</option>
                </select>
              </div>
            </div>
          </div>

          {loading ? (
            <SectionLoading label={pt('Loading review queue')} rows={5} />
          ) : error ? (
            <SectionError
              title={pt('Unable to load review queue')}
              message={error}
              onRetry={() => loadQueue()}
            />
          ) : items.length === 0 ? (
            <SectionEmpty
              title={
                activeQuery || statusFilter
                  ? isHi
                    ? 'कोई मिलता-जुलता केंद्र नहीं मिला'
                    : 'No matching facilities'
                  : isSimulatedScope
                    ? isHi
                      ? 'कोई सिमुलेटेड रिकॉर्ड नहीं मिला'
                      : 'No simulated fixtures found'
                    : isHi
                      ? 'सत्यापन कतार में कोई वास्तविक केंद्र नहीं है'
                      : 'No real facilities in verification queue'
              }
              description={
                activeQuery || statusFilter
                  ? isHi
                    ? 'कृपया खोज या फ़िल्टर बदलकर दोबारा देखें।'
                    : 'Try adjusting your search or verification status filter.'
                  : isSimulatedScope
                    ? isHi
                      ? 'इन्हें यहाँ देखने के लिए डेवलपमेंट में सिमुलेटेड रिकॉर्ड बनाएँ।'
                      : 'Create or seed simulated fixtures in development to inspect them here.'
                    : isHi
                      ? 'सत्यापन कतार भरने के लिए एक नया ड्राफ़्ट केंद्र जोड़ें।'
                      : 'Create a real draft facility to populate the verification queue.'
              }
            />
          ) : (
            <>
              <div className="max-h-[520px] overflow-y-auto divide-y divide-[var(--qb-border)]">
                {items.map((f) => {
                  const active = selectionState === 'resolved' && selected?.id === f.id
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => selectFacility(f.id)}
                      className={`w-full text-left px-4 py-3 space-y-1.5 cursor-pointer transition-colors ${
                        active
                          ? 'bg-[var(--qb-accent-soft)] shadow-[inset_3px_0_0_var(--qb-accent)]'
                          : 'hover:bg-[var(--qb-surface-subtle)]/40'
                      }`}
                    >
                      <div className="text-[13px] font-semibold text-[var(--qb-text)] leading-snug">
                        {f.name}
                      </div>
                      <div className="text-[11px] text-[var(--qb-text-muted)]">
                        {f.city}, {f.state}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <VerificationBadge status={f.verification_status} />
                        <PublicationBadge status={f.publication_status} isArchived={f.is_archived} />
                        {f.data_provenance === 'simulated' && (
                          <ProvenanceBadgeCtrl status={f.data_provenance} />
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>

              <div className="px-4 py-2.5 border-t border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--qb-text-muted)]">
                <span data-testid="review-page-range" className="tabular-nums">
                  {isHi
                    ? `${pageStart}–${pageEnd} / ${total} दिखाए जा रहे हैं`
                    : `Showing ${pageStart}–${pageEnd} of ${total}`}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="btn-review-prev"
                    disabled={!hasPrev}
                    onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
                    className={`${ctrlBtn} h-7 px-2.5 text-xs disabled:opacity-45`}
                  >
                    {pt('Previous')}
                  </button>
                  <button
                    type="button"
                    data-testid="btn-review-next"
                    disabled={!hasNext}
                    onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
                    className={`${ctrlBtn} h-7 px-2.5 text-xs disabled:opacity-45`}
                  >
                    {pt('Next')}
                  </button>
                </div>
              </div>
            </>
          )}
        </Panel>

        <Panel>
          {selectionState === 'resolving' && (
            <div data-testid="review-selection-resolving">
              <SectionLoading
                label={isHi ? 'चुना हुआ केंद्र लोड हो रहा है…' : 'Resolving selected facility…'}
                rows={4}
              />
            </div>
          )}

          {selectionState === 'invalid' && (
            <div data-testid="review-selection-invalid" className="p-6 space-y-3">
              <div className="p-4 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-sm space-y-1.5">
                <div className="font-semibold">
                  {isHi ? 'अमान्य केंद्र चयन' : 'Invalid facility reference'}
                </div>
                <p className="text-xs leading-relaxed">
                  {explicitParam.errorCode === 'conflict'
                    ? isHi
                      ? 'URL में एक से अधिक अलग केंद्र ID दिए गए हैं। सुरक्षा के लिए समीक्षा फ़ॉर्म बंद रखा गया है।'
                      : 'Multiple conflicting facility IDs were supplied in the URL. The review form is blocked to prevent unintended updates.'
                    : isHi
                      ? 'अनुरोधित केंद्र पहचानकर्ता अमान्य या अधूरा है। सुरक्षा के लिए किसी अन्य केंद्र को अपने आप नहीं चुना गया है।'
                      : 'The requested facility identifier is empty or malformed. No other facility has been selected automatically.'}
                </p>
              </div>
              <button
                type="button"
                data-testid="btn-review-recover"
                onClick={clearExplicitSelection}
                className={ctrlBtn}
              >
                {isHi ? 'दूसरा केंद्र चुनें' : 'Select another center'}
              </button>
            </div>
          )}

          {selectionState === 'unavailable' && (
            <div data-testid="review-selection-unavailable" className="p-6 space-y-3">
              <div className="p-4 rounded-lg bg-[var(--qb-warn-bg)] border border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-sm space-y-1.5">
                <div className="font-semibold">
                  {unavailableReason === 'archived'
                    ? isHi
                      ? 'केंद्र संग्रहीत (Archived) है'
                      : 'Facility is archived'
                    : unavailableReason === 'scope_mismatch'
                      ? isHi
                        ? 'यह केंद्र चुने हुए डेटासेट में उपलब्ध नहीं है'
                        : 'Facility does not match the active dataset scope'
                      : isHi
                        ? 'अनुरोधित केंद्र उपलब्ध नहीं है'
                        : 'Requested facility is unavailable'}
                </div>
                <p className="text-xs leading-relaxed">
                  {unavailableReason === 'archived'
                    ? isHi
                      ? 'संग्रहीत केंद्र की समीक्षा नहीं की जा सकती। सुरक्षा के लिए समीक्षा फ़ॉर्म बंद है।'
                      : 'Archived facilities cannot be reviewed here. The review form is disabled and no substitute facility has been selected.'
                    : unavailableReason === 'scope_mismatch'
                      ? isHi
                        ? 'वास्तविक और सिमुलेटेड रिकॉर्ड अलग रखे गए हैं। गलत अपडेट रोकने के लिए समीक्षा फ़ॉर्म बंद है।'
                        : 'Real and simulated records are strictly separated. The review form is blocked rather than switching scopes automatically.'
                      : isHi
                        ? 'यह केंद्र हटाया जा चुका है या मौजूद नहीं है। सुरक्षा के लिए किसी अन्य केंद्र को नहीं चुना गया है।'
                        : 'This facility was removed or could not be found. No other facility has been substituted automatically.'}
                </p>
              </div>
              <button
                type="button"
                data-testid="btn-review-recover"
                onClick={clearExplicitSelection}
                className={ctrlBtn}
              >
                {isHi ? 'दूसरा केंद्र चुनें' : 'Select another center'}
              </button>
            </div>
          )}

          {selectionState === 'forbidden' && (
            <div data-testid="review-selection-forbidden" className="p-6 space-y-3">
              <div className="p-4 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-sm space-y-1.5">
                <div className="font-semibold">
                  {isHi ? 'इस केंद्र की समीक्षा की अनुमति नहीं है' : 'Access denied for requested facility'}
                </div>
                <p className="text-xs leading-relaxed">
                  {isHi
                    ? 'आपके पास इस केंद्र का विवरण देखने या समीक्षा करने की अनुमति नहीं है।'
                    : 'Your account does not have permission to view or review the requested facility.'}
                </p>
              </div>
              <button
                type="button"
                data-testid="btn-review-recover"
                onClick={clearExplicitSelection}
                className={ctrlBtn}
              >
                {isHi ? 'दूसरा केंद्र चुनें' : 'Select another center'}
              </button>
            </div>
          )}

          {selectionState === 'error' && (
            <div data-testid="review-selection-error">
              <SectionError
                title={isHi ? 'केंद्र विवरण लोड नहीं हो सका' : 'Unable to load requested facility'}
                message={directError || (isHi ? 'कृपया पुनः प्रयास करें।' : 'Please try again.')}
                onRetry={() => {
                  if (explicitParam.present && isUuidLike(explicitParam.id)) {
                    loadDirectFacility(explicitParam.id)
                  } else {
                    loadQueue()
                  }
                }}
              />
            </div>
          )}

          {selectionState === 'idle' && (
            <SectionEmpty
              title={isHi ? 'समीक्षा के लिए कोई केंद्र उपलब्ध नहीं' : 'No facility selected'}
              description={
                isHi
                  ? 'समीक्षा शुरू करने के लिए सूची से एक केंद्र चुनें।'
                  : 'Select a facility from the queue to inspect its verification details.'
              }
            />
          )}

          {selectionState === 'resolved' && selected && (
            <>
              <div className="px-5 py-3.5 border-b border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-[15px] font-semibold text-[var(--qb-text)] truncate">
                    {selected.name}
                  </h2>
                  <p className="text-xs text-[var(--qb-text-muted)]">
                    {selected.city}, {selected.state}
                  </p>
                </div>
                <ProvenanceBadgeCtrl status={selected.data_provenance} />
              </div>

              <div className="p-5 space-y-5">
                <dl className="grid grid-cols-1 sm:grid-cols-[140px_1fr] gap-y-2.5 gap-x-4 text-[13px]">
                  <dt className="text-[var(--qb-text-muted)]">
                    {isHi ? 'स्रोत शीर्षक' : 'Source title'}
                  </dt>
                  <dd>{selected.source_title || (isHi ? 'अनुपलब्ध' : 'Missing')}</dd>
                  <dt className="text-[var(--qb-text-muted)]">
                    {isHi ? 'स्रोत लिंक' : 'Source link'}
                  </dt>
                  <dd className="break-all">
                    {isSafeHttpUrl(selected.source_url) ? (
                      <a
                        href={selected.source_url!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[var(--qb-accent)] hover:underline inline-flex items-center gap-1"
                      >
                        <span>{selected.source_url}</span>
                        {CtrlIcon.ext()}
                      </a>
                    ) : (
                      <span className="text-[var(--qb-text-muted)]">{pt('Not provided')}</span>
                    )}
                  </dd>
                  <dt className="text-[var(--qb-text-muted)]">
                    {isHi ? 'वर्तमान स्थिति' : 'Current status'}
                  </dt>
                  <dd>
                    <VerificationBadge status={selected.verification_status} />
                  </dd>
                  <dt className="text-[var(--qb-text-muted)]">{pt('Partnership')}</dt>
                  <dd>
                    <PartnershipBadge status={selected.partnership_status} />
                  </dd>
                  <dt className="text-[var(--qb-text-muted)]">{pt('Last reviewed')}</dt>
                  <dd className="font-mono-num">{formatShortDate(selected.last_verified_at)}</dd>
                </dl>

                <form
                  onSubmit={requestReviewConfirmation}
                  className="pt-4 border-t border-[var(--qb-border)] space-y-3.5"
                >
                  {saveError && (
                    <div
                      role="alert"
                      data-testid={conflictDetected ? 'review-conflict-banner' : 'review-save-error'}
                      className="p-3 rounded-lg bg-[var(--qb-err-bg)] border border-[var(--qb-err-line)] text-[var(--qb-err-ink)] text-xs space-y-2"
                    >
                      <p>{saveError}</p>
                      {conflictDetected && (
                        <button
                          type="button"
                          data-testid="btn-reload-latest-review"
                          disabled={reloadingLatest}
                          onClick={reloadLatestSelected}
                          className={`${ctrlBtn} h-7 px-2.5 text-xs disabled:opacity-50`}
                        >
                          {reloadingLatest
                            ? isHi
                              ? 'लोड हो रहा है…'
                              : 'Reloading…'
                            : isHi
                              ? 'नवीनतम विवरण लोड करें'
                              : 'Reload latest record'}
                        </button>
                      )}
                    </div>
                  )}

                  {selected.data_provenance === 'simulated' && (
                    <p className="text-xs text-[var(--qb-warn-ink)]">
                      {isHi
                        ? 'सिमुलेटेड रिकॉर्ड को सत्यापित वास्तविक केंद्र के रूप में चिह्नित नहीं किया जा सकता।'
                        : 'Simulated fixtures cannot be marked as verified real-world listings.'}
                    </p>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    <div className="space-y-1">
                      <label htmlFor="rv-decision" className="block text-[12.5px] font-semibold">
                        {isHi ? 'निर्णय' : 'Decision'}
                      </label>
                      <select
                        id="rv-decision"
                        value={decision}
                        onChange={(e) => {
                          dirtyRef.current = true
                          setConfirmSnapshot(null)
                          setDecision(e.target.value as VerificationStatus)
                        }}
                        className={`${ctrlSelect} w-full h-[38px]`}
                      >
                        <option value="in_review">{pt('In review')}</option>
                        <option
                          value="verified"
                          disabled={selected.data_provenance === 'simulated'}
                        >
                          {pt('Verified source')}
                          {selected.data_provenance === 'simulated'
                            ? isHi
                              ? ' (सिमुलेटेड के लिए अवरुद्ध)'
                              : ' (blocked for simulated)'
                            : ''}
                        </option>
                        <option value="needs_reverification">{pt('Needs re-review')}</option>
                        <option value="rejected">{pt('Rejected')}</option>
                        <option value="unverified">{pt('Unverified')}</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="rv-src-title" className="block text-[12.5px] font-semibold">
                        {isHi ? 'स्रोत शीर्षक' : 'Source title'}
                      </label>
                      <input
                        id="rv-src-title"
                        value={srcTitle}
                        onChange={(e) => {
                          dirtyRef.current = true
                          setConfirmSnapshot(null)
                          setSrcTitle(e.target.value)
                        }}
                        className={ctrlInput}
                      />
                    </div>
                    <div className="md:col-span-2 space-y-1">
                      <label htmlFor="rv-src-url" className="block text-[12.5px] font-semibold">
                        {isHi ? 'स्रोत URL' : 'Source URL'}
                      </label>
                      <input
                        id="rv-src-url"
                        value={srcUrl}
                        onChange={(e) => {
                          dirtyRef.current = true
                          setConfirmSnapshot(null)
                          setSrcUrl(e.target.value)
                        }}
                        placeholder="https://..."
                        className={ctrlInput}
                      />
                    </div>
                    <div className="md:col-span-2 space-y-1">
                      <label htmlFor="rv-note" className="block text-[12.5px] font-semibold">
                        {isHi ? 'समीक्षक टिप्पणी' : 'Reviewer note'}
                      </label>
                      <textarea
                        id="rv-note"
                        value={note}
                        onChange={(e) => {
                          dirtyRef.current = true
                          setConfirmSnapshot(null)
                          setNote(e.target.value)
                        }}
                        rows={3}
                        placeholder={
                          isHi
                            ? 'दिए गए स्रोत के विरुद्ध आपने क्या जाँचा, संक्षेप में लिखें…'
                            : 'Summarize what you checked against the cited source…'
                        }
                        className="w-full p-2.5 rounded-[7px] border border-[var(--qb-border-strong)] bg-[var(--qb-surface)] text-[13px] focus:border-[var(--qb-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qb-accent-soft)]"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={saving || formOwnerId !== selected.id}
                      className={ctrlBtnPrimary}
                    >
                      {saving
                        ? isHi
                          ? 'सहेजा जा रहा है…'
                          : 'Saving…'
                        : isHi
                          ? 'समीक्षा निर्णय दर्ज करें'
                          : 'Record review decision'}
                    </button>
                  </div>
                </form>
              </div>
            </>
          )}
        </Panel>
      </div>

      <Dialog
        isOpen={Boolean(confirmSnapshot)}
        onClose={() => {
          if (!savingRef.current) setConfirmSnapshot(null)
        }}
        titleId="review-confirm-title"
        maxWidthClass="max-w-lg"
      >
        {confirmSnapshot && (
          <div
            data-testid="review-confirm-dialog"
            className="p-6 space-y-4 bg-[var(--qb-surface)] text-[var(--qb-text)]"
          >
            <h2
              id="review-confirm-title"
              className="font-display text-[17px] font-semibold text-[var(--qb-text)]"
            >
              {isHi ? 'समीक्षा के निर्णय की पुष्टि करें' : 'Confirm review decision'}
            </h2>
            <p className="text-xs leading-relaxed text-[var(--qb-text-secondary)]">
              {isHi
                ? 'कृपया सुनिश्चित करें कि आपने सही केंद्र चुना है। आपका निर्णय समीक्षा इतिहास में दर्ज किया जाएगा।'
                : 'Please confirm that you are reviewing the intended center. This decision will be recorded in the audit history.'}
            </p>

            <dl className="grid grid-cols-1 sm:grid-cols-[130px_1fr] gap-y-2 gap-x-3 text-xs p-3.5 rounded-lg border border-[var(--qb-border)] bg-[var(--qb-surface-subtle)]">
              <dt className="text-[var(--qb-text-muted)]">
                {isHi ? 'केंद्र का नाम' : 'Facility'}
              </dt>
              <dd className="font-semibold text-[var(--qb-text)]">{confirmSnapshot.facilityName}</dd>
              <dt className="text-[var(--qb-text-muted)]">
                {isHi ? 'शहर और राज्य' : 'Location'}
              </dt>
              <dd>
                {confirmSnapshot.city}, {confirmSnapshot.state}
              </dd>
              <dt className="text-[var(--qb-text-muted)]">
                {isHi ? 'रिकॉर्ड का प्रकार' : 'Record type'}
              </dt>
              <dd>
                {confirmSnapshot.dataProvenance === 'simulated'
                  ? isHi
                    ? 'सिमुलेटेड (केवल डेव)'
                    : 'Simulated'
                  : isHi
                    ? 'वास्तविक'
                    : 'Real'}
              </dd>
              <dt className="text-[var(--qb-text-muted)]">
                {isHi ? 'वर्तमान स्थिति' : 'Current status'}
              </dt>
              <dd>{formatLabel(confirmSnapshot.currentStatus)}</dd>
              <dt className="text-[var(--qb-text-muted)]">
                {isHi ? 'नई स्थिति' : 'New status'}
              </dt>
              <dd className="font-semibold text-[var(--qb-accent)]">
                {formatLabel(confirmSnapshot.nextStatus)}
              </dd>
              {confirmSnapshot.sourceTitle && (
                <>
                  <dt className="text-[var(--qb-text-muted)]">
                    {isHi ? 'स्रोत शीर्षक' : 'Source title'}
                  </dt>
                  <dd className="break-words">{confirmSnapshot.sourceTitle}</dd>
                </>
              )}
              {confirmSnapshot.note && (
                <>
                  <dt className="text-[var(--qb-text-muted)]">
                    {isHi ? 'समीक्षक टिप्पणी' : 'Note summary'}
                  </dt>
                  <dd className="break-words">{confirmSnapshot.note}</dd>
                </>
              )}
            </dl>

            <p className="text-[11.5px] text-[var(--qb-text-muted)]">
              {isHi
                ? 'सत्यापन से केंद्र अपने आप प्रकाशित या सक्रिय साझेदार नहीं बनता।'
                : 'Verification does not automatically publish this facility or activate a partnership.'}
            </p>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                data-testid="btn-cancel-review-confirm"
                disabled={saving}
                onClick={() => setConfirmSnapshot(null)}
                className={ctrlBtn}
              >
                {isHi ? 'वापस जाएँ' : 'Go back'}
              </button>
              <button
                type="button"
                data-testid="btn-confirm-review-submit"
                disabled={saving}
                onClick={() => void confirmAndSubmitReview()}
                className={ctrlBtnPrimary}
              >
                {saving
                  ? isHi
                    ? 'सहेजा जा रहा है…'
                    : 'Saving…'
                  : isHi
                    ? 'निर्णय की पुष्टि करें'
                    : 'Confirm decision'}
              </button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  )
}

export default ControlReviewsPage
