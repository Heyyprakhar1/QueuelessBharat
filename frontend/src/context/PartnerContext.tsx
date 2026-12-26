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
import { ApiError } from '../api/client'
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

interface PartnerContextValue {
  scope: OperatorScopeResponse | null
  scopeLoading: boolean
  scopeError: string | null
  selectedFacilityId: string
  setSelectedFacilityId: (id: string) => void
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
  connectionState: PartnerConnectionState
  lastUpdatedAt: Date | null
  retryAfterSeconds: number | null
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

  const [scope, setScope] = useState<OperatorScopeResponse | null>(null)
  const [scopeLoading, setScopeLoading] = useState(false)
  const [scopeError, setScopeError] = useState<string | null>(null)
  const [selectedFacilityId, setSelectedFacilityIdState] = useState<string>(() => {
    try {
      return sessionStorage.getItem(SELECTED_FACILITY_KEY) || ''
    } catch {
      return ''
    }
  })

  const [summary, setSummary] = useState<FacilityOperationalSummaryResponse | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(false)
  const [summaryError, setSummaryError] = useState<string | null>(null)
  const [connectionState, setConnectionState] = useState<PartnerConnectionState>('loading')
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null)
  const [retryAfterUntil, setRetryAfterUntil] = useState<number | null>(null)
  const [retryAfterSeconds, setRetryAfterSeconds] = useState<number | null>(null)

  const scopeSeqRef = useRef(0)
  const summarySeqRef = useRef(0)
  const summaryInFlightRef = useRef(false)

  const setSelectedFacilityId = useCallback((id: string) => {
    setSelectedFacilityIdState(id)
    setSummary(null)
    setSummaryError(null)
    setLastUpdatedAt(null)
    try {
      if (id) sessionStorage.setItem(SELECTED_FACILITY_KEY, id)
      else sessionStorage.removeItem(SELECTED_FACILITY_KEY)
    } catch {
      // Ignore storage restrictions
    }
  }, [])

  const isStaff = currentUser?.role === 'OPERATOR' || currentUser?.role === 'ADMIN'

  const refreshScope = useCallback(async () => {
    if (!currentUser || !isStaff) {
      setScope(null)
      setScopeLoading(false)
      setScopeError(null)
      return
    }
    const seq = ++scopeSeqRef.current
    setScopeLoading(true)
    setScopeError(null)
    try {
      const data = await fetchOperatorScope()
      if (seq !== scopeSeqRef.current) return
      setScope(data)

      // Determine authoritative default facility
      const validIds = new Set<string>()
      data.memberships.forEach((m) => validIds.add(m.facility_id))
      if (data.legacy_simulated_service) validIds.add(data.legacy_simulated_service.facility_id)
      data.admin_facilities.forEach((f) => validIds.add(f.facility_id))

      const appSvcFacilityId = appSelectedServiceId
        ? appServices.find((s) => s.id === appSelectedServiceId)?.location_id
        : undefined
      const preferredAdminFacility =
        (appSvcFacilityId && validIds.has(appSvcFacilityId) ? appSvcFacilityId : undefined) ||
        (appSelectedFacilityId && validIds.has(appSelectedFacilityId)
          ? appSelectedFacilityId
          : undefined)

      setSelectedFacilityIdState((prev) => {
        if (data.is_admin && preferredAdminFacility) {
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
      if (err instanceof ApiError && err.status === 401) {
        setConnectionState('expired')
      } else if (err instanceof ApiError && err.status === 403) {
        setConnectionState('unauthorized')
      }
      setScopeError(err instanceof Error ? err.message : 'Unable to load authorized facility scope')
      setScope(null)
    } finally {
      if (seq === scopeSeqRef.current) setScopeLoading(false)
    }
  }, [currentUser, isStaff, appSelectedFacilityId, appSelectedServiceId, appServices])

  useEffect(() => {
    if (authStatus === 'restoring') return
    void refreshScope()
  }, [authStatus, currentUser?.id, currentUser?.role, refreshScope])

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

  const refreshSummary = useCallback(async () => {
    if (!selectedFacilityId || !isStaff || summaryInFlightRef.current) return
    if (retryAfterUntil && Date.now() < retryAfterUntil) return
    summaryInFlightRef.current = true
    const seq = ++summarySeqRef.current
    if (!summary) setSummaryLoading(true)
    setSummaryError(null)
    try {
      const data = await fetchFacilitySummary(selectedFacilityId)
      if (seq !== summarySeqRef.current) return
      setSummary(data)
      setLastUpdatedAt(data.data_fetched_at ? new Date(data.data_fetched_at) : new Date())
      setConnectionState('fresh')
      setRetryAfterUntil(null)
      setRetryAfterSeconds(null)
    } catch (err) {
      if (seq !== summarySeqRef.current) return
      setSummaryError(err instanceof Error ? err.message : 'Unable to refresh facility summary')
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setConnectionState('expired')
        } else if (err.status === 403) {
          setConnectionState('unauthorized')
        } else if (err.status === 429 || err.status === 503) {
          const secs = err.retryAfterSeconds ?? 15
          setRetryAfterUntil(Date.now() + secs * 1000)
          setRetryAfterSeconds(secs)
          setConnectionState('rate_limited')
        } else {
          setConnectionState('disconnected')
        }
      } else {
        setConnectionState('disconnected')
      }
    } finally {
      summaryInFlightRef.current = false
      if (seq === summarySeqRef.current) setSummaryLoading(false)
    }
  }, [selectedFacilityId, isStaff, summary, retryAfterUntil])

  // Initial summary fetch & adaptive 15s background polling paused on hidden tabs
  useEffect(() => {
    if (!selectedFacilityId || !isStaff) return
    void refreshSummary()

    const id = window.setInterval(() => {
      if (document.hidden) return
      void refreshSummary()
    }, 15000)

    const onVisible = () => {
      if (!document.hidden) void refreshSummary()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)

    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [selectedFacilityId, isStaff, refreshSummary])

  // Mark stale if no successful sync for >45s and tick down Retry-After
  useEffect(() => {
    const t = window.setInterval(() => {
      if (retryAfterUntil) {
        const rem = Math.ceil((retryAfterUntil - Date.now()) / 1000)
        if (rem <= 0) {
          setRetryAfterUntil(null)
          setRetryAfterSeconds(null)
        } else {
          setRetryAfterSeconds(rem)
        }
      } else if (connectionState === 'fresh' && lastUpdatedAt) {
        if (Date.now() - lastUpdatedAt.getTime() > 45000) {
          setConnectionState('stale')
        }
      }
    }, 1000)
    return () => window.clearInterval(t)
  }, [retryAfterUntil, connectionState, lastUpdatedAt])

  const value: PartnerContextValue = {
    scope,
    scopeLoading,
    scopeError,
    selectedFacilityId,
    setSelectedFacilityId,
    selectedMembership,
    legacySimulatedService,
    facilityOptions,
    callerRole,
    canManageFacility,
    isSimulatedFacility,
    isUnassigned,
    summary,
    summaryLoading,
    summaryError,
    connectionState,
    lastUpdatedAt,
    retryAfterSeconds,
    refreshScope,
    refreshSummary,
  }

  return <PartnerContext.Provider value={value}>{children}</PartnerContext.Provider>
}

export function usePartner(): PartnerContextValue {
  const ctx = useContext(PartnerContext)
  if (!ctx) throw new Error('usePartner must be used within PartnerProvider')
  return ctx
}
