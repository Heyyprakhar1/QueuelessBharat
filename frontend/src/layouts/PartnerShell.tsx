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
import { WORKSPACE_COPY, useLanguage } from '../i18n'
import type { Language, WorkspaceCopy } from '../i18n'

const SIDEBAR_STORAGE_KEY = 'qb_partner_sidebar_collapsed'

interface BreadcrumbMeta {
  group: string
  label: string
}

function getBreadcrumb(pathname: string, wc: WorkspaceCopy): BreadcrumbMeta {
  const { groups, nav } = wc.partner
  if (pathname === '/partner') return { group: groups.operations, label: nav.overview }
  if (pathname.startsWith('/partner/queue') || pathname.startsWith('/partner/desk')) {
    return { group: groups.operations, label: nav.liveQueue }
  }
  if (pathname.startsWith('/partner/walk-in')) {
    return { group: groups.operations, label: wc.partner.pages.walkInTitle }
  }
  if (pathname.startsWith('/partner/counters')) {
    return { group: groups.facility, label: nav.counters }
  }
  if (pathname.startsWith('/partner/services')) {
    return { group: groups.facility, label: nav.services }
  }
  if (pathname.startsWith('/partner/staff')) {
    return { group: groups.facility, label: nav.staff }
  }
  if (pathname.startsWith('/partner/reports')) {
    return { group: groups.insights, label: nav.reports }
  }
  if (pathname.startsWith('/partner/displays')) {
    return { group: groups.configuration, label: nav.displays }
  }
  if (pathname.startsWith('/partner/settings')) {
    return { group: groups.configuration, label: nav.settings }
  }
  return { group: groups.operations, label: wc.partner.portalName }
}

