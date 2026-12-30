import type React from 'react'
import { useEffect, useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { fetchAdminDirectorySummary } from '../api/adminDirectory'
import { MoonIcon, SunIcon, WayfinderMark } from '../components/citizen/CitizenIcons'
import { CtrlIcon } from '../components/control/ControlPrimitives'
import { useAppState } from '../context/AppStateContext'
import { ControlToastProvider } from '../context/ControlToastContext'
import { useTheme } from '../context/ThemeContext'
import { WORKSPACE_COPY, useLanguage } from '../i18n'
import type { Language, WorkspaceCopy } from '../i18n'

const SIDEBAR_STORAGE_KEY = 'qb_control_sidebar_collapsed'

interface BreadcrumbMeta {
  group: string
  label: string
}

function getBreadcrumb(pathname: string, wc: WorkspaceCopy): BreadcrumbMeta {
  const { groups, nav } = wc.control
  if (pathname === '/control' || pathname === '/control/overview') {
    return { group: groups.operations, label: nav.overview }
  }
  if (pathname.startsWith('/control/partnerships')) {
    return { group: groups.operations, label: nav.partnerships }
  }
  if (pathname.startsWith('/control/analytics')) {
    return { group: groups.operations, label: nav.analytics }
  }
  if (pathname === '/control/directory/facilities/new') {
    return { group: groups.directory, label: nav.createFacility }
  }
  if (pathname.startsWith('/control/directory/facilities/')) {
    return { group: groups.directory, label: nav.facilityDetail }
  }
  if (pathname.startsWith('/control/directory/facilities')) {
    return { group: groups.directory, label: nav.facilities }
  }
  if (pathname.startsWith('/control/directory/reviews')) {
    return { group: groups.directory, label: nav.reviews }
  }
  if (pathname.startsWith('/control/directory/publication')) {
    return { group: groups.directory, label: nav.publication }
  }
  if (pathname.startsWith('/control/directory/services')) {
    return { group: groups.directory, label: nav.services }
  }
  if (pathname.startsWith('/control/team')) {
    return { group: groups.team, label: nav.staff }
  }
  if (pathname.startsWith('/control/audit-logs')) {
    return { group: groups.governance, label: nav.auditLogs }
  }
  if (pathname.startsWith('/control/system-health')) {
    return { group: groups.governance, label: nav.systemHealth }
  }
  return { group: groups.operations, label: wc.control.portalName }
}

/**
 * Enterprise Civic Operations shell for authorized ADMIN accounts.
 * Preserves existing auth, RBAC, CSRF, and theme preferences.
 */
export const ControlShell: React.FC = () => {
  const { currentUser, handleLogout } = useAppState()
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
  const [badges, setBadges] = useState<{ workload: number; pendingStaff: number }>({
    workload: 0,
    pendingStaff: 0,
  })

  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (currentUser?.role !== 'ADMIN') return
    const controller = new AbortController()
    fetchAdminDirectorySummary(controller.signal)
      .then((s) =>
        setBadges({
          workload: s.verification_workload,
          pendingStaff: s.pending_staff_approvals,
        })
      )
      .catch(() => {
        // Non-blocking badge fetch; main pages display their own explicit errors
      })
    return () => controller.abort()
  }, [currentUser?.role, location.pathname])

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0')
      } catch {
        // Ignore storage restrictions
      }
      return next
    })
  }

  const pathname = location.pathname
  const isOverview = pathname === '/control' || pathname === '/control/overview'
  const isPartnerships = pathname.startsWith('/control/partnerships')
  const isAnalytics = pathname.startsWith('/control/analytics')
  const isFacilities = pathname.startsWith('/control/directory/facilities')
  const isReviews = pathname.startsWith('/control/directory/reviews')
  const isPublication = pathname.startsWith('/control/directory/publication')
  const isServices = pathname.startsWith('/control/directory/services')
  const isStaff = pathname.startsWith('/control/team')
  const isAudit = pathname.startsWith('/control/audit-logs')
  const isHealth = pathname.startsWith('/control/system-health')

  const crumb = getBreadcrumb(pathname, wc)
  const isAdmin = currentUser?.role === 'ADMIN'

  if (!isAdmin) {
    return (
      <ControlToastProvider>
        <div className="min-h-screen bg-[var(--qb-bg)] text-[var(--qb-text)] flex flex-col transition-colors">
          <a href="#main-content" className="skip-to-main">
            {wc.common.skipToMain}
          </a>
          <header className="sticky top-0 z-20 h-[52px] px-4 sm:px-6 bg-[var(--qb-bg)]/92 backdrop-blur-md border-b border-[var(--qb-border)] flex items-center justify-between gap-3">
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
                  {wc.control.badge}
                </span>
              </span>
            </Link>
            <div className="flex items-center gap-2 shrink-0">
              <Link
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
            className="flex-1 w-full max-w-[720px] mx-auto px-4 sm:px-6 py-10"
          >
            <Outlet />
          </main>
        </div>
      </ControlToastProvider>
    )
  }

  const initials = (currentUser?.full_name || currentUser?.email || 'AD')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()

  const navLink = (
    to: string,
    label: string,
    icon: React.ReactNode,
    active: boolean,
    badgeCount = 0
  ) => (
    <div className="relative group">
      <Link
        to={to}
        aria-current={active ? 'page' : undefined}
        aria-label={label}
        className={`flex items-center ${
          collapsed ? 'lg:justify-center lg:px-0' : ''
        } gap-2.5 px-2.5 py-[7px] rounded-[7px] border text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)] ${
          active
            ? 'bg-[var(--qb-surface)] border-[var(--qb-border)] text-[var(--qb-text)] font-semibold shadow-[0_1px_1px_rgba(16,20,23,0.03)]'
            : 'border-transparent text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] hover:text-[var(--qb-text)]'
        }`}
      >
        <span className={active ? 'text-[var(--qb-accent)] shrink-0' : 'shrink-0'}>{icon}</span>
        <span className={collapsed ? 'lg:hidden' : ''}>{label}</span>
        {badgeCount > 0 && (
          <span
            className={`${
              collapsed ? 'lg:hidden' : ''
            } ml-auto font-mono-num text-[10.5px] font-semibold px-1.5 h-[18px] leading-[16px] rounded-full bg-[var(--qb-warn-bg)] text-[var(--qb-warn-ink)] border border-[var(--qb-warn-line)]`}
          >
            {badgeCount}
          </span>
        )}
      </Link>
      {/* Keyboard & hover tooltip when desktop sidebar is collapsed */}
      {collapsed && (
        <span
          role="tooltip"
          className="hidden lg:block pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity absolute left-[calc(100%+10px)] top-1/2 -translate-y-1/2 z-[60] px-2.5 py-1 rounded-md bg-[var(--qb-btn-dark-bg)] text-[var(--qb-btn-dark-ink)] text-xs font-medium shadow-lg whitespace-nowrap"
        >
          {label}
          {badgeCount > 0 ? ` (${badgeCount})` : ''}
        </span>
      )}
    </div>
  )

  return (
    <ControlToastProvider>
      <div className="min-h-screen bg-[var(--qb-bg)] text-[var(--qb-text)] flex transition-colors">
        <a href="#main-content" className="skip-to-main">
          {wc.common.skipToWorkspace}
        </a>

        {/* Mobile backdrop */}
        {mobileOpen && (
          <div
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden fixed inset-0 z-30 bg-[#0A0E11]/45"
          />
        )}

        {/* Sidebar (desktop collapsible + mobile off-canvas drawer) */}
        <aside
          aria-label={wc.control.sidebarLabel}
          className={`fixed lg:sticky top-0 left-0 z-40 h-screen bg-[var(--ctrl-sidebar-bg)] border-r border-[var(--qb-border)] flex flex-col shrink-0 transition-[width,transform] duration-200 ${
            collapsed ? 'lg:w-[60px]' : 'lg:w-[252px]'
          } w-[252px] ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
        >
          <div
            className={`h-[52px] px-3.5 border-b border-[var(--qb-border)] flex items-center gap-2.5 shrink-0 ${
              collapsed ? 'lg:justify-center lg:px-0' : ''
            }`}
          >
            <Link
              to="/control"
              className="flex items-center gap-2.5 min-w-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
            >
              <WayfinderMark size={28} />
              <span className={`flex items-baseline gap-1.5 min-w-0 ${collapsed ? 'lg:hidden' : ''}`}>
                <span className="font-display font-semibold text-[13.5px] tracking-tight text-[var(--qb-text)] whitespace-nowrap">
                  QueuelessBharat
                </span>
                <span className="font-mono-num text-[10px] font-medium px-1.5 py-0.5 rounded bg-[var(--qb-surface)] border border-[var(--qb-border)] text-[var(--qb-text-muted)] shrink-0">
                  {wc.control.badge}
                </span>
              </span>
            </Link>
          </div>

          <nav
            aria-label={wc.control.navLabel}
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
                {wc.control.groups.operations}
              </div>
              {navLink('/control', wc.control.nav.overview, CtrlIcon.overview(), isOverview)}
              {navLink('/control/partnerships', wc.control.nav.partnerships, CtrlIcon.layers(), isPartnerships)}
              {navLink('/control/analytics', wc.control.nav.analytics, CtrlIcon.activity(), isAnalytics)}
            </div>

            <div className="space-y-1">
              <div
                className={`px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.03em] text-[var(--qb-text-muted)] ${
                  collapsed ? 'lg:hidden' : ''
                }`}
              >
                {wc.control.groups.directory}
              </div>
              {navLink('/control/directory/facilities', wc.control.nav.facilities, CtrlIcon.building(), isFacilities)}
              {navLink(
                '/control/directory/reviews',
                wc.control.nav.reviews,
                CtrlIcon.checkSquare(),
                isReviews,
                isAdmin ? badges.workload : 0
              )}
              {navLink('/control/directory/publication', wc.control.nav.publication, CtrlIcon.globe(), isPublication)}
              {navLink('/control/directory/services', wc.control.nav.services, CtrlIcon.layers(), isServices)}
            </div>

            <div className="space-y-1">
              <div
                className={`px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.03em] text-[var(--qb-text-muted)] ${
                  collapsed ? 'lg:hidden' : ''
                }`}
              >
                {wc.control.groups.team}
              </div>
              {navLink(
                '/control/team',
                wc.control.nav.staff,
                CtrlIcon.users(),
                isStaff,
                isAdmin ? badges.pendingStaff : 0
              )}
            </div>

            <div className="space-y-1">
              <div
                className={`px-2.5 pb-1 text-[10.5px] font-semibold tracking-[0.03em] text-[var(--qb-text-muted)] ${
                  collapsed ? 'lg:hidden' : ''
                }`}
              >
                {wc.control.groups.governance}
              </div>
              {navLink('/control/audit-logs', wc.control.nav.auditLogs, CtrlIcon.fileText(), isAudit)}
              {navLink('/control/system-health', wc.control.nav.systemHealth, CtrlIcon.activity(), isHealth)}
            </div>
          </nav>

          {/* Administrator account footer */}
          <div className="p-2.5 border-t border-[var(--qb-border)] space-y-2 shrink-0">
            {currentUser ? (
              <>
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
                        {currentUser.full_name?.trim() || wc.control.defaultAdminName}
                      </span>
                      <span
                        id="auth-role-badge"
                        className="font-mono-num text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[var(--qb-accent-soft)] text-[var(--qb-accent-soft-ink)] shrink-0"
                      >
                        {currentUser.role}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--qb-text-muted)] truncate">
                      {currentUser.email}
                    </div>
                  </div>
                </div>
                <button
                  id="btn-logout"
                  data-testid="btn-control-signout"
                  type="button"
                  onClick={async () => {
                    await handleLogout()
                    navigate('/')
                  }}
                  aria-label={wc.common.signOut}
                  className="w-full h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] hover:bg-[var(--qb-surface-subtle)] text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                >
                  {CtrlIcon.logout()}
                  <span className={collapsed ? 'lg:hidden' : ''}>{wc.common.signOut}</span>
                </button>
              </>
            ) : (
              <Link
                to="/auth"
                className="w-full h-8 rounded-[7px] bg-[var(--qb-accent)] text-[var(--qb-accent-ink)] text-xs font-semibold flex items-center justify-center"
              >
                {wc.common.signIn}
              </Link>
            )}
          </div>
        </aside>

        {/* Main Workspace Column */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="sticky top-0 z-20 h-[52px] px-4 sm:px-6 bg-[var(--qb-bg)]/92 backdrop-blur-md border-b border-[var(--qb-border)] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                id="btn-control-mobile-menu"
                aria-label={wc.common.openMenu}
                onClick={() => setMobileOpen(true)}
                className="lg:hidden w-8 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] grid place-items-center text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
              >
                {CtrlIcon.menu()}
              </button>
              <button
                type="button"
                id="btn-control-collapse"
                aria-label={collapsed ? wc.common.expandSidebar : wc.common.collapseSidebar}
                title={collapsed ? wc.common.expandSidebar : wc.common.collapseSidebar}
                onClick={toggleCollapsed}
                className="hidden lg:grid w-8 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] place-items-center text-[var(--qb-text-secondary)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
              >
                {CtrlIcon.sidebar()}
              </button>

              <nav aria-label={wc.common.breadcrumbLabel} className="flex items-center gap-1.5 text-[13px] text-[var(--qb-text-muted)] min-w-0 whitespace-nowrap overflow-hidden">
                <Link
                  to="/control"
                  className="hover:text-[var(--qb-text)] rounded px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
                >
                  {wc.control.portalName}
                </Link>
                <span aria-hidden="true" className="opacity-45">/</span>
                {!isOverview && (
                  <>
                    <span className="hidden sm:inline">{crumb.group}</span>
                    <span aria-hidden="true" className="hidden sm:inline opacity-45">/</span>
                  </>
                )}
                <span className="font-semibold text-[var(--qb-text)] truncate">{crumb.label}</span>
              </nav>
            </div>

            <div className="flex items-center gap-2 shrink-0">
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
                to="/"
                className="hidden sm:inline-flex items-center px-2.5 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] text-xs font-medium text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
              >
                {wc.common.citizenPortal}
              </Link>
              <button
                id="btn-theme-toggle"
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? wc.common.lightMode : wc.common.darkMode}
                className="w-8 h-8 rounded-[7px] border border-[var(--qb-border)] bg-[var(--qb-surface)] grid place-items-center text-[var(--qb-text-secondary)] hover:text-[var(--qb-text)] hover:bg-[var(--qb-surface-subtle)] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qb-ring)]"
              >
                {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
              </button>
            </div>
          </header>

          <main
            id="main-content"
            className="flex-1 w-full max-w-[var(--qb-max-workspace)] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-5 min-w-0"
          >
            <Outlet />
          </main>
        </div>
      </div>
    </ControlToastProvider>
  )
}
