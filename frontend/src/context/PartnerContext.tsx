import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type React from 'react'
import { useLocation } from 'react-router-dom'
import { ApiError } from '../api/client'
import { useOptionalLanguage } from '../i18n/LanguageContext'
import { localizeError, localizeSummaryError } from '../i18n/messages'
import { fetchFacilitySummary, fetchOperatorScope } from '../api/operations'
import type { PartnerConnectionState } from '../components/partner/PartnerPrimitives'
import type {
  AdminFacilityOptionSummary,
  AuthorizedFacilityMembershipSummary,
  FacilityOperationalSummaryResponse,
  OperatorLegacyServiceSummary,
  OperatorScopeResponse,
} from '../types/operations'
import { useAppState } from './AppStateContext'

const SELECTED_FACILITY_KEY = 'qb_partner_selected_facility_id'
const SUMMARY_POLL_INTERVAL_MS = 15000
const SUMMARY_STALE_AFTER_MS = 45000
const PASSIVE_REFRESH_MIN_GAP_MS = 2000
const DEFAULT_RETRY_AFTER_SECONDS = 15
const MAX_RETRY_AFTER_SECONDS = 300

function clampRetryAfterSeconds(raw?: number | null): number {
  if (raw === undefined || raw === null || !Number.isFinite(raw) || raw <= 0) {
    return DEFAULT_RETRY_AFTER_SECONDS
  }
  return Math.min(MAX_RETRY_AFTER_SECONDS, Math.max(1, Math.ceil(raw)))
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : err instanceof Error && err.name === 'AbortError'
}

export type RequestedFacilityStatus =
  | 'none'
  | 'resolving'
  | 'valid'
  | 'invalid'
  | 'scope_error'

export type ScopeErrorKind =
  | 'none'
  | 'rate_limited'
  | 'unavailable'
  | 'auth_expired'
  | 'unauthorized'
  | 'server'
  | 'network'

export interface ExplicitFacilityParam {
  present: boolean
  id: string
  malformed: boolean
  errorCode: 'none' | 'empty' | 'conflict'
  rawValues: string[]
}

export function parseExplicitFacilityParam(search: string): ExplicitFacilityParam {
  const params = new URLSearchParams(search)
  const rawValues = params.getAll('facility')
  if (rawValues.length === 0) {
    return { present: false, id: '', malformed: false, errorCode: 'none', rawValues: [] }
  }
  const trimmed = rawValues.map((v) => v.trim())
  if (trimmed.some((v) => v.length === 0)) {
    return { present: true, id: '', malformed: true, errorCode: 'empty', rawValues }
  }
  const unique = new Set(trimmed)
  if (unique.size > 1) {
    return { present: true, id: '', malformed: true, errorCode: 'conflict', rawValues }
  }
  return { present: true, id: [...unique][0], malformed: false, errorCode: 'none', rawValues }
}

interface PartnerContextValue {
  scope: OperatorScopeResponse | null
  scopeLoading: boolean
  scopeError: string | null
  scopeErrorKind: ScopeErrorKind
  selectedFacilityId: string
  setSelectedFacilityId: (id: string) => void
  requestedFacilityId: string
  requestedFacilityParam: ExplicitFacilityParam
  requestedFacilityStatus: RequestedFacilityStatus
  selectedMembership: AuthorizedFacilityMembershipSummary | null
  legacySimulatedService: OperatorLegacyServiceSummary | null
  facilityOptions: Array<{
    id: string
    name: string
    city: string
    role: string
    dataProvenance: string
  }>
  callerRole: 'ADMIN' | 'FACILITY_MANAGER' | 'OPERATOR' | 'NONE'
  canManageFacility: boolean
  isSimulatedFacility: boolean
  isUnassigned: boolean
  summary: FacilityOperationalSummaryResponse | null
  summaryLoading: boolean
  summaryError: string | null
  summaryErrorKind: 'none' | 'rate_limited' | 'unavailable' | 'auth' | 'network'
  connectionState: PartnerConnectionState
  lastUpdatedAt: Date | null
  retryAfterSeconds: number | null
  operatorReadRetryUntil: number | null
  operatorReadRetrySeconds: number | null
  operatorReadVersion: number
  reportOperatorReadRateLimit: (retryAfterSeconds?: number | null) => number
  refreshScope: () => Promise<void>
  refreshSummary: () => Promise<void>
}

