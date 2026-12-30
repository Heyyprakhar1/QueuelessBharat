import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import type React from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  type AuthSessionStatus,
  fetchGoogleAuthConfig,
  getAuthStateSnapshot,
  getAuthToken,
  googleLogin,
  login,
  logout,
  register,
  restoreSession,
  subscribeAuthState,
} from '../api/auth'
import { ApiError } from '../api/client'
import { useOptionalLanguage } from '../i18n/LanguageContext'
import { type ErrorContextKind, localizeError } from '../i18n/messages'
import {
  callNextParticipant,
  cancelQueueSession,
  checkInQueue,
  completeService,
  fetchCities,
  fetchLocations,
  fetchMyQueueSessions,
  fetchOperatorDesk,
  fetchQueueStatus,
  fetchServices,
  fetchUserQueueStatus,
  markNoShow,
  recallQueueSession,
  startService,
} from '../api/queue'
import type { User } from '../types/auth'
import type {
  Location,
  MyQueueSessionItem,
  OperatorDeskResponse,
  QueueStatusResponse,
  Service,
  UserQueueStatusResponse,
} from '../types/queue'

export type AuthTab = 'citizen' | 'staff' | 'register'

interface AppStateContextValue {
  // Auth
  currentUser: User | null
  authStatus: AuthSessionStatus
  showAuthModal: boolean
  authTab: AuthTab
  authEmail: string
  authPassword: string
  authFullName: string
  authLoading: boolean
  authError: string | null
  googleClientId: string | null
  openAuthModal: (tab?: AuthTab) => void
  closeAuthModal: () => void
  setAuthTab: (tab: AuthTab) => void
  setAuthEmail: (email: string) => void
  setAuthPassword: (pwd: string) => void
  setAuthFullName: (name: string) => void
  clearAuthError: () => void
  handleStaffLoginSubmit: (e?: React.FormEvent) => Promise<void>
  handleGoogleSignIn: (idToken: string) => Promise<void>
  handleRegisterSubmit: (e?: React.FormEvent) => Promise<void>
  handleLogout: () => Promise<void>

  // Route notice
  routeAccessNotice: string | null
  setRouteAccessNotice: (msg: string | null) => void

  // Catalog & synchronized selection
  cities: string[]
  selectedCity: string
  handleSelectCity: (city: string) => void
  facilities: Location[]
  facilitiesLoading: boolean
  facilitiesError: string | null
  selectedFacilityId: string
  handleSelectFacility: (facilityId: string) => void
  facilityServices: Service[]
  services: Service[]
  selectedServiceId: string
  handleSelectService: (serviceId: string) => void
  reloadFacilities: () => void
  loadGlobalCatalog: () => Promise<void>

  // Queue status monitor
  demoQueueStatus: QueueStatusResponse | null
  demoQueueLoading: boolean
  demoQueueError: string | null
  loadDemoQueueStatus: (serviceId: string) => Promise<void>

  // Citizen token desk
  citizenName: string
  setCitizenName: (name: string) => void
  citizenEmail: string
  setCitizenEmail: (email: string) => void
  activeSessionId: string
  mySessions: MyQueueSessionItem[]
  mySessionsTotal: number
  mySessionsHasMore: boolean
  mySessionsLoading: boolean
  mySessionsLoadingMore: boolean
  mySessionsError: string | null
  mySessionsLastSyncedAt: Date | null
  userStatus: UserQueueStatusResponse | null
  userStatusLastSyncedAt: Date | null
  userStatusIsStale: boolean
  isBrowserOnline: boolean
  citizenLoading: boolean
  citizenError: string | null
  sessionNotice: string | null
  clearSessionNotice: () => void
  selectActiveSession: (sessionId: string) => void
  loadMySessions: () => Promise<void>
  loadMoreMySessions: () => Promise<void>
  handleJoinQueue: (targetServiceId?: string) => Promise<boolean>
  handleCancelTicket: (targetSessionId?: string) => Promise<void>
  handleDismissTicket: () => void
  loadUserStatus: (sessionId: string) => Promise<void>

  // Operator desk
  deskData: OperatorDeskResponse | null
  operatorMessage: string | null
  operatorIsError: boolean
  loadOperatorDesk: (targetSvcId?: string) => Promise<void>
  handleOperatorCallNext: () => Promise<void>
  handleOperatorRecall: (sessionId?: string) => Promise<void>
  handleOperatorNoShow: (sessionId?: string) => Promise<void>
  handleOperatorStart: (sessionId?: string) => Promise<void>
  handleOperatorComplete: (sessionId?: string) => Promise<void>
}

const AppStateContext = createContext<AppStateContextValue | undefined>(undefined)