const PartnerShellInner: React.FC = () => {
  const { currentUser, handleLogout, openAuthModal } = useAppState()
  const {
    facilityOptions,
    selectedFacilityId,
    setSelectedFacilityId,
    requestedFacilityId,
    requestedFacilityParam,
    requestedFacilityStatus,
    scopeLoading,
    scopeError,
    scopeErrorKind,
    refreshScope,
    callerRole,
    canManageFacility,
    isSimulatedFacility,
    connectionState,
    lastUpdatedAt,
    retryAfterSeconds,
  } = usePartner()
  const { theme, toggleTheme } = useTheme()
  const { language, setLanguage } = useLanguage()
  const wc = WORKSPACE_COPY[language]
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
          {wc.common.skipToMain}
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
                {wc.partner.badge}
              </span>
            </span>
          </Link>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              id="tab-view-citizen"
              to="/"
              className="inline-flex items-center px-2.5 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] text-xs font-medium text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] transition-colors"
            >
              {wc.common.citizenPortal}
            </Link>
            <label htmlFor="language-select" className="sr-only">
              {wc.common.chooseLanguage}
            </label>
            <select
              id="language-select"
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language)}
              aria-label={wc.common.chooseLanguage}
              className="h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] px-2 text-xs font-medium text-[var(--qb-text)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
            >
              <option value="en">EN</option>
              <option value="hi">हिं</option>
            </select>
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
                {wc.common.signOut}
              </button>
            ) : (
              <button
                id="btn-open-citizen-access"
                type="button"
                onClick={() => openAuthModal('citizen')}
                className="inline-flex items-center px-3 h-8 rounded-[7px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[var(--qb-accent-ink)] text-xs font-semibold cursor-pointer transition-colors"
              >
                {wc.common.signIn}
              </button>
            )}
            <button
              id="btn-theme-toggle"
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? wc.common.lightMode : wc.common.darkMode}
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
  const crumb = getBreadcrumb(pathname, wc)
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

  const hasExplicitValidTarget = requestedFacilityStatus === 'valid' && Boolean(selectedFacilityId)
  const facilityQuerySuffix =
    hasExplicitValidTarget ? `?facility=${encodeURIComponent(selectedFacilityId)}` : ''

  const handleFacilityChange = (nextId: string) => {
    setSelectedFacilityId(nextId)
    const params = new URLSearchParams(location.search)
    if (params.has('facility')) {
      params.set('facility', nextId)
      const search = params.toString()
      navigate({ pathname: location.pathname, search: search ? `?${search}` : '' }, { replace: false })
    }
  }

  const handleResetToDefaultFacility = () => {
    const params = new URLSearchParams(location.search)
    params.delete('facility')
    const search = params.toString()
    navigate({ pathname: location.pathname, search: search ? `?${search}` : '' }, { replace: false })
  }

  const navLink = (
    to: string,
    label: string,
    icon: React.ReactNode,
    active: boolean
  ) => (
    <div className="relative group">
      <Link
        to={`${to}${facilityQuerySuffix}`}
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
          {wc.common.skipToWorkspace}
        </a>

        {mobileOpen && (
          <div
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden fixed inset-0 z-40 bg-[#0A0E11]/50"
          />
        )}

        <aside
          aria-label={wc.partner.sidebarLabel}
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
                  {wc.partner.badge}
                </span>
              </span>
            </Link>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label={wc.common.closeMenu}
              className="lg:hidden w-8 h-8 rounded-md grid place-items-center text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer"
            >
              {PartnerIcon.x()}
            </button>
          </div>

          <nav
            aria-label={wc.partner.navLabel}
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
                {wc.partner.groups.operations}
              </div>
              {navLink('/partner', wc.partner.nav.overview, PartnerIcon.overview(), isOverview)}
              {navLink('/partner/queue', wc.partner.nav.liveQueue, PartnerIcon.queue(), isQueue)}
              {navLink('/partner/walk-in', wc.partner.nav.walkIn, PartnerIcon.walkIn(), isWalkIn)}
            </div>

            <div className="space-y-1">
              <div
                className={`px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.03em] text-[var(--qb-text-muted)] ${
                  collapsed ? 'lg:hidden' : ''
                }`}
              >
                {wc.partner.groups.facility}
              </div>
              {navLink('/partner/counters', wc.partner.nav.counters, PartnerIcon.counters(), isCounters)}
              {canManageFacility && (
                <>
                  {navLink('/partner/services', wc.partner.nav.services, PartnerIcon.services(), isServices)}
                  {navLink('/partner/staff', wc.partner.nav.staff, PartnerIcon.staff(), isStaff)}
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
                  {wc.partner.groups.insights}
                </div>
                {navLink('/partner/reports', wc.partner.nav.reports, PartnerIcon.reports(), isReports)}
              </div>
            )}

            {canManageFacility && (
              <div className="space-y-1">
                <div
                  className={`px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.03em] text-[var(--qb-text-muted)] ${
                    collapsed ? 'lg:hidden' : ''
                  }`}
                >
                  {wc.partner.groups.configuration}
                </div>
                {navLink('/partner/displays', wc.partner.nav.displays, PartnerIcon.tv(), isDisplays)}
                {navLink('/partner/settings', wc.partner.nav.settings, PartnerIcon.settings(), isSettings)}
              </div>
            )}

            {currentUser?.role === 'ADMIN' && (
              <div className="space-y-1 pt-2 border-t border-[var(--qb-border)]">
                <div
                  className={`px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.03em] text-[var(--qb-text-muted)] ${
                    collapsed ? 'lg:hidden' : ''
                  }`}
                >
                  {wc.partner.groups.platform}
                </div>
                {navLink('/control', wc.partner.nav.controlCenter, PartnerIcon.shield(), false)}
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
                    {currentUser.full_name?.trim() || wc.partner.roles.defaultName}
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
                    title={
                      language === 'hi'
                        ? `निर्धारित भूमिका: ${displayRoleBadge}`
                        : `Scoped role: ${displayRoleBadge}`
                    }
                  >
                    {displayRoleBadge === 'ADMIN'
                      ? wc.partner.roles.admin
                      : displayRoleBadge === 'FACILITY_MANAGER'
                        ? wc.partner.roles.manager
                        : wc.partner.roles.operator || formatRoleLabel(displayRoleBadge)}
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
              aria-label={wc.common.signOut}
              className="w-full h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] hover:bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
            >
              {PartnerIcon.logout()}
              <span className={collapsed ? 'lg:hidden' : ''}>{wc.common.signOut}</span>
            </button>
          </div>
        </aside>

        <div className="flex-1 flex flex-col min-w-0">
          <header className="sticky top-0 z-30 min-h-[52px] px-4 sm:px-6 py-2 bg-[var(--qb-bg)]/95 backdrop-blur-md border-b border-[var(--qb-border)] flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                id="btn-partner-mobile-menu"
                aria-label={wc.common.openMenu}
                onClick={() => setMobileOpen(true)}
                className="lg:hidden w-8 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] grid place-items-center text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer shrink-0"
              >
                {PartnerIcon.menu()}
              </button>
              <button
                type="button"
                id="btn-partner-collapse"
                aria-label={collapsed ? wc.common.expandSidebar : wc.common.collapseSidebar}
                onClick={toggleCollapsed}
                className="hidden lg:grid w-8 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] place-items-center text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer shrink-0"
              >
                {PartnerIcon.sidebar()}
              </button>

              <nav
                aria-label={wc.common.breadcrumbLabel}
                className="flex items-center gap-1.5 text-[13px] text-[var(--qb-text-muted)] min-w-0 whitespace-nowrap overflow-hidden"
              >
                <Link
                  to="/partner"
                  className="hover:text-[var(--qb-text)] rounded px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                >
                  {wc.partner.portalName}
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
                    {wc.common.activeFacility}
                  </label>
                  <select
                    id="partner-facility-select"
                    value={requestedFacilityStatus === 'invalid' ? '' : selectedFacilityId}
                    onChange={(e) => {
                      if (e.target.value) handleFacilityChange(e.target.value)
                    }}
                    className={`${partnerSelect} h-8 w-full sm:w-auto sm:max-w-[280px] min-w-0`}
                  >
                    {requestedFacilityStatus === 'invalid' && (
                      <option value="" disabled>
                        {language === 'hi' ? 'अमान्य केंद्र चयन' : 'Unavailable facility'}
                      </option>
                    )}
                    {facilityOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.name} ({opt.city})
                        {opt.dataProvenance === 'simulated' ? ` [${wc.common.simBadge}]` : ''}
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

              <label htmlFor="language-select" className="sr-only">
                {wc.common.chooseLanguage}
              </label>
              <select
                id="language-select"
                value={language}
                onChange={(e) => setLanguage(e.target.value as Language)}
                aria-label={wc.common.chooseLanguage}
                className="h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] px-2 text-xs font-medium text-[var(--qb-text)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
              >
                <option value="en">EN</option>
                <option value="hi">हिं</option>
              </select>

              <Link
                id="tab-view-citizen"
                to="/"
                className="hidden sm:inline-flex items-center px-2.5 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] text-xs font-medium text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] transition-colors"
              >
                {wc.common.citizenPortal}
              </Link>

              <button
                id="btn-theme-toggle"
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? wc.common.lightMode : wc.common.darkMode}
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
                <span className="font-semibold">{wc.partner.simulatedWarningTitle}</span>{' '}
                {wc.partner.simulatedWarningBody}
              </span>
            </div>
          )}

          <main
            id="main-content"
            className="flex-1 w-full max-w-[var(--qb-max-workspace)] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-5 min-w-0"
          >
            {requestedFacilityStatus === 'resolving' ||
            (requestedFacilityParam.present &&
              !requestedFacilityParam.malformed &&
              requestedFacilityStatus === 'valid' &&
              selectedFacilityId !== requestedFacilityId) ||
            (scopeLoading && requestedFacilityParam.present && !requestedFacilityParam.malformed) ? (
              <div
                role="status"
                data-testid="facility-context-resolving"
                className="p-8 rounded-[10px] border border-[var(--qb-border)] bg-[var(--qb-surface)] text-center text-[14px] text-[var(--qb-text-muted)]"
              >
                {language === 'hi'
                  ? 'अनुरोधित केंद्र की अनुमति और संदर्भ जाँचा जा रहा है…'
                  : 'Verifying access and loading the requested facility…'}
              </div>
            ) : requestedFacilityStatus === 'scope_error' ||
            (!requestedFacilityParam.present && scopeErrorKind !== 'none' && !scopeLoading) ? (
              <section
                role="alert"
                data-testid="scope-error-banner"
                data-error-kind={scopeErrorKind}
                className="max-w-xl mx-auto my-6 p-6 rounded-[10px] border border-[var(--qb-err-line)] bg-[var(--qb-err-bg)]/40 text-[var(--qb-text)] space-y-4"
              >
                <div className="space-y-1.5">
                  <h1 className="font-display text-[19px] font-semibold text-[var(--qb-err-ink)]">
                    {scopeErrorKind === 'auth_expired'
                      ? language === 'hi'
                        ? 'आपका सत्र समाप्त हो गया है'
                        : 'Your session has expired'
                      : scopeErrorKind === 'unauthorized'
                        ? language === 'hi'
                          ? 'केंद्र अनुमति सत्यापित नहीं हो सकी'
                          : 'Facility access is unauthorized'
                        : scopeErrorKind === 'rate_limited'
                          ? language === 'hi'
                            ? 'बहुत अधिक अनुरोध भेजे गए हैं'
                            : 'Too many requests'
                          : scopeErrorKind === 'unavailable' || scopeErrorKind === 'server'
                            ? language === 'hi'
                              ? 'केंद्र सेवा अभी उपलब्ध नहीं है'
                              : 'Facility service is temporarily unavailable'
                            : language === 'hi'
                              ? 'केंद्र जानकारी लोड नहीं हो सकी'
                              : 'Unable to load facility access'}
                  </h1>
                  <p className="text-[14px] text-[var(--qb-text-secondary)] leading-relaxed">
                    {scopeErrorKind === 'auth_expired'
                      ? language === 'hi'
                        ? 'सुरक्षित रूप से केंद्र संदर्भ लोड करने के लिए कृपया फिर से साइन इन करें।'
                        : 'Please sign in again to verify your authorized facilities.'
                      : scopeErrorKind === 'unauthorized'
                        ? language === 'hi'
                          ? 'आपके खाते को इस पार्टनर पोर्टल दायरे तक पहुँचने की अनुमति नहीं है।'
                          : 'Your account does not have permission to access this Partner Portal scope.'
                        : scopeErrorKind === 'rate_limited'
                          ? retryAfterSeconds && retryAfterSeconds > 0
                            ? language === 'hi'
                              ? `कृपया ${retryAfterSeconds} सेकंड प्रतीक्षा करें और फिर प्रयास करें। स्वचालित पुनः प्रयास रोका गया है।`
                              : `Please wait ${retryAfterSeconds} seconds before retrying. Automatic retries are paused.`
                            : language === 'hi'
                              ? 'प्रतीक्षा अवधि पूरी हो गई है। अब आप पुनः प्रयास कर सकते हैं।'
                              : 'Cooldown complete. You can retry now.'
                          : scopeError ||
                            (language === 'hi'
                              ? 'सर्वर से केंद्र अनुमति प्राप्त करते समय नेटवर्क या सेवा समस्या हुई। सुरक्षा के लिए किसी अन्य केंद्र का डेटा नहीं दिखाया गया।'
                              : 'A network or service error prevented loading your authorized facilities. No fallback facility data is shown.')}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  {scopeErrorKind === 'auth_expired' ? (
                    <button
                      type="button"
                      data-testid="btn-scope-signin"
                      onClick={() => openAuthModal('staff')}
                      className="inline-flex items-center px-4 h-10 rounded-[8px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[var(--qb-accent-ink)] text-[14px] font-semibold cursor-pointer transition-colors"
                    >
                      {wc.common.signIn}
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="btn-retry-scope"
                      disabled={scopeErrorKind === 'rate_limited' && Boolean(retryAfterSeconds && retryAfterSeconds > 0)}
                      onClick={() => void refreshScope()}
                      className="inline-flex items-center px-4 h-10 rounded-[8px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] disabled:opacity-60 disabled:cursor-not-allowed text-[var(--qb-accent-ink)] text-[14px] font-semibold cursor-pointer transition-colors"
                    >
                      {scopeErrorKind === 'rate_limited' && retryAfterSeconds
                        ? language === 'hi'
                          ? `${retryAfterSeconds} से. में पुनः प्रयास करें`
                          : `Retry in ${retryAfterSeconds}s`
                        : language === 'hi'
                          ? 'पुनः प्रयास करें'
                          : 'Retry'}
                    </button>
                  )}
                  {currentUser?.role === 'ADMIN' && (
                    <Link
                      to="/control/partnerships"
                      className="inline-flex items-center px-4 h-10 rounded-[8px] border border-[var(--qb-border)] bg-[var(--qb-surface)] hover:bg-[var(--qb-surface-subtle)] text-[var(--qb-text)] text-[14px] font-medium transition-colors"
                    >
                      {language === 'hi'
                        ? 'कंट्रोल साझेदारियों पर लौटें'
                        : 'Back to Control Partnerships'}
                    </Link>
                  )}
                  <Link
                    to="/"
                    className="inline-flex items-center px-4 h-10 rounded-[8px] border border-[var(--qb-border)] bg-[var(--qb-surface)] hover:bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)] text-[14px] font-medium transition-colors"
                  >
                    {wc.common.citizenPortal}
                  </Link>
                </div>
              </section>
            ) : requestedFacilityStatus === 'invalid' ? (
              <section
                role="alert"
                data-testid="invalid-facility-banner"
                data-reason={requestedFacilityParam.malformed ? requestedFacilityParam.errorCode : 'unauthorized_or_unknown'}
                className="max-w-xl mx-auto my-6 p-6 rounded-[10px] border border-[var(--qb-err-line)] bg-[var(--qb-err-bg)]/40 text-[var(--qb-text)] space-y-4"
              >
                <div className="space-y-1.5">
                  <h1 className="font-display text-[19px] font-semibold text-[var(--qb-err-ink)]">
                    {requestedFacilityParam.malformed && requestedFacilityParam.errorCode === 'conflict'
                      ? language === 'hi'
                        ? 'परस्पर विरोधी केंद्र चयन'
                        : 'Conflicting facility parameters'
                      : requestedFacilityParam.malformed && requestedFacilityParam.errorCode === 'empty'
                        ? language === 'hi'
                          ? 'अमान्य या रिक्त केंद्र चयन'
                          : 'Invalid or empty facility parameter'
                        : language === 'hi'
                          ? 'अनुरोधित केंद्र उपलब्ध या अधिकृत नहीं है'
                          : 'Requested facility is unavailable or unauthorized'}
                  </h1>
                  <p className="text-[14px] text-[var(--qb-text-secondary)] leading-relaxed">
                    {requestedFacilityParam.malformed && requestedFacilityParam.errorCode === 'conflict'
                      ? language === 'hi'
                        ? 'URL में एक से अधिक अलग केंद्र ID दिए गए हैं। गलत केंद्र पर बदलाव रोकने के लिए कार्रवाइयाँ अवरुद्ध हैं।'
                        : 'Multiple conflicting facility IDs were supplied in the URL. Actions are blocked to prevent accidental edits on the wrong facility.'
                      : requestedFacilityParam.malformed && requestedFacilityParam.errorCode === 'empty'
                        ? language === 'hi'
                          ? 'URL में केंद्र पैरामीटर खाली या अमान्य है। गलत केंद्र पर बदलाव रोकने के लिए कार्रवाइयाँ अवरुद्ध हैं।'
                          : 'The facility parameter in the URL is empty or malformed. Actions are blocked to prevent accidental edits on another facility.'
                        : language === 'hi'
                          ? `केंद्र संदर्भ "${requestedFacilityId}" आपके खाते के अधिकृत दायरे में नहीं मिला। गलत केंद्र पर बदलाव रोकने के लिए इस पृष्ठ की कार्रवाइयाँ अवरुद्ध की गई हैं।`
                          : `Facility reference "${requestedFacilityId}" was not found in your account's authorized scope. Actions are blocked to prevent accidental edits on another facility.`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  {facilityOptions.length > 0 && (
                    <button
                      type="button"
                      data-testid="btn-open-default-facility"
                      onClick={handleResetToDefaultFacility}
                      className="inline-flex items-center px-4 h-10 rounded-[8px] bg-[var(--qb-accent)] hover:bg-[var(--qb-accent-hover)] text-[var(--qb-accent-ink)] text-[14px] font-semibold cursor-pointer transition-colors"
                    >
                      {language === 'hi'
                        ? 'अधिकृत डिफ़ॉल्ट केंद्र खोलें'
                        : 'Open default authorized facility'}
                    </button>
                  )}
                  {currentUser?.role === 'ADMIN' && (
                    <Link
                      to="/control/partnerships"
                      className="inline-flex items-center px-4 h-10 rounded-[8px] border border-[var(--qb-border)] bg-[var(--qb-surface)] hover:bg-[var(--qb-surface-subtle)] text-[var(--qb-text)] text-[14px] font-medium transition-colors"
                    >
                      {language === 'hi'
                        ? 'कंट्रोल साझेदारियों पर लौटें'
                        : 'Back to Control Partnerships'}
                    </Link>
                  )}
                  <Link
                    to="/"
                    className="inline-flex items-center px-4 h-10 rounded-[8px] border border-[var(--qb-border)] bg-[var(--qb-surface)] hover:bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)] text-[14px] font-medium transition-colors"
                  >
                    {wc.common.citizenPortal}
                  </Link>
                </div>
              </section>
            ) : (
              <Outlet />
            )}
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