const PartnerContext = createContext<PartnerContextValue | undefined>(undefined)

export const PartnerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    currentUser,
    authStatus,
    selectedFacilityId: appSelectedFacilityId,
    selectedServiceId: appSelectedServiceId,
    services: appServices,
  } = useAppState()

  const location = useLocation()
  const requestedFacilityParam = useMemo(
    () => parseExplicitFacilityParam(location.search),
    [location.search]
  )
  const requestedFacilityId = requestedFacilityParam.id

  const [scope, setScope] = useState<OperatorScopeResponse | null>(null)
  const [scopeLoading, setScopeLoading] = useState(false)
  const [scopeError, setScopeError] = useState<unknown>(null)
  const [scopeErrorKind, setScopeErrorKind] = useState<ScopeErrorKind>('none')
  const [selectedFacilityId, setSelectedFacilityIdState] = useState<string>(() => {
    if (requestedFacilityParam.present) return ''
    try {
      return sessionStorage.getItem(SELECTED_FACILITY_KEY) || ''
    } catch {
      return ''
    }
  })

  const requestedFacilityParamRef = useRef<ExplicitFacilityParam>(requestedFacilityParam)
  useEffect(() => {
    requestedFacilityParamRef.current = requestedFacilityParam
  }, [requestedFacilityParam])

  const [summary, setSummary] = useState<FacilityOperationalSummaryResponse | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(false)
  const [summaryError, setSummaryError] = useState<unknown>(null)
  const [summaryErrorKind, setSummaryErrorKind] = useState<
    'none' | 'rate_limited' | 'unavailable' | 'auth' | 'network'
  >('none')
  const [connectionState, setConnectionState] = useState<PartnerConnectionState>('loading')
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null)
  const [operatorReadRetryUntil, setOperatorReadRetryUntil] = useState<number | null>(null)
  const [operatorReadRetrySeconds, setOperatorReadRetrySeconds] = useState<number | null>(null)
  const [operatorReadVersion, setOperatorReadVersion] = useState(0)

  const scopeSeqRef = useRef(0)
  const scopeInFlightRef = useRef<string | null>(null)
  const summarySeqRef = useRef(0)
  const summaryInFlightFacilityRef = useRef<string | null>(null)
  const summaryAbortRef = useRef<AbortController | null>(null)
  const summaryRef = useRef<FacilityOperationalSummaryResponse | null>(null)
  const lastUpdatedAtRef = useRef<Date | null>(null)
  const connectionStateRef = useRef<PartnerConnectionState>('loading')
  const activeFacilityIdRef = useRef<string>(selectedFacilityId)
  const lastSummaryAttemptAtRef = useRef<number>(0)
  const summaryNeedsRecoveryRef = useRef(false)
  const retryUntilRef = useRef<number | null>(null)
  const serviceUnavailableUntilRef = useRef<number | null>(null)
  const appPrefRef = useRef({
    facilityId: appSelectedFacilityId,
    serviceId: appSelectedServiceId,
    services: appServices,
  })

  useEffect(() => {
    summaryRef.current = summary
  }, [summary])

  useEffect(() => {
    lastUpdatedAtRef.current = lastUpdatedAt
  }, [lastUpdatedAt])

  useEffect(() => {
    connectionStateRef.current = connectionState
  }, [connectionState])

  useEffect(() => {
    activeFacilityIdRef.current = selectedFacilityId
  }, [selectedFacilityId])

  useEffect(() => {
    appPrefRef.current = {
      facilityId: appSelectedFacilityId,
      serviceId: appSelectedServiceId,
      services: appServices,
    }
  }, [appSelectedFacilityId, appSelectedServiceId, appServices])

  const abortSummaryRequest = useCallback(() => {
    summarySeqRef.current += 1
    summaryAbortRef.current?.abort()
    summaryAbortRef.current = null
    summaryInFlightFacilityRef.current = null
  }, [])

  const reportOperatorReadRateLimit = useCallback((rawSeconds?: number | null): number => {
    const secs = clampRetryAfterSeconds(rawSeconds)
    const now = Date.now()
    const nextUntil = now + secs * 1000
    const effectiveUntil =
      retryUntilRef.current && retryUntilRef.current > nextUntil ? retryUntilRef.current : nextUntil
    const effectiveSeconds = Math.max(1, Math.ceil((effectiveUntil - now) / 1000))
    retryUntilRef.current = effectiveUntil
    setOperatorReadRetryUntil(effectiveUntil)
    setOperatorReadRetrySeconds(effectiveSeconds)
    setConnectionState('rate_limited')
    connectionStateRef.current = 'rate_limited'
    return effectiveSeconds
  }, [])

  const setSelectedFacilityId = useCallback(
    (id: string) => {
      if (id === activeFacilityIdRef.current) return
      abortSummaryRequest()
      activeFacilityIdRef.current = id
      lastSummaryAttemptAtRef.current = 0
      summaryNeedsRecoveryRef.current = false
      serviceUnavailableUntilRef.current = null
      summaryRef.current = null
      lastUpdatedAtRef.current = null
      setSelectedFacilityIdState(id)
      setSummary(null)
      setSummaryError(null)
      setSummaryErrorKind('none')
      setLastUpdatedAt(null)
      setConnectionState(retryUntilRef.current && Date.now() < retryUntilRef.current ? 'rate_limited' : 'loading')
      try {
        if (id) sessionStorage.setItem(SELECTED_FACILITY_KEY, id)
        else sessionStorage.removeItem(SELECTED_FACILITY_KEY)
      } catch {
        // Ignore storage restrictions
      }
    },
    [abortSummaryRequest]
  )

  const currentUserId = currentUser?.id ?? null
  const currentUserRole = currentUser?.role ?? null
  const isStaff = currentUserRole === 'OPERATOR' || currentUserRole === 'ADMIN'

  const refreshScope = useCallback(async () => {
    if (!currentUserId || !isStaff) {
      abortSummaryRequest()
      scopeSeqRef.current += 1
      scopeInFlightRef.current = null
      summaryRef.current = null
      lastUpdatedAtRef.current = null
      retryUntilRef.current = null
      serviceUnavailableUntilRef.current = null
      summaryNeedsRecoveryRef.current = false
      setScope(null)
      setScopeLoading(false)
      setScopeError(null)
      setScopeErrorKind('none')
      setSummary(null)
      setSummaryError(null)
      setSummaryErrorKind('none')
      setLastUpdatedAt(null)
      setOperatorReadRetryUntil(null)
      setOperatorReadRetrySeconds(null)
      setConnectionState('loading')
      return
    }
    if (retryUntilRef.current && Date.now() < retryUntilRef.current) {
      setScopeErrorKind('rate_limited')
      setScopeLoading(false)
      return
    }
    const scopeKey = `${currentUserId}:${currentUserRole}`
    if (scopeInFlightRef.current === scopeKey) {
      return
    }
    const seq = ++scopeSeqRef.current
    scopeInFlightRef.current = scopeKey
    setScopeLoading(true)
    setScopeError(null)
    setScopeErrorKind('none')
    try {
      const data = await fetchOperatorScope()
      if (seq !== scopeSeqRef.current) return
      setScope(data)
      setScopeError(null)
      setScopeErrorKind('none')

      // Determine authoritative default facility
      const validIds = new Set<string>()
      data.memberships.forEach((m) => validIds.add(m.facility_id))
      if (data.legacy_simulated_service) validIds.add(data.legacy_simulated_service.facility_id)
      data.admin_facilities.forEach((f) => validIds.add(f.facility_id))

      const explicit = requestedFacilityParamRef.current
      if (explicit.present) {
        if (!explicit.malformed && validIds.has(explicit.id)) {
          abortSummaryRequest()
          activeFacilityIdRef.current = explicit.id
          summaryRef.current = null
          lastUpdatedAtRef.current = null
          setSummary(null)
          setSummaryError(null)
          setSummaryErrorKind('none')
          setLastUpdatedAt(null)
          setConnectionState(
            retryUntilRef.current && Date.now() < retryUntilRef.current ? 'rate_limited' : 'loading'
          )
          setSelectedFacilityIdState(explicit.id)
          try {
            sessionStorage.setItem(SELECTED_FACILITY_KEY, explicit.id)
          } catch {
            // Ignore storage restrictions
          }
        } else {
          // Explicit URL target is malformed, conflicting, unknown, or unauthorized —
          // fail safely without redirecting or mutating stored preference.
          abortSummaryRequest()
          activeFacilityIdRef.current = ''
          summaryRef.current = null
          lastUpdatedAtRef.current = null
          setSummary(null)
          setSummaryError(null)
          setSummaryErrorKind('none')
          setLastUpdatedAt(null)
          setSelectedFacilityIdState('')
        }
        return
      }

      // No explicit `?facility=` param: preserve original pre-QB-012B precedence
      // (admin AppStateContext preference takes precedence over stored selection).
      const { facilityId: appFacId, serviceId: appSvcId, services: appSvcs } = appPrefRef.current
      const appSvcFacilityId = appSvcId
        ? appSvcs.find((s) => s.id === appSvcId)?.location_id
        : undefined
      const preferredAdminFacility =
        (appSvcFacilityId && validIds.has(appSvcFacilityId) ? appSvcFacilityId : undefined) ||
        (appFacId && validIds.has(appFacId) ? appFacId : undefined)

      setSelectedFacilityIdState((prev) => {
        if (data.is_admin && preferredAdminFacility) {
          try {
            sessionStorage.setItem(SELECTED_FACILITY_KEY, preferredAdminFacility)
          } catch {
            // Ignore storage restrictions
          }
          return preferredAdminFacility
        }
        if (prev && validIds.has(prev)) return prev
        const next =
          data.memberships[0]?.facility_id ||
          data.legacy_simulated_service?.facility_id ||
          data.admin_facilities.find((f) => !f.is_archived)?.facility_id ||
          data.admin_facilities[0]?.facility_id ||
          ''
        try {
          if (next) sessionStorage.setItem(SELECTED_FACILITY_KEY, next)
        } catch {
          // Ignore storage restrictions
        }
        return next
      })
    } catch (err) {
      if (seq !== scopeSeqRef.current) return
      abortSummaryRequest()
      activeFacilityIdRef.current = ''
      summaryRef.current = null
      lastUpdatedAtRef.current = null
      setSummary(null)
      setSummaryError(null)
      setSummaryErrorKind('none')
      setLastUpdatedAt(null)
      setSelectedFacilityIdState('')
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setScopeErrorKind('auth_expired')
          setConnectionState('expired')
        } else if (err.status === 403) {
          setScopeErrorKind('unauthorized')
          setConnectionState('unauthorized')
        } else if (err.status === 429) {
          setScopeErrorKind('rate_limited')
          reportOperatorReadRateLimit(err.retryAfterSeconds)
        } else if (err.status === 503) {
          setScopeErrorKind('unavailable')
          setConnectionState('disconnected')
        } else if (err.status >= 500) {
          setScopeErrorKind('server')
          setConnectionState('disconnected')
        } else {
          setScopeErrorKind('network')
          setConnectionState('disconnected')
        }
      } else {
        setScopeErrorKind('network')
        setConnectionState('disconnected')
      }
      setScopeError(err)
      setScope(null)
    } finally {
      if (seq === scopeSeqRef.current) {
        scopeInFlightRef.current = null
        setScopeLoading(false)
      }
    }
  }, [currentUserId, currentUserRole, isStaff, abortSummaryRequest, reportOperatorReadRateLimit])

  useEffect(() => {
    if (authStatus === 'restoring') return
    void refreshScope()
  }, [authStatus, currentUserId, currentUserRole, refreshScope])

  const authorizedFacilityIds = useMemo(() => {
    const ids = new Set<string>()
    if (!scope) return ids
    scope.memberships.forEach((m) => ids.add(m.facility_id))
    if (scope.legacy_simulated_service) ids.add(scope.legacy_simulated_service.facility_id)
    scope.admin_facilities.forEach((f) => ids.add(f.facility_id))
    return ids
  }, [scope])

  const requestedFacilityStatus: RequestedFacilityStatus = useMemo(() => {
    if (requestedFacilityParam.present && requestedFacilityParam.malformed) return 'invalid'
    if (!requestedFacilityParam.present) return 'none'
    if (scopeLoading) return 'resolving'
    if (scopeErrorKind !== 'none' || scopeError !== null) return 'scope_error'
    if (!scope) return 'resolving'
    return authorizedFacilityIds.has(requestedFacilityParam.id) ? 'valid' : 'invalid'
  }, [requestedFacilityParam, scopeLoading, scopeErrorKind, scopeError, authorizedFacilityIds])

  // Synchronize explicit `?facility=<id>` navigation changes (e.g. clicking a remediation link
  // or browser Back/Forward) strictly against authoritative loaded scope.
  useEffect(() => {
    if (!requestedFacilityParam.present) {
      // If returning from an invalid URL target (where selectedFacilityId was cleared) to a URL
      // without `?facility=`, restore default/stored authorized facility cleanly.
      if (scope && !scopeLoading && !activeFacilityIdRef.current && authorizedFacilityIds.size > 0) {
        const { facilityId: appFacId, serviceId: appSvcId, services: appSvcs } = appPrefRef.current
        const appSvcFacilityId = appSvcId
          ? appSvcs.find((s) => s.id === appSvcId)?.location_id
          : undefined
        const preferredAdminFacility =
          (appSvcFacilityId && authorizedFacilityIds.has(appSvcFacilityId) ? appSvcFacilityId : undefined) ||
          (appFacId && authorizedFacilityIds.has(appFacId) ? appFacId : undefined)
        let stored = ''
        try {
          stored = sessionStorage.getItem(SELECTED_FACILITY_KEY) || ''
        } catch {
          // Ignore storage restrictions
        }
        const fallback =
          (scope.is_admin && preferredAdminFacility ? preferredAdminFacility : '') ||
          (stored && authorizedFacilityIds.has(stored) ? stored : '') ||
          scope.memberships[0]?.facility_id ||
          scope.legacy_simulated_service?.facility_id ||
          scope.admin_facilities.find((f) => !f.is_archived)?.facility_id ||
          scope.admin_facilities[0]?.facility_id ||
          ''
        if (fallback) {
          setSelectedFacilityId(fallback)
        }
      }
      return
    }
    if (requestedFacilityParam.malformed) {
      if (activeFacilityIdRef.current !== '') {
        abortSummaryRequest()
        activeFacilityIdRef.current = ''
        summaryRef.current = null
        lastUpdatedAtRef.current = null
        setSummary(null)
        setSummaryError(null)
        setSummaryErrorKind('none')
        setLastUpdatedAt(null)
        setSelectedFacilityIdState('')
      }
      return
    }
    if (scopeLoading || !scope) {
      // While resolving an explicit target or after a scope error, prevent any stale facility summary from showing.
      if (activeFacilityIdRef.current && activeFacilityIdRef.current !== requestedFacilityParam.id) {
        abortSummaryRequest()
        activeFacilityIdRef.current = ''
        summaryRef.current = null
        lastUpdatedAtRef.current = null
        setSummary(null)
        setSummaryError(null)
        setSummaryErrorKind('none')
        setLastUpdatedAt(null)
        setSelectedFacilityIdState('')
      }
      return
    }
    if (authorizedFacilityIds.has(requestedFacilityParam.id)) {
      if (activeFacilityIdRef.current !== requestedFacilityParam.id) {
        setSelectedFacilityId(requestedFacilityParam.id)
      }
    } else if (activeFacilityIdRef.current !== '') {
      // Invalid or unauthorized explicit target — clear active facility without redirecting.
      abortSummaryRequest()
      activeFacilityIdRef.current = ''
      summaryRef.current = null
      lastUpdatedAtRef.current = null
      setSummary(null)
      setSummaryError(null)
      setSummaryErrorKind('none')
      setLastUpdatedAt(null)
      setSelectedFacilityIdState('')
    }
  }, [
    requestedFacilityParam,
    scope,
    scopeLoading,
    authorizedFacilityIds,
    abortSummaryRequest,
    setSelectedFacilityId,
  ])

  const selectedMembership = useMemo(
    () => scope?.memberships.find((m) => m.facility_id === selectedFacilityId) || null,
    [scope, selectedFacilityId]
  )

  const legacySimulatedService = scope?.legacy_simulated_service || null

  const facilityOptions = useMemo(() => {
    if (!scope) return []
    if (scope.is_admin) {
      return scope.admin_facilities.map((f: AdminFacilityOptionSummary) => ({
        id: f.facility_id,
        name: f.facility_name,
        city: f.city,
        role: 'ADMIN',
        dataProvenance: f.data_provenance,
      }))
    }
    const items = scope.memberships.map((m) => ({
      id: m.facility_id,
      name: m.facility_name,
      city: m.city,
      role: m.facility_role,
      dataProvenance: m.data_provenance,
    }))
    if (items.length === 0 && scope.legacy_simulated_service) {
      items.push({
        id: scope.legacy_simulated_service.facility_id,
        name: scope.legacy_simulated_service.facility_name,
        city: scope.legacy_simulated_service.city,
        role: 'OPERATOR',
        dataProvenance: scope.legacy_simulated_service.data_provenance,
      })
    }
    return items
  }, [scope])

  const callerRole: 'ADMIN' | 'FACILITY_MANAGER' | 'OPERATOR' | 'NONE' = useMemo(() => {
    if (currentUser?.role === 'ADMIN' || scope?.is_admin) return 'ADMIN'
    if (selectedMembership?.facility_role === 'FACILITY_MANAGER') return 'FACILITY_MANAGER'
    if (selectedMembership?.facility_role === 'OPERATOR') return 'OPERATOR'
    if (legacySimulatedService) return 'OPERATOR'
    return 'NONE'
  }, [currentUser?.role, scope?.is_admin, selectedMembership, legacySimulatedService])

  const canManageFacility = callerRole === 'ADMIN' || callerRole === 'FACILITY_MANAGER'

  const isSimulatedFacility = useMemo(() => {
    if (summary?.facility.data_provenance === 'simulated') return true
    if (selectedMembership?.data_provenance === 'simulated') return true
    if (!selectedMembership && legacySimulatedService?.data_provenance === 'simulated') return true
    if (scope?.is_admin) {
      const opt = scope.admin_facilities.find((f) => f.facility_id === selectedFacilityId)
      return opt?.data_provenance === 'simulated'
    }
    return false
  }, [summary, selectedMembership, legacySimulatedService, scope, selectedFacilityId])

  const isUnassigned =
    !scopeLoading &&
    isStaff &&
    !scope?.is_admin &&
    !selectedMembership &&
    !legacySimulatedService

  // Stable summary loader: intentionally excludes `summary` and `retryAfterUntil`
  // from dependencies so successful responses and 1s countdown ticks never trigger
  // an immediate request loop.
  const runSummaryFetch = useCallback(
    async (opts?: { passive?: boolean }) => {
      const targetFacilityId = activeFacilityIdRef.current
      if (!selectedFacilityId || !targetFacilityId || targetFacilityId !== selectedFacilityId || !isStaff) {
        return
      }
      const now = Date.now()
      if (retryUntilRef.current && now < retryUntilRef.current) {
        summaryNeedsRecoveryRef.current = true
        return
      }
      if (serviceUnavailableUntilRef.current && now < serviceUnavailableUntilRef.current) {
        return
      }
      // Coalesce concurrent requests for the same facility; abort any stale request
      // belonging to a previously selected facility so the new facility can load.
      if (summaryInFlightFacilityRef.current === targetFacilityId) {
        return
      }
      if (opts?.passive && now - lastSummaryAttemptAtRef.current < PASSIVE_REFRESH_MIN_GAP_MS) {
        return
      }
      if (summaryInFlightFacilityRef.current !== null) {
        summaryAbortRef.current?.abort()
      }

      const controller = new AbortController()
      summaryAbortRef.current = controller
      summaryInFlightFacilityRef.current = targetFacilityId
      lastSummaryAttemptAtRef.current = now
      const seq = ++summarySeqRef.current

      if (!summaryRef.current) setSummaryLoading(true)
      setSummaryError(null)
      setSummaryErrorKind('none')

      try {
        const data = await fetchFacilitySummary(targetFacilityId, controller.signal)
        if (seq !== summarySeqRef.current || activeFacilityIdRef.current !== targetFacilityId) {
          return
        }
        summaryNeedsRecoveryRef.current = false
        serviceUnavailableUntilRef.current = null
        summaryRef.current = data
        const fetchedAt = data.data_fetched_at ? new Date(data.data_fetched_at) : new Date()
        lastUpdatedAtRef.current = fetchedAt
        setSummary(data)
        setLastUpdatedAt(fetchedAt)
        setSummaryError(null)
        setSummaryErrorKind('none')
        if (retryUntilRef.current === null || Date.now() >= retryUntilRef.current) {
          setConnectionState('fresh')
          connectionStateRef.current = 'fresh'
        }
      } catch (err) {
        if (isAbortError(err) || seq !== summarySeqRef.current) return
        if (activeFacilityIdRef.current !== targetFacilityId) return
        if (err instanceof ApiError) {
          if (err.status === 401) {
            setSummaryError(err)
            setSummaryErrorKind('auth')
            setConnectionState('expired')
          } else if (err.status === 403) {
            setSummaryError(err)
            setSummaryErrorKind('auth')
            setConnectionState('unauthorized')
          } else if (err.status === 429) {
            summaryNeedsRecoveryRef.current = true
            reportOperatorReadRateLimit(err.retryAfterSeconds)
            setSummaryError(err)
            setSummaryErrorKind('rate_limited')
          } else if (err.status === 503) {
            const secs = clampRetryAfterSeconds(err.retryAfterSeconds)
            serviceUnavailableUntilRef.current = Date.now() + secs * 1000
            summaryNeedsRecoveryRef.current = true
            setSummaryError(err)
            setSummaryErrorKind('unavailable')
            setConnectionState('disconnected')
          } else {
            setSummaryError(err)
            setSummaryErrorKind('network')
            setConnectionState('disconnected')
          }
        } else {
          setSummaryError(err)
          setSummaryErrorKind('network')
          setConnectionState('disconnected')
        }
      } finally {
        if (seq === summarySeqRef.current) {
          summaryInFlightFacilityRef.current = null
          summaryAbortRef.current = null
          setSummaryLoading(false)
        }
      }
    },
    [selectedFacilityId, isStaff, reportOperatorReadRateLimit]
  )

  const refreshSummary = useCallback(async () => {
    await runSummaryFetch({ passive: false })
  }, [runSummaryFetch])

  // Initial summary fetch & stable 15s background polling paused on hidden tabs.
  useEffect(() => {
    if (!selectedFacilityId || !isStaff) {
      abortSummaryRequest()
      return
    }
    void runSummaryFetch({ passive: false })

    const id = window.setInterval(() => {
      if (document.hidden) return
      void runSummaryFetch({ passive: true })
    }, SUMMARY_POLL_INTERVAL_MS)

    const onVisible = () => {
      if (!document.hidden) void runSummaryFetch({ passive: true })
    }
    const onFocus = () => {
      if (!document.hidden) void runSummaryFetch({ passive: true })
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onFocus)

    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onFocus)
      abortSummaryRequest()
    }
  }, [selectedFacilityId, isStaff, runSummaryFetch, abortSummaryRequest])

  // Single 1s ticker for shared operator_read cooldown countdown & staleness marking.
  // Never restarts the 15s summary polling interval.
  useEffect(() => {
    const t = window.setInterval(() => {
      const now = Date.now()
      if (retryUntilRef.current !== null) {
        const rem = Math.ceil((retryUntilRef.current - now) / 1000)
        if (rem <= 0) {
          retryUntilRef.current = null
          setOperatorReadRetryUntil(null)
          setOperatorReadRetrySeconds(null)
          setOperatorReadVersion((v) => v + 1)
          if (summaryNeedsRecoveryRef.current && !document.hidden && activeFacilityIdRef.current) {
            void runSummaryFetch({ passive: false })
          }
        } else {
          setOperatorReadRetrySeconds((prev) => (prev === rem ? prev : rem))
        }
        return
      }
      if (
        serviceUnavailableUntilRef.current !== null &&
        now >= serviceUnavailableUntilRef.current
      ) {
        serviceUnavailableUntilRef.current = null
        if (summaryNeedsRecoveryRef.current && !document.hidden && activeFacilityIdRef.current) {
          void runSummaryFetch({ passive: false })
        }
        return
      }
      if (connectionStateRef.current === 'fresh' && lastUpdatedAtRef.current) {
        if (now - lastUpdatedAtRef.current.getTime() > SUMMARY_STALE_AFTER_MS) {
          setConnectionState('stale')
          connectionStateRef.current = 'stale'
        }
      }
    }, 1000)
    return () => window.clearInterval(t)
  }, [runSummaryFetch])

  const langCtx = useOptionalLanguage()
  const activeLang = langCtx?.language ?? 'en'
  const localizedScopeError = useMemo(
    () => (scopeError === null || scopeError === undefined ? null : localizeError(scopeError, activeLang)),
    [scopeError, activeLang]
  )
  const localizedSummaryError = useMemo(
    () =>
      localizeSummaryError(
        summaryErrorKind,
        summaryError,
        activeLang,
        operatorReadRetrySeconds
      ),
    [summaryErrorKind, summaryError, activeLang, operatorReadRetrySeconds]
  )

  const value = useMemo<PartnerContextValue>(
    () => ({
      scope,
      scopeLoading,
      scopeError: localizedScopeError,
      scopeErrorKind,
      selectedFacilityId,
      setSelectedFacilityId,
      requestedFacilityId,
      requestedFacilityParam,
      requestedFacilityStatus,
      selectedMembership,
      legacySimulatedService,
      facilityOptions,
      callerRole,
      canManageFacility,
      isSimulatedFacility,
      isUnassigned,
      summary,
      summaryLoading,
      summaryError: localizedSummaryError,
      summaryErrorKind,
      connectionState,
      lastUpdatedAt,
      retryAfterSeconds: operatorReadRetrySeconds,
      operatorReadRetryUntil,
      operatorReadRetrySeconds,
      operatorReadVersion,
      reportOperatorReadRateLimit,
      refreshScope,
      refreshSummary,
    }),
    [
      scope,
      scopeLoading,
      localizedScopeError,
      selectedFacilityId,
      setSelectedFacilityId,
      requestedFacilityId,
      requestedFacilityStatus,
      selectedMembership,
      legacySimulatedService,
      facilityOptions,
      callerRole,
      canManageFacility,
      isSimulatedFacility,
      isUnassigned,
      summary,
      summaryLoading,
      localizedSummaryError,
      summaryErrorKind,
      connectionState,
      lastUpdatedAt,
      operatorReadRetryUntil,
      operatorReadRetrySeconds,
      operatorReadVersion,
      reportOperatorReadRateLimit,
      refreshScope,
      refreshSummary,
    ]
  )

  return <PartnerContext.Provider value={value}>{children}</PartnerContext.Provider>
}

export function usePartner(): PartnerContextValue {
  const ctx = useContext(PartnerContext)
  if (!ctx) throw new Error('usePartner must be used within PartnerProvider')
  return ctx
}