export const AppStateProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate
  const location = useLocation()

  // Auth state (purely in-memory credentials; never localStorage/sessionStorage)
  const [currentUser, setCurrentUser] = useState<User | null>(() => getAuthStateSnapshot().user)
  const [authStatus, setAuthStatus] = useState<AuthSessionStatus>(
    () => getAuthStateSnapshot().status
  )
  const previousUserIdentityRef = useRef<{ id: string; role: string } | null>(null)
  const [showAuthModal, setShowAuthModal] = useState<boolean>(false)
  const [authTab, setAuthTab] = useState<AuthTab>('citizen')
  const [authEmail, setAuthEmail] = useState<string>('')
  const [authPassword, setAuthPassword] = useState<string>('')
  const [authFullName, setAuthFullName] = useState<string>('')
  const [authLoading, setAuthLoading] = useState<boolean>(false)
  const [authErrorState, setAuthErrorState] = useState<{
    error: unknown
    context: ErrorContextKind
  } | null>(null)
  const setAuthError = useCallback(
    (err: unknown, context: ErrorContextKind = 'general') => {
      setAuthErrorState(err === null ? null : { error: err, context })
    },
    []
  )
  const [googleClientId, setGoogleClientId] = useState<string | null>(
    () => import.meta.env.VITE_GOOGLE_CLIENT_ID || null
  )
  const [routeAccessNotice, setRouteAccessNotice] = useState<string | null>(null)

  // Citizen participant profile inputs
  const [citizenName, setCitizenName] = useState<string>(
    () => getAuthStateSnapshot().user?.full_name || ''
  )
  const [citizenEmail, setCitizenEmail] = useState<string>(
    () => getAuthStateSnapshot().user?.email || ''
  )

  // Catalog & synchronized selection (single source of truth across explorer, planner, token desk)
  const [cities, setCities] = useState<string[]>([])
  const [selectedCity, setSelectedCity] = useState<string>('Pune')
  const [facilities, setFacilities] = useState<Location[]>([])
  const [facilitiesLoading, setFacilitiesLoading] = useState<boolean>(false)
  const [facilitiesError, setFacilitiesError] = useState<unknown>(null)
  const [selectedFacilityId, setSelectedFacilityId] = useState<string>('')
  const [facilityServices, setFacilityServices] = useState<Service[]>([])
  const [services, setServices] = useState<Service[]>([])
  const [selectedServiceId, setSelectedServiceId] = useState<string>('')

  // Queue status monitor
  const [demoQueueStatus, setDemoQueueStatus] = useState<QueueStatusResponse | null>(null)
  const [demoQueueLoading, setDemoQueueLoading] = useState<boolean>(false)
  const [demoQueueError, setDemoQueueError] = useState<unknown>(null)
  const latestQueueServiceIdRef = useRef<string>('')
  const latestCityRequestRef = useRef<string>('')
  const userStatusSeqRef = useRef<number>(0)
  const mySessionsSeqRef = useRef<number>(0)
  const deskSeqRef = useRef<number>(0)

  // Active ticket state (backend GET /api/v1/queue/me/sessions is authoritative)
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    try {
      return localStorage.getItem('queless_active_session_id') || ''
    } catch {
      return ''
    }
  })
  const [mySessions, setMySessions] = useState<MyQueueSessionItem[]>([])
  const [mySessionsTotal, setMySessionsTotal] = useState<number>(0)
  const [mySessionsHasMore, setMySessionsHasMore] = useState<boolean>(false)
  const [mySessionsLoading, setMySessionsLoading] = useState<boolean>(false)
  const [mySessionsLoadingMore, setMySessionsLoadingMore] = useState<boolean>(false)
  const [mySessionsError, setMySessionsError] = useState<unknown>(null)
  const [mySessionsLastSyncedAt, setMySessionsLastSyncedAt] = useState<Date | null>(null)
  const [userStatus, setUserStatus] = useState<UserQueueStatusResponse | null>(null)
  const [userStatusLastSyncedAt, setUserStatusLastSyncedAt] = useState<Date | null>(null)
  const [userStatusIsStale, setUserStatusIsStale] = useState<boolean>(false)
  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )
  const [citizenLoading, setCitizenLoading] = useState<boolean>(false)
  const [citizenError, setCitizenError] = useState<unknown>(null)
  const [sessionNotice, setSessionNotice] = useState<string | null>(null)

  // Track browser online/offline transitions
  useEffect(() => {
    const onOnline = () => setIsBrowserOnline(true)
    const onOffline = () => {
      setIsBrowserOnline(false)
      setUserStatusIsStale(true)
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  // Operator desk state
  const [deskData, setDeskData] = useState<OperatorDeskResponse | null>(null)
  const [operatorMessage, setOperatorMessage] = useState<string | null>(null)
  const [operatorIsError, setOperatorIsError] = useState<boolean>(false)

  // Stable per-intent idempotency keys reused across retries of the same user intent
  const pendingIntentKeysRef = useRef<Record<string, { sig: string; key: string }>>({})
  const getIntentKey = useCallback((bucket: string, sig: string): string => {
    const existing = pendingIntentKeysRef.current[bucket]
    if (existing && existing.sig === sig) return existing.key
    const key =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `${bucket}-${crypto.randomUUID()}`
        : `${bucket}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    pendingIntentKeysRef.current[bucket] = { sig, key }
    return key
  }, [])
  const clearIntentKey = useCallback((bucket: string) => {
    delete pendingIntentKeysRef.current[bucket]
  }, [])

  const pathname = location.pathname
  const isDiscoveryRoute = pathname === '/simulation'

  // Restore session on boot and react to cross-tab/expiry events
  useEffect(() => {
    let active = true
    const unsubscribe = subscribeAuthState((snapshot) => {
      if (!active) return
      const prev = previousUserIdentityRef.current
      const nextUser = snapshot.user
      previousUserIdentityRef.current = nextUser
        ? { id: nextUser.id, role: nextUser.role }
        : null

      setCurrentUser(nextUser)
      setAuthStatus(snapshot.status)

      if (nextUser) {
        const identityChanged =
          !prev || prev.id !== nextUser.id || prev.role !== nextUser.role
        if (identityChanged) {
          setRouteAccessNotice(null)
          if (nextUser.full_name) setCitizenName(nextUser.full_name)
          if (nextUser.email) setCitizenEmail(nextUser.email)
          if (nextUser.role === 'ADMIN' || nextUser.role === 'OPERATOR') {
            localStorage.removeItem('queless_active_session_id')
            userStatusSeqRef.current += 1
            mySessionsSeqRef.current += 1
            setActiveSessionId('')
            setMySessions([])
            setMySessionsTotal(0)
            setMySessionsHasMore(false)
            setMySessionsError(null)
            setMySessionsLastSyncedAt(null)
            setUserStatus(null)
            setUserStatusLastSyncedAt(null)
            setUserStatusIsStale(false)
            if (window.location.pathname === '/') {
              navigateRef.current(nextUser.role === 'ADMIN' ? '/control' : '/partner', {
                replace: true,
              })
            }
          } else if (prev !== null && prev.id !== nextUser.id) {
            // Citizen account switch: clear previous account's cached queue state immediately
            localStorage.removeItem('queless_active_session_id')
            userStatusSeqRef.current += 1
            mySessionsSeqRef.current += 1
            setActiveSessionId('')
            setMySessions([])
            setMySessionsTotal(0)
            setMySessionsHasMore(false)
            setMySessionsError(null)
            setMySessionsLastSyncedAt(null)
            setUserStatus(null)
            setUserStatusLastSyncedAt(null)
            setUserStatusIsStale(false)
            setCitizenError(null)
            setSessionNotice(null)
          }
        }
      } else {
        setDeskData(null)
        if (snapshot.status === 'expired') {
          userStatusSeqRef.current += 1
          mySessionsSeqRef.current += 1
          try {
            localStorage.removeItem('queless_active_session_id')
          } catch {
            // Ignore storage errors
          }
          setActiveSessionId('')
          setMySessions([])
          setMySessionsTotal(0)
          setMySessionsHasMore(false)
          setMySessionsError(null)
          setMySessionsLastSyncedAt(null)
          setUserStatus(null)
          setUserStatusLastSyncedAt(null)
          setUserStatusIsStale(false)
          setRouteAccessNotice('Your session has expired. Please sign in again to continue.')
          if (window.location.pathname !== '/') {
            navigateRef.current('/', { replace: true })
          }
        } else if (snapshot.status === 'unauthenticated' && prev !== null) {
          userStatusSeqRef.current += 1
          mySessionsSeqRef.current += 1
          setRouteAccessNotice(null)
          setActiveSessionId('')
          setMySessions([])
          setMySessionsTotal(0)
          setMySessionsHasMore(false)
          setMySessionsError(null)
          setMySessionsLastSyncedAt(null)
          setUserStatus(null)
          setUserStatusLastSyncedAt(null)
          setUserStatusIsStale(false)
          setCitizenName('')
          setCitizenEmail('')
          localStorage.removeItem('queless_active_session_id')
        }
      }
    })

    void restoreSession()
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  // Sync citizen inputs when currentUser changes
  useEffect(() => {
    if (currentUser) {
      if (currentUser.full_name) setCitizenName(currentUser.full_name)
      if (currentUser.email) setCitizenEmail(currentUser.email)
    }
  }, [currentUser])

  const loadGlobalCatalog = useCallback(async () => {
    try {
      const svcs = await fetchServices()
      setServices(svcs)
      setSelectedServiceId((prev) => prev || (svcs.length > 0 ? svcs[0].id : ''))
    } catch {
      // Catalog may be empty initially
    }
  }, [])

  // Initial catalog, cities, and Google config load
  useEffect(() => {
    async function initCities() {
      try {
        const cityList = await fetchCities()
        setCities(cityList)
        if (cityList.length > 0) {
          setSelectedCity((prev) =>
            prev && cityList.includes(prev) ? prev : cityList.includes('Pune') ? 'Pune' : cityList[0]
          )
        }
      } catch {
        setCities([])
      }
    }
    void initCities()
    void loadGlobalCatalog()
    fetchGoogleAuthConfig()
      .then((cfg) => {
        if (cfg.enabled && cfg.client_id) {
          setGoogleClientId(cfg.client_id)
        } else if (!cfg.enabled) {
          setGoogleClientId(null)
        }
      })
      .catch(() => {
        setGoogleClientId(null)
      })
  }, [loadGlobalCatalog])

  // Load facilities for city (race-safe & preserves active user selection across overlapping fetches)
  const loadFacilitiesForCity = useCallback(async (city: string) => {
    if (!city) return
    latestCityRequestRef.current = city
    setFacilitiesLoading(true)
    setFacilitiesError(null)
    try {
      const locs = await fetchLocations(city)
      if (latestCityRequestRef.current !== city) return
      setFacilities(locs)
      if (locs.length > 0) {
        setSelectedFacilityId((prev) =>
          prev && locs.some((loc) => loc.id === prev) ? prev : locs[0].id
        )
      } else {
        setSelectedFacilityId('')
        setFacilityServices([])
        setSelectedServiceId('')
        setDemoQueueStatus(null)
      }
    } catch (err) {
      if (latestCityRequestRef.current !== city) return
      setFacilitiesError(err)
      setFacilities([])
      setSelectedFacilityId('')
      setFacilityServices([])
      setSelectedServiceId('')
      setDemoQueueStatus(null)
    } finally {
      if (latestCityRequestRef.current === city) {
        setFacilitiesLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (selectedCity) {
      void loadFacilitiesForCity(selectedCity)
    }
  }, [selectedCity, loadFacilitiesForCity])

  // Load services when selected facility changes
  useEffect(() => {
    if (!selectedFacilityId) return
    let cancelled = false
    async function loadServicesForFacility() {
      try {
        const svcs = await fetchServices(selectedFacilityId)
        if (cancelled) return
        setFacilityServices(svcs)
        if (svcs.length > 0) {
          // Keep current selection if it belongs to this facility; else select first service
          setSelectedServiceId((prev) =>
            prev && svcs.some((s) => s.id === prev) ? prev : svcs[0].id
          )
        } else {
          setSelectedServiceId('')
          setDemoQueueStatus(null)
        }
      } catch (err) {
        if (cancelled) return
        setDemoQueueError(err)
        setFacilityServices([])
        setSelectedServiceId('')
        setDemoQueueStatus(null)
      }
    }
    void loadServicesForFacility()
    return () => {
      cancelled = true
    }
  }, [selectedFacilityId])

  const handleSelectCity = useCallback(
    (newCity: string) => {
      if (newCity === selectedCity) {
        if (facilities.length === 0) void loadFacilitiesForCity(newCity)
        return
      }
      setSelectedCity(newCity)
      setSelectedFacilityId('')
      setFacilities([])
      setFacilityServices([])
      setSelectedServiceId('')
      setDemoQueueStatus(null)
      setDemoQueueError(null)
      setFacilitiesError(null)
    },
    [selectedCity, facilities.length, loadFacilitiesForCity]
  )

  const handleSelectFacility = useCallback(
    (newFacilityId: string) => {
      if (newFacilityId === selectedFacilityId) return
      setSelectedFacilityId(newFacilityId)
      setFacilityServices([])
      setSelectedServiceId('')
      setDemoQueueStatus(null)
      setDemoQueueError(null)
    },
    [selectedFacilityId]
  )

  const handleSelectService = useCallback(
    (newServiceId: string) => {
      if (newServiceId === selectedServiceId) return
      setSelectedServiceId(newServiceId)
      setDemoQueueStatus(null)
      setDemoQueueError(null)
    },
    [selectedServiceId]
  )

  // Queue status monitor polling (ONLY on citizen discovery route)
  const loadDemoQueueStatus = useCallback(async (serviceId: string) => {
    if (!serviceId) return
    latestQueueServiceIdRef.current = serviceId
    setDemoQueueLoading(true)
    setDemoQueueError(null)
    try {
      const status = await fetchQueueStatus(serviceId)
      if (latestQueueServiceIdRef.current === serviceId) {
        setDemoQueueStatus(status)
      }
    } catch (err) {
      if (latestQueueServiceIdRef.current === serviceId) {
        setDemoQueueError(err)
        setDemoQueueStatus(null)
      }
    } finally {
      if (latestQueueServiceIdRef.current === serviceId) {
        setDemoQueueLoading(false)
      }
    }
  }, [])

  const selectedFacilityHasService = facilityServices.some((s) => s.id === selectedServiceId)

  useEffect(() => {
    if (!isDiscoveryRoute || !selectedServiceId || !selectedFacilityHasService) return
    void loadDemoQueueStatus(selectedServiceId)
    const interval = setInterval(() => {
      void loadDemoQueueStatus(selectedServiceId)
    }, 15000)
    return () => clearInterval(interval)
  }, [isDiscoveryRoute, selectedServiceId, selectedFacilityHasService, loadDemoQueueStatus])

  const selectActiveSession = useCallback((sessionId: string) => {
    // Reject any in-flight status fetch for the previously selected token and clear
    // its snapshot immediately so previous-session data never renders under the new token.
    userStatusSeqRef.current += 1
    setActiveSessionId(sessionId)
    setUserStatus(null)
    setUserStatusLastSyncedAt(null)
    setUserStatusIsStale(false)
    setCitizenError(null)
    setSessionNotice(null)
    try {
      if (sessionId) localStorage.setItem('queless_active_session_id', sessionId)
      else localStorage.removeItem('queless_active_session_id')
    } catch {
      // Ignore storage errors
    }
  }, [])

  // Authoritative server-backed active session listing (no polling fan-out)
  const loadMySessions = useCallback(async () => {
    if (authStatus !== 'authenticated' || !currentUser || currentUser.role !== 'CITIZEN') {
      return
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setUserStatusIsStale(true)
      return
    }
    const reqSeq = ++mySessionsSeqRef.current
    setMySessionsLoading(true)
    try {
      const resp = await fetchMyQueueSessions({ limit: 20, offset: 0 })
      if (reqSeq !== mySessionsSeqRef.current) return
      setMySessions(resp.items)
      setMySessionsTotal(resp.total)
      setMySessionsHasMore(resp.has_more)
      setMySessionsError(null)
      setMySessionsLastSyncedAt(new Date())

      if (resp.items.length > 0) {
        setActiveSessionId((prev) => {
          const stillActive = prev && resp.items.some((item) => item.session.id === prev)
          // Preserve a terminal ticket currently shown on screen; only auto-switch when empty
          if (stillActive || prev) return prev
          const nextId = resp.items[0].session.id
          try {
            localStorage.setItem('queless_active_session_id', nextId)
          } catch {
            // Ignore storage errors
          }
          return nextId
        })
      }
    } catch (err: unknown) {
      if (reqSeq !== mySessionsSeqRef.current) return
      if (err instanceof ApiError && err.status === 401) return
      setMySessionsError(err)
      setUserStatusIsStale(true)
    } finally {
      if (reqSeq === mySessionsSeqRef.current) {
        setMySessionsLoading(false)
      }
    }
  }, [authStatus, currentUser])

  const loadMoreMySessions = useCallback(async () => {
    if (authStatus !== 'authenticated' || !currentUser || currentUser.role !== 'CITIZEN') {
      return
    }
    if (!mySessionsHasMore || mySessionsLoadingMore) return
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setUserStatusIsStale(true)
      return
    }
    const reqSeq = mySessionsSeqRef.current
    setMySessionsLoadingMore(true)
    try {
      const resp = await fetchMyQueueSessions({ limit: 20, offset: mySessions.length })
      if (reqSeq !== mySessionsSeqRef.current) return
      setMySessions((prev) => {
        const seen = new Set(prev.map((it) => it.session.id))
        const next = [...prev]
        for (const item of resp.items) {
          if (!seen.has(item.session.id)) {
            seen.add(item.session.id)
            next.push(item)
          }
        }
        return next
      })
      setMySessionsTotal(resp.total)
      setMySessionsHasMore(resp.has_more)
      setMySessionsError(null)
      setMySessionsLastSyncedAt(new Date())
    } catch (err: unknown) {
      if (reqSeq !== mySessionsSeqRef.current) return
      if (err instanceof ApiError && err.status === 401) return
      setMySessionsError(err)
      setUserStatusIsStale(true)
    } finally {
      setMySessionsLoadingMore(false)
    }
  }, [authStatus, currentUser, mySessionsHasMore, mySessionsLoadingMore, mySessions.length])

  // Restore server-backed active sessions on Citizen /, /tokens (skips /simulation & staff routes)
  useEffect(() => {
    if (authStatus !== 'authenticated' || !currentUser || currentUser.role !== 'CITIZEN') {
      return
    }
    const shouldLoad = pathname === '/' || pathname === '/tokens'
    if (!shouldLoad) return
    void loadMySessions()
  }, [authStatus, currentUser, pathname, loadMySessions])

  // Citizen ticket status loading & 5s polling (monotonic seq prevents stale overwrites)
  const loadUserStatus = useCallback(async (sessionId: string) => {
    if (!sessionId) return
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setUserStatusIsStale(true)
      return
    }
    const reqSeq = ++userStatusSeqRef.current
    try {
      const status = await fetchUserQueueStatus(sessionId)
      if (reqSeq !== userStatusSeqRef.current) return
      setUserStatus(status)
      setUserStatusLastSyncedAt(new Date())
      setUserStatusIsStale(false)
      setCitizenError(null)
      setSessionNotice(null)
    } catch (err: unknown) {
      if (reqSeq !== userStatusSeqRef.current) return
      if (err instanceof ApiError && err.status === 404) {
        localStorage.removeItem('queless_active_session_id')
        setActiveSessionId('')
        setUserStatus(null)
        setUserStatusLastSyncedAt(null)
        setUserStatusIsStale(false)
        setSessionNotice(
          'Your previous queue session is no longer active. You can issue a new digital token.'
        )
        setCitizenError(null)
      } else if (err instanceof ApiError && err.status === 403) {
        try {
          if (localStorage.getItem('queless_active_session_id') === sessionId) {
            localStorage.removeItem('queless_active_session_id')
          }
        } catch {
          // Ignore storage errors
        }
        setUserStatus(null)
        setUserStatusLastSyncedAt(null)
        setUserStatusIsStale(true)
        setCitizenError(err.message || 'You are not authorized to view this queue session')
      } else {
        setUserStatusIsStale(true)
        setCitizenError(err instanceof Error ? err.message : 'Failed to fetch ticket status')
      }
    }
  }, [])

  useEffect(() => {
    if (!activeSessionId || authStatus !== 'authenticated') return
    let cancelled = false
    let timerId: ReturnType<typeof setInterval> | null = null

    const pollTicket = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setUserStatusIsStale(true)
        return
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return
      }
      const reqSeq = ++userStatusSeqRef.current
      try {
        const status = await fetchUserQueueStatus(activeSessionId)
        if (cancelled || reqSeq !== userStatusSeqRef.current) return
        setUserStatus(status)
        setUserStatusLastSyncedAt(new Date())
        setUserStatusIsStale(false)
        setCitizenError(null)
        if (
          status.session.status === 'COMPLETED' ||
          status.session.status === 'CANCELLED' ||
          status.session.status === 'NO_SHOW'
        ) {
          if (timerId) {
            clearInterval(timerId)
            timerId = null
          }
          if (currentUser?.role === 'CITIZEN' && pathname === '/tokens') {
            void loadMySessions()
          }
        }
      } catch (err: unknown) {
        if (cancelled || reqSeq !== userStatusSeqRef.current) return
        if (err instanceof ApiError && err.status === 404) {
          localStorage.removeItem('queless_active_session_id')
          setActiveSessionId('')
          setUserStatus(null)
          setUserStatusLastSyncedAt(null)
          setUserStatusIsStale(false)
          setSessionNotice(
            'Your previous queue session is no longer active. You can issue a new digital token.'
          )
          setCitizenError(null)
          if (timerId) {
            clearInterval(timerId)
            timerId = null
          }
        } else if (err instanceof ApiError && err.status === 403) {
          try {
            if (localStorage.getItem('queless_active_session_id') === activeSessionId) {
              localStorage.removeItem('queless_active_session_id')
            }
          } catch {
            // Ignore storage errors
          }
          setUserStatus(null)
          setUserStatusLastSyncedAt(null)
          setUserStatusIsStale(true)
          setCitizenError(err.message || 'You are not authorized to view this queue session')
          if (timerId) {
            clearInterval(timerId)
            timerId = null
          }
        } else {
          setUserStatusIsStale(true)
          setCitizenError(err instanceof Error ? err.message : 'Failed to fetch ticket status')
        }
      }
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !cancelled) {
        void pollTicket()
      }
    }
    const onOnlineRefresh = () => {
      if (!cancelled) {
        void pollTicket()
        if (currentUser?.role === 'CITIZEN' && pathname === '/tokens') {
          void loadMySessions()
        }
      }
    }

    void pollTicket()
    timerId = setInterval(pollTicket, 5000)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('online', onOnlineRefresh)
    return () => {
      cancelled = true
      if (timerId) clearInterval(timerId)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('online', onOnlineRefresh)
    }
  }, [activeSessionId, authStatus, currentUser?.role, pathname, loadMySessions])

  // Operator desk loader & 5s polling (monotonic seq prevents stale poll overwrites)
  const loadOperatorDesk = useCallback(
    async (targetSvcId?: string) => {
      if (!currentUser || (currentUser.role !== 'OPERATOR' && currentUser.role !== 'ADMIN')) {
        return
      }
      if (currentUser.role === 'OPERATOR' && !currentUser.assigned_service_id) {
        setDeskData(null)
        return
      }
      const svcId = targetSvcId || currentUser.assigned_service_id || selectedServiceId
      const reqSeq = ++deskSeqRef.current
      try {
        const data = await fetchOperatorDesk(svcId || undefined)
        if (reqSeq !== deskSeqRef.current) return
        setDeskData(data)
      } catch {
        // Retain prior view state on transient errors
      }
    },
    [currentUser, selectedServiceId]
  )

  // Legacy global /partner* 5s polling removed in Phase 2E:
  // Partner Portal uses adaptive, visibility-aware polling inside LiveQueueWorkspace & PartnerContext.

  // Auth modal & handlers
  const openAuthModal = useCallback((tab: AuthTab = 'citizen') => {
    setAuthTab(tab)
    setAuthError(null)
    setShowAuthModal(true)
  }, [])

  const closeAuthModal = useCallback(() => {
    setShowAuthModal(false)
  }, [])

  const handleStaffLoginSubmit = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault()
      setAuthLoading(true)
      setAuthError(null)
      try {
        const resp = await login({ email: authEmail, password: authPassword })
        setCurrentUser(resp.user)
        setShowAuthModal(false)
        setAuthPassword('')
        setRouteAccessNotice(null)
        if (resp.user.role === 'ADMIN') {
          localStorage.removeItem('queless_active_session_id')
          setActiveSessionId('')
          setUserStatus(null)
          setCitizenError(null)
          navigate('/control')
        } else if (resp.user.role === 'OPERATOR') {
          localStorage.removeItem('queless_active_session_id')
          setActiveSessionId('')
          setUserStatus(null)
          setCitizenError(null)
          navigate('/partner')
        } else {
          // Preserve permitted public routes (/simulation, /discover, /facilities/*, /tokens, etc.),
          // never auto-issue a token, and redirect out of auth/restricted staff routes.
          if (
            pathname === '/auth' ||
            pathname.startsWith('/partner') ||
            pathname.startsWith('/control')
          ) {
            navigateRef.current('/', { replace: true })
          }
        }
      } catch (err) {
        setAuthError(err, 'auth_login')
      } finally {
        setAuthLoading(false)
      }
    },
    [authEmail, authPassword, navigate, pathname, setAuthError]
  )

  const handleGoogleSignIn = useCallback(
    async (idToken: string) => {
      setAuthLoading(true)
      setAuthError(null)
      try {
        const resp = await googleLogin(idToken)
        setCurrentUser(resp.user)
        setShowAuthModal(false)
        setCitizenName(resp.user.full_name)
        setCitizenEmail(resp.user.email)
        setRouteAccessNotice(null)
      } catch (err) {
        setAuthError(err, 'auth_login')
      } finally {
        setAuthLoading(false)
      }
    },
    [setAuthError]
  )

  const handleRegisterSubmit = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault()
      setAuthLoading(true)
      setAuthError(null)
      try {
        const resp = await register({
          email: authEmail,
          password: authPassword,
          full_name: authFullName,
          role: 'CITIZEN',
        })
        setCurrentUser(resp.user)
        setShowAuthModal(false)
        setAuthPassword('')
        setCitizenName(resp.user.full_name || authFullName)
        setCitizenEmail(resp.user.email)
        setRouteAccessNotice(null)
      } catch (err) {
        setAuthError(err, 'auth_register')
      } finally {
        setAuthLoading(false)
      }
    },
    [authEmail, authPassword, authFullName, setAuthError]
  )

  const handleLogout = useCallback(async () => {
    await logout()
    userStatusSeqRef.current += 1
    mySessionsSeqRef.current += 1
    setCurrentUser(null)
    setRouteAccessNotice(null)
    setDeskData(null)
    setCitizenError(null)
    setOperatorMessage(null)
    setActiveSessionId('')
    setMySessions([])
    setMySessionsTotal(0)
    setMySessionsHasMore(false)
    setMySessionsError(null)
    setMySessionsLastSyncedAt(null)
    setUserStatus(null)
    setUserStatusLastSyncedAt(null)
    setUserStatusIsStale(false)
    setCitizenName('')
    setCitizenEmail('')
    setSessionNotice(null)
    localStorage.removeItem('queless_active_session_id')
    if (pathname.startsWith('/partner') || pathname.startsWith('/control')) {
      navigate('/', { replace: true })
    }
  }, [pathname, navigate])

  // Queue ticket actions
  const handleJoinQueue = useCallback(async (targetServiceId?: string): Promise<boolean> => {
    const serviceId = targetServiceId || selectedServiceId
    if (!serviceId) return false
    setCitizenLoading(true)
    setCitizenError(null)
    setOperatorMessage(null)
    setSessionNotice(null)
    try {
      if (!currentUser || !getAuthToken()) {
        setShowAuthModal(true)
        setAuthTab('citizen')
        setCitizenError('Please sign in with Google to issue your personal digital queue token.')
        return false
      }
      const participantName = currentUser.full_name || citizenName.trim() || undefined
      const idempotencyKey = getIntentKey(
        'checkin',
        `${serviceId}|${participantName || ''}`
      )
      const session = await checkInQueue(serviceId, participantName, idempotencyKey)
      clearIntentKey('checkin')
      setSelectedServiceId(serviceId)
      userStatusSeqRef.current += 1
      setUserStatus(null)
      setActiveSessionId(session.id)
      localStorage.setItem('queless_active_session_id', session.id)
      await loadUserStatus(session.id)
      if (currentUser.role === 'CITIZEN') {
        void loadMySessions()
      }
      if (isDiscoveryRoute) {
        await loadDemoQueueStatus(serviceId)
      }
      return true
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        clearIntentKey('checkin')
      }
      setCitizenError(err instanceof Error ? err.message : 'Failed to join queue')
      return false
    } finally {
      setCitizenLoading(false)
    }
  }, [
    selectedServiceId,
    currentUser,
    citizenName,
    getIntentKey,
    clearIntentKey,
    loadUserStatus,
    loadMySessions,
    isDiscoveryRoute,
    loadDemoQueueStatus,
  ])

  const handleCancelTicket = useCallback(
    async (targetSessionId?: string) => {
      const targetId = targetSessionId || activeSessionId
      if (!targetId) return
      setCitizenLoading(true)
      const idempotencyKey = getIntentKey('cancel', targetId)
      try {
        await cancelQueueSession(targetId, 'Citizen cancelled via web portal', idempotencyKey)
        clearIntentKey('cancel')
        if (targetId === activeSessionId) {
          await loadUserStatus(targetId)
        }
        if (currentUser?.role === 'CITIZEN') {
          await loadMySessions()
        }
        if (isDiscoveryRoute && selectedServiceId) {
          await loadDemoQueueStatus(selectedServiceId)
        }
      } catch (err) {
        if (err instanceof ApiError && (err.status === 409 || err.status === 400)) {
          clearIntentKey('cancel')
          if (targetId === activeSessionId) {
            await loadUserStatus(targetId)
          }
          if (currentUser?.role === 'CITIZEN') {
            await loadMySessions()
          }
        }
        setCitizenError(err instanceof Error ? err.message : 'Failed to cancel session')
      } finally {
        setCitizenLoading(false)
      }
    },
    [
      activeSessionId,
      currentUser?.role,
      getIntentKey,
      clearIntentKey,
      loadUserStatus,
      loadMySessions,
      isDiscoveryRoute,
      selectedServiceId,
      loadDemoQueueStatus,
    ]
  )

  const handleDismissTicket = useCallback(() => {
    userStatusSeqRef.current += 1
    const remaining = mySessions.find((item) => item.session.id !== activeSessionId)
    if (remaining) {
      setActiveSessionId(remaining.session.id)
      localStorage.setItem('queless_active_session_id', remaining.session.id)
      setUserStatus(null)
    } else {
      setActiveSessionId('')
      setUserStatus(null)
      setUserStatusLastSyncedAt(null)
      setUserStatusIsStale(false)
      localStorage.removeItem('queless_active_session_id')
    }
    setOperatorMessage(null)
    setSessionNotice(null)
  }, [mySessions, activeSessionId])

  const handleOperatorCallNext = useCallback(async () => {
    if (currentUser?.role !== 'OPERATOR' && currentUser?.role !== 'ADMIN') return
    const targetSvcId =
      deskData?.service?.id || currentUser?.assigned_service_id || selectedServiceId
    if (!targetSvcId) return
    setCitizenLoading(true)
    setOperatorMessage(null)
    setOperatorIsError(false)
    const idempotencyKey = getIntentKey('call-next', targetSvcId)
    try {
      const called = await callNextParticipant(targetSvcId, undefined, idempotencyKey)
      clearIntentKey('call-next')
      if (!called) {
        setOperatorMessage('No participants currently waiting in queue.')
      } else {
        setOperatorMessage(
          `Called token ${called.token_code || called.id.slice(0, 8)} to counter.`
        )
      }
      if (activeSessionId) await loadUserStatus(activeSessionId)
      await loadOperatorDesk(targetSvcId)
    } catch (err) {
      if (err instanceof ApiError && (err.status === 409 || err.status === 400)) {
        clearIntentKey('call-next')
        await loadOperatorDesk(targetSvcId)
      }
      setOperatorIsError(true)
      setOperatorMessage(`Action failed: ${err instanceof Error ? err.message : 'Unknown error'}`)
    } finally {
      setCitizenLoading(false)
    }
  }, [
    currentUser,
    deskData,
    selectedServiceId,
    activeSessionId,
    getIntentKey,
    clearIntentKey,
    loadUserStatus,
    loadOperatorDesk,
  ])

  const handleOperatorRecall = useCallback(
    async (sessionId?: string) => {
      if (currentUser?.role !== 'OPERATOR' && currentUser?.role !== 'ADMIN') return
      const targetSessionId =
        sessionId || deskData?.my_active_session?.id || deskData?.active_session?.id || ''
      if (!targetSessionId) return
      setCitizenLoading(true)
      setOperatorMessage(null)
      setOperatorIsError(false)
      const idempotencyKey = getIntentKey('recall', targetSessionId)
      try {
        await recallQueueSession(targetSessionId, undefined, idempotencyKey)
        clearIntentKey('recall')
        setOperatorMessage('Token returned to waiting queue.')
        if (activeSessionId) await loadUserStatus(activeSessionId)
        await loadOperatorDesk()
      } catch (err) {
        if (err instanceof ApiError && (err.status === 409 || err.status === 400)) {
          clearIntentKey('recall')
          await loadOperatorDesk()
        }
        setOperatorIsError(true)
        setOperatorMessage(
          `Action failed: ${err instanceof Error ? err.message : 'Unknown error'}`
        )
      } finally {
        setCitizenLoading(false)
      }
    },
    [currentUser, deskData, activeSessionId, getIntentKey, clearIntentKey, loadUserStatus, loadOperatorDesk]
  )

  const handleOperatorNoShow = useCallback(
    async (sessionId?: string) => {
      if (currentUser?.role !== 'OPERATOR' && currentUser?.role !== 'ADMIN') return
      const targetSessionId =
        sessionId || deskData?.my_active_session?.id || deskData?.active_session?.id || ''
      if (!targetSessionId) return
      setCitizenLoading(true)
      setOperatorMessage(null)
      setOperatorIsError(false)
      const idempotencyKey = getIntentKey('no-show', targetSessionId)
      try {
        await markNoShow(targetSessionId, undefined, idempotencyKey)
        clearIntentKey('no-show')
        setOperatorMessage('Participant marked as no-show. Counter is now free.')
        if (activeSessionId) await loadUserStatus(activeSessionId)
        await loadOperatorDesk()
      } catch (err) {
        if (err instanceof ApiError && (err.status === 409 || err.status === 400)) {
          clearIntentKey('no-show')
          await loadOperatorDesk()
        }
        setOperatorIsError(true)
        setOperatorMessage(
          `Action failed: ${err instanceof Error ? err.message : 'Unknown error'}`
        )
      } finally {
        setCitizenLoading(false)
      }
    },
    [currentUser, deskData, activeSessionId, getIntentKey, clearIntentKey, loadUserStatus, loadOperatorDesk]
  )

  // Operator desk actions
  const handleOperatorStart = useCallback(
    async (sessionId?: string) => {
      if (currentUser?.role !== 'OPERATOR' && currentUser?.role !== 'ADMIN') return
      const targetSessionId =
        sessionId ||
        (deskData?.my_active_session?.status === 'CALLED'
          ? deskData.my_active_session.id
          : deskData?.active_session?.status === 'CALLED'
            ? deskData.active_session.id
            : deskData?.waiting_sessions?.[0]?.id) ||
        (userStatus?.session.status === 'WAITING' || userStatus?.session.status === 'CALLED'
          ? activeSessionId
          : '')
      if (!targetSessionId) return
      setCitizenLoading(true)
      setOperatorMessage(null)
      setOperatorIsError(false)
      const idempotencyKey = getIntentKey('start', targetSessionId)
      try {
        await startService(targetSessionId, undefined, idempotencyKey)
        clearIntentKey('start')
        setOperatorMessage('Participant moved into service at counter.')
        setOperatorIsError(false)
        if (activeSessionId) {
          await loadUserStatus(activeSessionId)
        }
        await loadOperatorDesk()
        if (isDiscoveryRoute && selectedServiceId) {
          await loadDemoQueueStatus(selectedServiceId)
        }
      } catch (err) {
        if (err instanceof ApiError && (err.status === 409 || err.status === 400)) {
          clearIntentKey('start')
          await loadOperatorDesk()
        }
        setOperatorIsError(true)
        setOperatorMessage(`Action failed: ${err instanceof Error ? err.message : 'Unknown error'}`)
      } finally {
        setCitizenLoading(false)
      }
    },
    [
      currentUser,
      deskData,
      userStatus,
      activeSessionId,
      isDiscoveryRoute,
      selectedServiceId,
      getIntentKey,
      clearIntentKey,
      loadUserStatus,
      loadOperatorDesk,
      loadDemoQueueStatus,
    ]
  )

  const handleOperatorComplete = useCallback(
    async (sessionId?: string) => {
      if (currentUser?.role !== 'OPERATOR' && currentUser?.role !== 'ADMIN') return
      const targetSessionId =
        sessionId ||
        deskData?.my_active_session?.id ||
        deskData?.active_session?.id ||
        (userStatus?.session.status === 'IN_SERVICE' ? activeSessionId : '')
      if (!targetSessionId) return
      setCitizenLoading(true)
      setOperatorMessage(null)
      setOperatorIsError(false)
      const idempotencyKey = getIntentKey('complete', targetSessionId)
      try {
        await completeService(targetSessionId, idempotencyKey)
        clearIntentKey('complete')
        setOperatorMessage('Service marked completed. Observation recorded for wait estimator.')
        setOperatorIsError(false)
        if (activeSessionId) {
          await loadUserStatus(activeSessionId)
        }
        await loadOperatorDesk()
        if (isDiscoveryRoute && selectedServiceId) {
          await loadDemoQueueStatus(selectedServiceId)
        }
      } catch (err) {
        if (err instanceof ApiError && (err.status === 409 || err.status === 400)) {
          clearIntentKey('complete')
          await loadOperatorDesk()
        }
        setOperatorIsError(true)
        setOperatorMessage(`Action failed: ${err instanceof Error ? err.message : 'Unknown error'}`)
      } finally {
        setCitizenLoading(false)
      }
    },
    [
      currentUser,
      deskData,
      userStatus,
      activeSessionId,
      isDiscoveryRoute,
      selectedServiceId,
      getIntentKey,
      clearIntentKey,
      loadUserStatus,
      loadOperatorDesk,
      loadDemoQueueStatus,
    ]
  )

  const activeLang = useOptionalLanguage()?.language ?? 'en'
  const isHi = activeLang === 'hi'
  const locErr = (err: unknown, context: ErrorContextKind = 'general') =>
    err === null || err === undefined ? null : localizeError(err, activeLang, { context })
  const localizedAuthError = authErrorState
    ? localizeError(authErrorState.error, activeLang, { context: authErrorState.context })
    : null
  const locSessionNotice = (msg: string | null): string | null => {
    if (!msg) return null
    if (!isHi) return msg
    const map: Record<string, string> = {
      'Your session has expired. Please sign in again to continue.':
        'आपका सत्र समाप्त हो गया है। कृपया जारी रखने के लिए दोबारा साइन इन करें।',
    }
    return map[msg] ?? localizeError(msg, activeLang, { fallback: msg })
  }
  const locOperatorMsg = (msg: string | null): string | null => {
    if (!msg) return null
    if (!isHi) return msg
    const map: Record<string, string> = {
      'Participant moved into service at counter.': 'आगंतुक की सेवा काउंटर पर शुरू कर दी गई।',
      'Service marked completed. Observation recorded for wait estimator.':
        'सेवा पूरी हो गई। प्रतीक्षा अनुमान के लिए समय दर्ज कर लिया गया।',
    }
    if (map[msg]) return map[msg]
    if (msg.startsWith('Action failed:')) {
      const rest = msg.slice('Action failed:'.length).trim()
      return `यह कार्रवाई पूरी नहीं हो सकी: ${localizeError(rest, activeLang)}`
    }
    return localizeError(msg, activeLang, { fallback: msg })
  }

  const value: AppStateContextValue = {
    currentUser,
    authStatus,
    showAuthModal,
    authTab,
    authEmail,
    authPassword,
    authFullName,
    authLoading,
    authError: localizedAuthError,
    googleClientId,
    openAuthModal,
    closeAuthModal,
    setAuthTab,
    setAuthEmail,
    setAuthPassword,
    setAuthFullName,
    clearAuthError: () => setAuthError(null),
    handleStaffLoginSubmit,
    handleGoogleSignIn,
    handleRegisterSubmit,
    handleLogout,
    routeAccessNotice: locSessionNotice(routeAccessNotice),
    setRouteAccessNotice,
    cities,
    selectedCity,
    handleSelectCity,
    facilities,
    facilitiesLoading,
    facilitiesError: locErr(facilitiesError),
    selectedFacilityId,
    handleSelectFacility,
    facilityServices,
    services,
    selectedServiceId,
    handleSelectService,
    reloadFacilities: () => {
      if (selectedCity) void loadFacilitiesForCity(selectedCity)
    },
    loadGlobalCatalog,
    demoQueueStatus,
    demoQueueLoading,
    demoQueueError: locErr(demoQueueError),
    loadDemoQueueStatus,
    citizenName,
    setCitizenName,
    citizenEmail,
    setCitizenEmail,
    activeSessionId,
    mySessions,
    mySessionsTotal,
    mySessionsHasMore,
    mySessionsLoading,
    mySessionsLoadingMore,
    mySessionsError: locErr(mySessionsError),
    mySessionsLastSyncedAt,
    userStatus,
    userStatusLastSyncedAt,
    userStatusIsStale,
    isBrowserOnline,
    citizenLoading,
    citizenError: locErr(citizenError),
    sessionNotice: locSessionNotice(sessionNotice),
    clearSessionNotice: () => setSessionNotice(null),
    selectActiveSession,
    loadMySessions,
    loadMoreMySessions,
    handleJoinQueue,
    handleCancelTicket,
    handleDismissTicket,
    loadUserStatus,
    deskData,
    operatorMessage: locOperatorMsg(operatorMessage),
    operatorIsError,
    loadOperatorDesk,
    handleOperatorCallNext,
    handleOperatorRecall,
    handleOperatorNoShow,
    handleOperatorStart,
    handleOperatorComplete,
  }

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>
}

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext)
  if (!ctx) throw new Error('useAppState must be used within AppStateProvider')
  return ctx
}
