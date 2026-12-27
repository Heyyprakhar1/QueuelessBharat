import type React from 'react'
import { useEffect, useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { MoonIcon, SunIcon, WayfinderMark } from '../components/citizen/CitizenIcons'
import {
  formatRoleLabel,
  PartnerFreshnessPill,
  PartnerIcon,
  partnerSelect,
} from '../components/partner/PartnerPrimitives'
import { useAppState } from '../context/AppStateContext'
import { PartnerProvider, usePartner } from '../context/PartnerContext'
import { useTheme } from '../context/ThemeContext'

const SIDEBAR_STORAGE_KEY = 'qb_partner_sidebar_collapsed'

interface BreadcrumbMeta {
  group: string
  label: string
}

function getBreadcrumb(pathname: string): BreadcrumbMeta {
  if (pathname === '/partner') return { group: 'Operations', label: 'Overview' }
  if (pathname.startsWith('/partner/queue') || pathname.startsWith('/partner/desk')) {
    return { group: 'Operations', label: 'Live Queue' }
  }
  if (pathname.startsWith('/partner/walk-in')) {
    return { group: 'Operations', label: 'Walk-in Registration' }
  }
  if (pathname.startsWith('/partner/counters')) {
    return { group: 'Facility', label: 'Counters' }
  }
  if (pathname.startsWith('/partner/services')) {
    return { group: 'Facility', label: 'Services' }
  }
  if (pathname.startsWith('/partner/staff')) {
    return { group: 'Facility', label: 'Staff' }
  }
  if (pathname.startsWith('/partner/reports')) {
    return { group: 'Insights', label: 'Reports' }
  }
  if (pathname.startsWith('/partner/displays')) {
    return { group: 'Configuration', label: 'Displays' }
  }
  if (pathname.startsWith('/partner/settings')) {
    return { group: 'Configuration', label: 'Settings' }
  }
  return { group: 'Operations', label: 'Partner Portal' }
}

const PartnerShellInner: React.FC = () => {
  const { currentUser, handleLogout, openAuthModal } = useAppState()
  const {
    facilityOptions,
    selectedFacilityId,
    setSelectedFacilityId,
    callerRole,
    canManageFacility,
    isSimulatedFacility,
    connectionState,
    lastUpdatedAt,
    retryAfterSeconds,
  } = usePartner()
  const { theme, toggleTheme } = useTheme()
  const location = useLocation()
  const navigate = useNavigate()

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1'
    } catch {
      return false
    }
  })
  const [mobileOpen, setMobileOpen] = useState(false)

  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!mobileOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mobileOpen])

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0')
      } catch {
        // Ignore storage errors
      }
      return next
    })
  }

  const isAuthorizedStaff =
    currentUser?.role === 'OPERATOR' || currentUser?.role === 'ADMIN'

  if (!isAuthorizedStaff) {
    return (
      <div className="min-h-screen bg-[var(--qb-bg)] text-[var(--qb-text)] flex flex-col transition-colors">
        <div className="qb-brand-rule" aria-hidden="true" />
        <a href="#main-content" className="skip-to-main">
          Skip to main content
        </a>
        <header className="sticky top-0 z-20 h-[52px] px-4 sm:px-6 bg-[var(--qb-bg)]/95 backdrop-blur-md border-b border-[var(--qb-border)] flex items-center justify-between gap-3">
          <Link
            to="/"
            className="flex items-center gap-2.5 min-w-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
          >
            <WayfinderMark size={28} />
            <span className="flex items-baseline gap-1.5 min-w-0">
              <span className="font-display font-semibold text-[14.5px] tracking-tight text-[var(--qb-text)] truncate">
                QueuelessBharat
              </span>
              <span className="font-mono-num text-[10px] font-medium px-1.5 py-0.5 rounded bg-[var(--qb-surface)] border border-[var(--qb-border)] text-[var(--qb-text-muted)] shrink-0">
                Partner
              </span>
            </span>
          </Link>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              id="tab-view-citizen"
              to="/"
              className="inline-flex items-center px-2.5 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] text-xs font-medium text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] transition-colors"
            >
              Citizen Portal
            </Link>
            {currentUser ? (
              <button
                id="btn-logout"
                type="button"
                onClick={async () => {
                  await handleLogout()
                  navigate('/')
                }}
                className="inline-flex items-center px-3 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] hover:bg-[var(--qb-surface-subtle)] text-[var(--qb-text)] text-xs font-medium cursor-pointer transition-colors"
              >
                Sign out
              </button>
            ) : (
              <button
                id="btn-open-citizen-access"
                type="button"
                onClick={() => openAuthModal('citizen')}
                className="inline-flex items-center px-3 h-8 rounded-[7px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[var(--qb-accent-ink)] text-xs font-semibold cursor-pointer transition-colors"
              >
                Sign in
              </button>
            )}
            <button
              id="btn-theme-toggle"
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="w-8 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] grid place-items-center text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer transition-colors"
            >
              {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
            </button>
          </div>
        </header>
        <main
          id="main-content"
          className="flex-1 w-full max-w-[760px] mx-auto px-4 sm:px-6 py-10"
        >
          <Outlet />
        </main>
      </div>
    )
  }

  const pathname = location.pathname
  const crumb = getBreadcrumb(pathname)
  const isOverview = pathname === '/partner'
  const isQueue = pathname.startsWith('/partner/queue') || pathname.startsWith('/partner/desk')
  const isWalkIn = pathname.startsWith('/partner/walk-in')
  const isCounters = pathname.startsWith('/partner/counters')
  const isServices = pathname.startsWith('/partner/services')
  const isStaff = pathname.startsWith('/partner/staff')
  const isReports = pathname.startsWith('/partner/reports')
  const isDisplays = pathname.startsWith('/partner/displays')
  const isSettings = pathname.startsWith('/partner/settings')

  const initials = (currentUser?.full_name || currentUser?.email || 'OP')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()

  const navLink = (
    to: string,
    label: string,
    icon: React.ReactNode,
    active: boolean
  ) => (
    <div className="relative group">
      <Link
        to={to}
        aria-current={active ? 'page' : undefined}
        aria-label={label}
        className={`flex items-center ${
          collapsed ? 'lg:justify-center lg:px-0' : ''
        } gap-2.5 px-2.5 py-[8px] rounded-[7px] border text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] ${
          active
            ? 'bg-[var(--qb-surface)] border-[var(--qb-border)] text-[var(--qb-text)] font-semibold shadow-[0_1px_1px_rgba(16,20,23,0.03)]'
            : 'border-transparent text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] hover:text-[var(--qb-text)]'
        }`}
      >
        <span className={active ? 'text-[var(--qb-accent)] shrink-0' : 'shrink-0'}>{icon}</span>
        <span className={collapsed ? 'lg:hidden' : ''}>{label}</span>
      </Link>
      {collapsed && (
        <span
          role="tooltip"
          className="hidden lg:block pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity absolute left-[calc(100%+10px)] top-1/2 -translate-y-1/2 z-[60] px-2.5 py-1 rounded-md bg-[var(--qb-btn-dark-bg)] text-[var(--qb-btn-dark-ink)] text-xs font-medium shadow-lg whitespace-nowrap"
        >
          {label}
        </span>
      )}
    </div>
  )

  const displayRoleBadge =
    callerRole === 'ADMIN'
      ? 'ADMIN'
      : callerRole === 'FACILITY_MANAGER'
        ? 'FACILITY_MANAGER'
        : 'OPERATOR'

  return (
    <div className="min-h-screen bg-[var(--qb-bg)] text-[var(--qb-text)] flex flex-col transition-colors">
      <div className="qb-brand-rule shrink-0" aria-hidden="true" />
      <div className="flex flex-1 min-w-0">
        <a href="#main-content" className="skip-to-main">
          Skip to main workspace
        </a>

        {mobileOpen && (
          <div
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden fixed inset-0 z-40 bg-[#0A0E11]/50"
          />
        )}

        <aside
          aria-label="Partner Portal sidebar"
          className={`fixed lg:sticky top-0 left-0 z-50 h-screen bg-[var(--ctrl-sidebar-bg)] border-r border-[var(--qb-border)] flex flex-col shrink-0 transition-[width,transform] duration-200 ${
            collapsed ? 'lg:w-[60px]' : 'lg:w-[248px]'
          } w-[248px] ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
        >
          <div
            className={`h-[52px] px-3.5 border-b border-[var(--qb-border)] flex items-center justify-between gap-2 shrink-0 ${
              collapsed ? 'lg:justify-center lg:px-0' : ''
            }`}
          >
            <Link
              to="/partner"
              className="flex items-center gap-2.5 min-w-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
            >
              <WayfinderMark size={28} />
              <span
                className={`flex items-baseline gap-1.5 min-w-0 ${collapsed ? 'lg:hidden' : ''}`}
              >
                <span className="font-display font-semibold text-[13.5px] tracking-tight text-[var(--qb-text)] whitespace-nowrap">
                  QueuelessBharat
                </span>
                <span className="font-mono-num text-[10px] font-medium px-1.5 py-0.5 rounded bg-[var(--qb-surface)] border border-[var(--qb-border)] text-[var(--qb-text-muted)] shrink-0">
                  Partner
                </span>
              </span>
            </Link>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="lg:hidden w-8 h-8 rounded-md grid place-items-center text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer"
            >
              {PartnerIcon.x()}
            </button>
          </div>

          <nav
            aria-label="Partner Portal navigation"
            className={`flex-1 p-2.5 space-y-5 ${
              collapsed ? 'lg:overflow-visible overflow-y-auto' : 'overflow-y-auto'
            }`}
          >
            <div className="space-y-1">
              <div
                className={`px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.03em] text-[var(--qb-text-muted)] ${
                  collapsed ? 'lg:hidden' : ''
                }`}
              >
                Operations
              </div>
              {navLink('/partner', 'Overview', PartnerIcon.overview(), isOverview)}
              {navLink('/partner/queue', 'Live Queue', PartnerIcon.queue(), isQueue)}
              {navLink('/partner/walk-in', 'Walk-in', PartnerIcon.walkIn(), isWalkIn)}
            </div>

            <div className="space-y-1">
              <div
                className={`px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.03em] text-[var(--qb-text-muted)] ${
                  collapsed ? 'lg:hidden' : ''
                }`}
              >
                Facility
              </div>
              {navLink('/partner/counters', 'Counters', PartnerIcon.counters(), isCounters)}
              {canManageFacility && (
                <>
                  {navLink('/partner/services', 'Services', PartnerIcon.services(), isServices)}
                  {navLink('/partner/staff', 'Staff', PartnerIcon.staff(), isStaff)}
                </>
              )}
            </div>

            {canManageFacility && (
              <div className="space-y-1">
                <div
                  className={`px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.03em] text-[var(--qb-text-muted)] ${
                    collapsed ? 'lg:hidden' : ''
                  }`}
                >
                  Insights
                </div>
                {navLink('/partner/reports', 'Reports', PartnerIcon.reports(), isReports)}
              </div>
            )}

            {canManageFacility && (
              <div className="space-y-1">
                <div
                  className={`px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.03em] text-[var(--qb-text-muted)] ${
                    collapsed ? 'lg:hidden' : ''
                  }`}
                >
                  Configuration
                </div>
                {navLink('/partner/displays', 'Displays', PartnerIcon.tv(), isDisplays)}
                {navLink('/partner/settings', 'Settings', PartnerIcon.settings(), isSettings)}
              </div>
            )}

            {currentUser?.role === 'ADMIN' && (
              <div className="space-y-1 pt-2 border-t border-[var(--qb-border)]">
                <div
                  className={`px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.03em] text-[var(--qb-text-muted)] ${
                    collapsed ? 'lg:hidden' : ''
                  }`}
                >
                  Platform
                </div>
                {navLink('/control', 'Control Center', PartnerIcon.shield(), false)}
              </div>
            )}
          </nav>

          <div className="p-2.5 border-t border-[var(--qb-border)] space-y-2 shrink-0">
            <div
              className={`flex items-center gap-2.5 px-2 py-1 ${
                collapsed ? 'lg:justify-center lg:px-0' : ''
              }`}
            >
              <span className="w-7 h-7 rounded-full bg-[var(--qb-accent-soft)] text-[var(--qb-accent-soft-ink)] text-[11px] font-bold grid place-items-center shrink-0">
                {initials}
              </span>
              <div className={`min-w-0 flex-1 leading-tight ${collapsed ? 'lg:hidden' : ''}`}>
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    id="auth-user-badge"
                    className="text-[12.5px] font-semibold text-[var(--qb-text)] truncate"
                  >
                    {currentUser.full_name?.trim() || 'Operator'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                  <span
                    id="auth-role-badge"
                    data-testid="partner-global-role-badge"
                    className="sr-only"
                  >
                    {currentUser.role}
                  </span>
                  <span
                    data-testid="partner-scoped-role-label"
                    className="text-[11px] font-medium text-[var(--qb-accent-soft-ink)] bg-[var(--qb-accent-soft)] px-1.5 py-[1px] rounded truncate"
                    title={`Scoped role: ${displayRoleBadge}`}
                  >
                    {formatRoleLabel(displayRoleBadge)}
                  </span>
                </div>
              </div>
            </div>

            <button
              id="btn-logout"
              data-testid="btn-partner-signout"
              type="button"
              onClick={async () => {
                await handleLogout()
                navigate('/')
              }}
              aria-label="Sign out"
              className="w-full h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] hover:bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
            >
              {PartnerIcon.logout()}
              <span className={collapsed ? 'lg:hidden' : ''}>Sign out</span>
            </button>
          </div>
        </aside>

        <div className="flex-1 flex flex-col min-w-0">
          <header className="sticky top-0 z-30 min-h-[52px] px-4 sm:px-6 py-2 bg-[var(--qb-bg)]/95 backdrop-blur-md border-b border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                id="btn-partner-mobile-menu"
                aria-label="Open navigation menu"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden w-8 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] grid place-items-center text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer shrink-0"
              >
                {PartnerIcon.menu()}
              </button>
              <button
                type="button"
                id="btn-partner-collapse"
                aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                onClick={toggleCollapsed}
                className="hidden lg:grid w-8 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] place-items-center text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer shrink-0"
              >
                {PartnerIcon.sidebar()}
              </button>

              <nav
                aria-label="Breadcrumb"
                className="flex items-center gap-1.5 text-[13px] text-[var(--qb-text-muted)] min-w-0 whitespace-nowrap overflow-hidden"
              >
                <Link
                  to="/partner"
                  className="hover:text-[var(--qb-text)] rounded px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                >
                  Partner Portal
                </Link>
                <span aria-hidden="true" className="opacity-45">
                  /
                </span>
                {!isOverview && (
                  <>
                    <span className="hidden sm:inline">{crumb.group}</span>
                    <span aria-hidden="true" className="hidden sm:inline opacity-45">
                      /
                    </span>
                  </>
                )}
                <span className="font-semibold text-[var(--qb-text)] truncate">{crumb.label}</span>
              </nav>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
              {facilityOptions.length > 1 && (
                <div className="flex items-center gap-1.5 min-w-0 flex-1 sm:flex-initial">
                  <label htmlFor="partner-facility-select" className="sr-only">
                    Active facility context
                  </label>
                  <select
                    id="partner-facility-select"
                    value={selectedFacilityId}
                    onChange={(e) => setSelectedFacilityId(e.target.value)}
                    className={`${partnerSelect} h-8 w-full sm:w-auto sm:max-w-[220px] min-w-0`}
                  >
                    {facilityOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.name} ({opt.city})
                        {opt.dataProvenance === 'simulated' ? ' [Sim]' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <PartnerFreshnessPill
                state={connectionState}
                lastUpdatedAt={lastUpdatedAt}
                retrySeconds={retryAfterSeconds}
              />

              <Link
                id="tab-view-citizen"
                to="/"
                className="hidden sm:inline-flex items-center px-2.5 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] text-xs font-medium text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] transition-colors"
              >
                Citizen Portal
              </Link>

              <button
                id="btn-theme-toggle"
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                className="w-8 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] grid place-items-center text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer transition-colors"
              >
                {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
              </button>
            </div>
          </header>

          {isSimulatedFacility && (
            <div
              role="status"
              className="px-4 sm:px-6 py-2 bg-[var(--qb-warn-bg)] border-b border-[var(--qb-warn-line)] text-[var(--qb-warn-ink)] text-[12px] flex flex-wrap items-center gap-2"
            >
              <span className="shrink-0">{PartnerIcon.alert('w-4 h-4')}</span>
              <span>
                <span className="font-semibold">Development-only simulated fixture:</span> Isolated
                from real operational partnerships and live public queues.
              </span>
            </div>
          )}

          <main
            id="main-content"
            className="flex-1 w-full max-w-[1320px] mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5 min-w-0"
          >
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  )
}

export const PartnerShell: React.FC = () => (
  <PartnerProvider>
    <PartnerShellInner />
  </PartnerProvider>
)
